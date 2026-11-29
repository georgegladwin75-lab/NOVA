import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { DATA_DIR, FILES_DIR } from './paths.js';
import { readPersistentJson, writePersistentJson } from './persistent-store.js';
import { getResearchHistory } from './research-history.js';
import { createSignedFileUrl } from './file-links.js';
import { googleConnected, listCalendarEvents, searchGmail } from './google.js';
import nodemailer from 'nodemailer';
import PDFDocument from 'pdfkit';
import { Document, Packer, Paragraph, HeadingLevel } from 'docx';
import ExcelJS from 'exceljs';
import pptxgenjs from 'pptxgenjs';
import { fileURLToPath } from 'node:url';
import { listDevices } from './jarvis/access.js';
import { isWindowsDeviceOnline, requestWindowsTask } from './windows-companion.js';
import { registerWindowsActionRequest } from './windows-action-requests.js';

export { FILES_DIR };
const env = process.env;
export const nowString = () => new Date().toLocaleString('en-IN',
  { timeZone: env.TIMEZONE || 'Asia/Kolkata', dateStyle: 'full', timeStyle: 'short' });

// ======================= approval gate for sending =======================
// The model can only CREATE drafts. Sending happens in /api/approve, called by the app
// after the user says yes (or taps Send). The model has no tool that sends anything.
export const pending = new Map();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const pendingReady = (async () => {
  const saved = await readPersistentJson('pending-drafts.json', {});
  const now = Date.now();

  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    for (const [id, draft] of Object.entries(saved)) {
      if (
        draft &&
        draft.state === 'pending' &&
        typeof draft.ownerId === 'string' && draft.ownerId.length > 0 &&
        ['email', 'sms', 'whatsapp'].includes(draft.kind) &&
        typeof draft.to === 'string' &&
        typeof draft.body === 'string' &&
        Number.isFinite(draft.expires) &&
        draft.expires > now
      ) {
        pending.set(id, draft);
      }
    }
  }

  await writePersistentJson(
    'pending-drafts.json',
    Object.fromEntries(pending)
  );
})();

export async function waitForPendingDrafts() {
  await pendingReady;
}

export async function savePendingDraft(id, draft) {
  await pendingReady;
  pending.set(id, draft);
  await writePersistentJson(
    'pending-drafts.json',
    Object.fromEntries(pending)
  );
}

export async function deletePendingDraft(id) {
  await pendingReady;
  const existed = pending.delete(id);
  await writePersistentJson(
    'pending-drafts.json',
    Object.fromEntries(pending)
  );
  return existed;
}

setInterval(async () => {
  try {
    await pendingReady;
    let changed = false;

    for (const [id, draft] of pending) {
      if (draft.expires < Date.now()) {
        pending.delete(id);
        changed = true;
      }
    }

    if (changed) {
      await writePersistentJson(
        'pending-drafts.json',
        Object.fromEntries(pending)
      );
    }
  } catch (error) {
    console.error('[NOVA] Draft storage cleanup failed:', error.message);
  }
}, 60000).unref();

async function validateEmailAttachments(attachments) {
  if (!Array.isArray(attachments) || attachments.length > 5) {
    throw new Error('The email attachments are invalid');
  }
  if (!attachments.length) return [];

  const filesRoot = await fs.realpath(FILES_DIR);
  const safe = [];

  for (const item of attachments) {
    if (!item || typeof item.path !== 'string' || !item.path.trim()) {
      throw new Error('An email attachment has an invalid path');
    }

    const candidate = path.resolve(item.path);
    const linkInfo = await fs.lstat(candidate);
    if (linkInfo.isSymbolicLink() || !linkInfo.isFile()) {
      throw new Error('Email attachments must be regular files');
    }

    const realFile = await fs.realpath(candidate);
    const relative = path.relative(filesRoot, realFile);
    if (!relative || relative === '..' ||
        relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      throw new Error('Email attachments must be inside NOVA generated files');
    }

    const filename = String(item.name || path.basename(realFile))
      .replace(/[\\r\\n\\0]/g, '').trim();
    if (!filename) throw new Error('Invalid attachment filename');

    safe.push({ filename, path: realFile });
  }
  return safe;
}

export async function sendApproved(d) {
  const q = encodeURIComponent;
  if (d.kind === 'email') {
    if (!EMAIL_RE.test(d.to)) throw new Error('That is not a valid email address');
    const { SMTP_HOST, SMTP_PORT = 587, SMTP_USER, SMTP_PASS, SMTP_FROM } = env;
    if (!SMTP_HOST) {
      return { mode: 'link', url: `mailto:${d.to}?subject=${q(d.subject || '')}&body=${q(d.body)}`,
        note: (d.attachments || []).length ? 'Attachments are only sent when SMTP is set up. Attach the file from its download link in your mail app.' : '' };
    }
    const tx = nodemailer.createTransport({
      host: SMTP_HOST, port: +SMTP_PORT, secure: +SMTP_PORT === 465,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
    });
    const attachments = await validateEmailAttachments(d.attachments || []);
    await tx.sendMail({ from: SMTP_FROM || SMTP_USER, to: d.to, subject: d.subject, text: d.body,
      attachments });
    return { mode: 'sent' };
  }
  const num = (d.to || '').replace(/[^\d+]/g, '');
  if (d.kind === 'whatsapp') {
    return { mode: 'link', url: `https://wa.me/${num.replace('+', '')}?text=${q(d.body)}` };
  }
  return { mode: 'link', url: `sms:${num}?body=${q(d.body)}` };
}

// ======================= web search and page reading =======================
const strip = h => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
  .replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

function uniqueSearchResults(results, limit = 10, excludedHosts = new Set()) {
  const seen = new Set();
  const output = [];

  for (const item of results || []) {
    try {
      const host = new URL(item.url).hostname.toLowerCase().replace(/^www\./, '');
      if (!host || seen.has(host) || excludedHosts.has(host)) continue;
      seen.add(host);
      output.push(item);
      if (output.length >= limit) break;
    } catch {}
  }

  return output;
}

async function webSearch(query, excludedHosts = new Set()) {
  if (env.TAVILY_API_KEY) {   // free plan: 1,000 credits per month, no card
    const r = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.TAVILY_API_KEY}` },
      body: JSON.stringify({ query, max_results: 10, include_answer: true }),
    });
    if (!r.ok) throw new Error('Search failed: HTTP ' + r.status);
    const j = await r.json();
    return { answer: j.answer, results: uniqueSearchResults((j.results || []).map(x =>
      ({ title: x.title, url: x.url, snippet: (x.content || '').slice(0, 400) })), 10, excludedHosts) };
  }
  // No key: scrape DuckDuckGo's plain HTML page. Free, but may break if the page layout changes.
  const r = await fetch('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query),
    { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; RoseBot/1.0)' } });
  const html = await r.text(), out = [];
  const re = new RegExp('<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\\s\\S]*?)</a>'
    + '[\\s\\S]*?class="result__snippet"[^>]*>([\\s\\S]*?)</a>', 'g');
  let m;
  while ((m = re.exec(html)) && out.length < 10) {
    let u = m[1].replace(/&amp;/g, '&');
    const g = u.match(/uddg=([^&]+)/); if (g) u = decodeURIComponent(g[1]);
    out.push({ title: strip(m[2]), url: u.startsWith('//') ? 'https:' + u : u, snippet: strip(m[3]) });
  }
  return out.length ? { results: uniqueSearchResults(out, 10, excludedHosts) }
    : { results: [], note: 'No results. The search page may have changed. Set TAVILY_API_KEY in .env.' };
}

// Block private, reserved and non-global IP addresses.
const isPrivate = ip => {
  const family = net.isIP(ip);
  if (family === 4) {
    const [a,b,c] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99) || (b === 0 && c === 2))) ||
      (a === 198 && (b === 18 || b === 19 || b === 51)) ||
      (a === 203 && b === 0 && c === 113);
  }
  if (family === 6) {
    const x = ip.toLowerCase();
    return x.startsWith('::ffff:') ||
      !(x.startsWith('2') || x.startsWith('3')) ||
      x.startsWith('2001:2:') ||
      x.startsWith('2001:db8:') ||
      x.startsWith('2001:10:') ||
      x.startsWith('2001:20:');
  }
  return true;
};

async function fetchPage(u, redirects = 0) {
  const url = new URL(u);
  if (!['http:', 'https:'].includes(url.protocol) ||
      url.username || url.password || !url.hostname) {
    throw new Error('Only public HTTP/HTTPS links are allowed');
  }

  const expectedPort = url.protocol === 'https:' ? '443' : '80';
  if (url.port && url.port !== expectedPort) {
    throw new Error('Non-standard web ports are blocked');
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const resolvedAddrs = await dns.lookup(hostname, { all: true, verbatim: true });

  // Keep only public IPs. Never connect to private or reserved addresses.
  const addrs = resolvedAddrs
    .filter(a => !isPrivate(a.address))
    .sort((a, b) => a.family === 4 ? -1 : b.family === 4 ? 1 : 0);

  if (!addrs.length) {
    throw new Error('Blocked: no public IP addresses available');
  }

  // Pin the validated DNS results to prevent DNS-rebinding between check and request.
  const lookup = (_host, options, callback) => {
    if (options && options.all) return callback(null, addrs);
    const chosen = addrs.find(a => !options?.family || a.family === options.family) || addrs[0];
    callback(null, chosen.address, chosen.family);
  };

  return await new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const req = transport.request(url, {
      method: 'GET',
      agent: false,
      lookup,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NOVA/1.0)' }
    }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
        const destination = res.headers.location;
        res.resume();
        if (!destination) return reject(new Error('Redirect has no destination'));
        if (redirects >= 3) return reject(new Error('Too many redirects (maximum 3)'));
        let nextUrl;
        try { nextUrl = new URL(destination, url).toString(); }
        catch { return reject(new Error('Invalid redirect destination')); }
        return fetchPage(nextUrl, redirects + 1).then(resolve, reject);
      }

      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return reject(new Error('Web page returned HTTP ' + res.statusCode));
      }

      const type = res.headers['content-type'] || '';
      if (!/text|json|xml/i.test(type)) {
        res.resume();
        return reject(new Error('Not a text page (' + type + ')'));
      }

      const chunks = [];
      let size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > 1024 * 1024) {
          req.destroy(new Error('Web page exceeds the 1 MB limit'));
        } else {
          chunks.push(chunk);
        }
      });
      res.on('end', () => {
        const html = Buffer.concat(chunks).toString('utf8');

        const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
        const title = titleMatch ? strip(titleMatch[1]).slice(0, 200) : '';

        let canonicalUrl = '';
        const links = html.match(/<link\b[^>]*>/gi) || [];
        for (const tag of links) {
          const rel = tag.match(/\brel\s*=\s*["']([^"']+)["']/i)?.[1] || '';
          const href = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1] || '';
          if (rel.toLowerCase().split(/\s+/).includes('canonical') && href) {
            try {
              const candidate = new URL(href, url);
              if (['http:', 'https:'].includes(candidate.protocol) &&
                  !candidate.username && !candidate.password) {
                canonicalUrl = candidate.toString().slice(0, 2000);
              }
            } catch {}
            break;
          }
        }

        const cleaned = html
          .replace(/<(script|style|noscript|svg|nav|footer|aside|form)[\s\S]*?<\/\1>/gi, ' ')
          .replace(/<header\b[^>]*>[\s\S]*?<\/header>/gi, ' ');
        const text = strip(cleaned);
        const lowerTitle = title.toLowerCase();
        const lowerText = text.toLowerCase();

        const badTitle = /\b(page error|access denied|page not found|404 not found|403 forbidden|502 bad gateway|503 service unavailable|just a moment|captcha)\b/i;

        const badBody = /please enable javascript|enable javascript and disable|page you requested currently has no articles listed|sorry, your browser is not supported|verify you are human|checking your browser|access denied|request blocked|page not found/i;

        if (badTitle.test(lowerTitle)) {
          return reject(new Error('Page returned an error or access-denied page'));
        }

        if (badBody.test(lowerText)) {
          return reject(new Error('Page returned a browser-blocking or error message'));
        }

        if (text.trim().length < 200) {
          return reject(new Error('Page does not contain enough readable content'));
        }

        resolve({
          url: u,
          title,
          canonicalUrl,
          text: text.slice(0, 12000)
        });
      });
    });

    req.setTimeout(25000, () => req.destroy(new Error('Web request timed out')));
    req.on('error', reject);
    req.end();
  });
}

// ======================= file creation =======================
const MAX_GENERATED_FILE_BYTES = 15 * 1024 * 1024;
const MAX_TOOL_ARGUMENT_BYTES = 1024 * 1024;

function checkSections(sections) {
  if (!Array.isArray(sections) || sections.length > 100)
    throw new Error('Maximum 100 document sections');
  let total = 0;
  for (const x of sections) {
    if (!x || typeof x !== 'object') throw new Error('Invalid document section');
    for (const v of [x.heading, x.text, ...arr(x.bullets)]) {
      if (v == null) continue;
      if (String(v).length > 10000) throw new Error('Document text too long');
      total += String(v).length;
    }
  }
  if (total > 200000) throw new Error('Document content too large');
}

function checkSlides(slides) {
  if (!Array.isArray(slides) || slides.length > 50)
    throw new Error('Maximum 50 presentation slides');
  for (const x of slides) {
    if (!x || typeof x !== 'object' ||
        String(x.title || '').length > 1000 ||
        String(x.notes || '').length > 5000 ||
        !Array.isArray(x.bullets || []) || (x.bullets || []).length > 30 ||
        (x.bullets || []).some(v => String(v).length > 2000))
      throw new Error('Invalid or oversized presentation slide');
  }
}

function checkSpreadsheet(sheets) {
  if (!Array.isArray(sheets) || sheets.length > 10)
    throw new Error('Maximum 10 spreadsheet sheets');
  let cells = 0;
  for (const sh of sheets) {
    if (!sh || typeof sh !== 'object' || !Array.isArray(sh.rows) || sh.rows.length > 1000)
      throw new Error('Maximum 1,000 rows per spreadsheet sheet');
    for (const row of sh.rows) {
      if (!Array.isArray(row) || row.length > 50)
        throw new Error('Maximum 50 columns per spreadsheet row');
      cells += row.length;
      for (const c of row) {
        if (typeof c === 'string' && c.length > 10000)
          throw new Error('Spreadsheet cell too long');
        if (c != null && !['string', 'number', 'boolean'].includes(typeof c) &&
            !(typeof c === 'object' && !Array.isArray(c) &&
              Object.keys(c).length === 1 &&
              typeof c.formula === 'string' && c.formula.length <= 500))
          throw new Error('Invalid spreadsheet cell');
      }
    }
  }
  if (cells > 20000) throw new Error('Maximum 20,000 spreadsheet cells');
}

const SAFE = n => (n || '').replace(/[^\w.\- ]+/g, '_').trim().slice(0, 60);
function fname(given, fallback, ext) {
  let n = SAFE(given) || SAFE(fallback) || 'file';
  n = n.replace(/\.[a-z0-9]{1,5}$/i, '');
  return `${n}.${ext}`;
}
async function saveBuf(ctx, name, buf) {
  const data = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  if (data.length > MAX_GENERATED_FILE_BYTES)
    throw new Error('Generated file exceeds the 15 MB limit');
  const id = crypto.randomUUID(), dir = path.join(FILES_DIR, id);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, name), data);
  ctx.files.push({ name, url: createSignedFileUrl(id, name) });
  ctx.paths[name] = path.join(dir, name);
  return { ok: true, created: name, note: 'The app shows the download link to the user.' };
}
const arr = x => (Array.isArray(x) ? x : []);

function pdfBuffer(title, sections) {   // note: built-in PDF fonts support Latin text only\n  checkSections(sections);
  return new Promise((res, rej) => {
    const doc = new PDFDocument({ margin: 56, info: { Title: title } }), bufs = [];
    doc.on('data', b => bufs.push(b)); doc.on('end', () => res(Buffer.concat(bufs))); doc.on('error', rej);
    doc.fontSize(24).fillColor('black').text(title).moveDown();
    for (const s of arr(sections)) {
      if (s.heading) doc.fontSize(15).fillColor('#b01030').text(s.heading).moveDown(0.3);
      doc.fillColor('black').fontSize(11);
      if (s.text) doc.text(s.text).moveDown(0.5);
      if (arr(s.bullets).length) doc.list(s.bullets.map(String)).moveDown(0.5);
    }
    doc.end();
  });
}

async function docxBuffer(title, sections) {
  checkSections(sections);
  const kids = [new Paragraph({ text: title, heading: HeadingLevel.TITLE })];
  for (const s of arr(sections)) {
    if (s.heading) kids.push(new Paragraph({ text: s.heading, heading: HeadingLevel.HEADING_1 }));
    if (s.text) kids.push(new Paragraph({ text: s.text }));
    for (const b of arr(s.bullets)) kids.push(new Paragraph({ text: String(b), bullet: { level: 0 } }));
  }
  return Packer.toBuffer(new Document({ sections: [{ children: kids }] }));
}

async function xlsxBuffer(sheets) {
  checkSpreadsheet(sheets);
  const wb = new ExcelJS.Workbook();
  arr(sheets).forEach((sh, i) => {
    const ws = wb.addWorksheet((SAFE((sh.name || 'Sheet ' + (i + 1)).replace(/[\[\]:*?\/\\]/g, '')) || 'Sheet'));
    const rows = arr(sh.rows);
    rows.forEach(r => ws.addRow(arr(r).map(c => {
      if (typeof c === 'string') return c;
      if (c && typeof c === 'object' && typeof c.formula === 'string')
        return { formula: c.formula.replace(/^=/, '') };
      return c;
    })));
    if (rows.length) { ws.getRow(1).font = { bold: true }; arr(rows[0]).forEach((_, k) => { ws.getColumn(k + 1).width
      = 22; }); }
  });
  return wb.xlsx.writeBuffer();
}

async function pptxBuffer(title, slides) {
  checkSlides(slides);
  const p = new pptxgenjs();
  const t = p.addSlide();
  t.addText(title, { x: 0.5, y: 2.0, w: 9, h: 1.2, fontSize: 36, bold: true, color: '1a2a3a' });
  for (const sl of arr(slides)) {
    const s = p.addSlide();
    s.addText(sl.title || '', { x: 0.5, y: 0.3, w: 9, h: 0.8, fontSize: 28, bold: true, color: 'b01030' });
    s.addText(arr(sl.bullets).map(b => ({ text: String(b), options: { bullet: true } })),
      { x: 0.7, y: 1.3, w: 8.6, h: 3.8, fontSize: 18, valign: 'top' });
    if (sl.notes) s.addNotes(String(sl.notes));
  }
  const tmp = path.join(FILES_DIR, 'tmp-' + crypto.randomUUID() + '.pptx');
  await fs.mkdir(FILES_DIR, { recursive: true });
  await p.writeFile({ fileName: tmp });
  const buf = await fs.readFile(tmp); await fs.unlink(tmp).catch(() => {});
  return buf;
}

function chartSvg({ kind, title, labels, values, unit }) {
  const W = 800, H = 480, pad = 70, pal = ['#d41f49', '#0b7da3', '#e8a317', '#4c9a2a', '#7b4fd6', '#d6602a'];
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const vals = values.map(v => Math.max(0, +v || 0)), n = vals.length, max = Math.max(...vals, 1);
  let body = '';
  if (kind === 'pie') {
    const tot = vals.reduce((a, b) => a + b, 0) || 1, cx = 260, cy = 270, r = 170;
    let a0 = -Math.PI / 2;
    vals.forEach((v, i) => {
      const a1 = a0 + v / tot * 2 * Math.PI, big = a1 - a0 > Math.PI ? 1 : 0;
      const pt = a => `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`;
      body += n === 1 ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${pal[0]}"/>`
        : `<path d="M${cx} ${cy} L${pt(a0)} A${r} ${r} 0 ${big} 1 ${pt(a1)} Z" fill="${pal[i % 6]}"/>`;
      body += `<rect x="500" y="${110 + i * 28}" width="16" height="16" fill="${pal[i % 6]}"/>`
        + `<text x="524" y="${123 + i * 28}" font-size="16" fill="#222">${esc(labels[i])}: ${values[i]}${unit ? ' ' +
          esc(unit) : ''}</text>`;
      a0 = a1;
    });
  } else {
    const iw = W - pad * 2, ih = H - pad * 2 - 10, step = iw / n, base = H - pad;
    for (let t = 0; t <= 4; t++) {
      const y = base - ih * t / 4;
      body += `<line x1="${pad}" y1="${y}" x2="${W - pad}" y2="${y}" stroke="#ddd"/>`
        + `<text x="${pad - 8}" y="${y + 5}" font-size="13" text-anchor="end" fill="#555">${+(max * t /
          4).toFixed(1)}</text>`;
    }
    const pts = [];
    vals.forEach((v, i) => {
      const h = v / max * ih, cx = pad + step * i + step / 2;
      if (kind === 'line') pts.push(`${cx.toFixed(1)},${(base - h).toFixed(1)}`);
      else body +=
        `<rect x="${(pad + step * i + step * .15).toFixed(1)}" y="${(base - h).toFixed(1)}" width="${(step *
          .7).toFixed(1)}" height="${h.toFixed(1)}" fill="${pal[0]}"/>`;
      body += `<text x="${cx.toFixed(1)}" y="${base + 22}" font-size="13" text-anchor="middle"
        fill="#333">${esc(labels[i])}</text>`;
    });
    if (kind === 'line') {
      body += `<polyline points="${pts.join(' ')}" fill="none" stroke="${pal[0]}" stroke-width="3"/>`;
      pts.forEach(p => { const [x, y] = p.split(','); body += `<circle cx="${x}" cy="${y}" r="4" fill="${pal[0]}"/>`;
        });
    }
    if (unit) body += `<text x="${pad}" y="${pad - 14}" font-size="13" fill="#555">${esc(unit)}</text>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"
    font-family="sans-serif">`
    + `<rect width="100%" height="100%" fill="#fff"/><text x="${W / 2}" y="38" text-anchor="middle" font-size="22"
      font-weight="bold" fill="#111">${esc(title)}</text>${body}</svg>`;
}

async function makeChart(ctx, a) {
  const labels = arr(a.labels).slice(0, 30).map(String), values = arr(a.values).slice(0, 30);
  if (!labels.length || labels.length !== values.length) throw new Error('labels and values must be the same length');
  const kind = ['bar', 'line', 'pie'].includes(a.kind) ? a.kind : 'bar';
  const svg = chartSvg({ kind, title: String(a.title || 'Chart'), labels, values, unit: a.unit });
  const base = fname(a.filename, a.title || 'chart', 'svg').replace(/\.svg$/, '');
  const out = [await saveBuf(ctx, base + '.svg', Buffer.from(svg))];
  try {   // PNG version, if the optional sharp library is installed
    const sharp = (await import('sharp')).default;
    out.push(await saveBuf(ctx, base + '.png', await sharp(Buffer.from(svg)).png().toBuffer()));
  } catch { /* SVG only */ }
  return { ok: true, created: out.map(o => o.created) };
}

async function readLimitedResponse(response) {
  const limit = MAX_GENERATED_FILE_BYTES;
  const declared = Number(response.headers.get('content-length') || 0);

  if (declared > limit) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Download exceeds the 15 MB limit');
  }

  if (!response.body?.getReader) {
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length > limit) throw new Error('Download exceeds the 15 MB limit');
    return data;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;

      if (total > limit) {
        await reader.cancel();
        throw new Error('Download exceeds the 15 MB limit');
      }

      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, total);
}

async function makeImage(ctx, a) {
  const clamp = v => Math.min(1536, Math.max(256, +v || 1024));
  const tpl = env.IMAGE_URL ||
    'https://image.pollinations.ai/prompt/{prompt}?width={w}&height={h}&nologo=true&seed={seed}';
  const url = tpl.replace('{prompt}', encodeURIComponent(String(a.prompt || '').slice(0, 800)))
    .replace('{w}', clamp(a.width)).replace('{h}', clamp(a.height)).replace('{seed}', Math.floor(Math.random() *
      1e6));
  const r = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new
    Error(`Image service returned ${r.status}. The free tier allows about one image per 15 seconds.`);
  const type = r.headers.get('content-type') || '';
  if (!type.startsWith('image/')) throw new Error('Image service did not return an image');
  const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
  return saveBuf(ctx, fname(a.filename, 'image-' + Date.now(), ext), await readLimitedResponse(r));
}

async function makeAudio(ctx, a) {   // uses your existing Fish Audio key
  if (!env.FISH_AUDIO_API_KEY) throw new Error('Fish Audio key is not configured');
  const body = { text: String(a.text || '').slice(0, 1500), format: 'mp3' };
  if (env.FISH_AUDIO_VOICE_ID) body.reference_id = env.FISH_AUDIO_VOICE_ID;
  const r = await fetch('https://api.fish.audio/v1/tts', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.FISH_AUDIO_API_KEY}`, 'Content-Type': 'application/json',
      model: 's2.1-pro-free' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(60000),
  });
  if (!r.ok) throw new Error('Speech generation failed (HTTP ' + r.status + ')');
  return saveBuf(ctx, fname(a.filename, 'speech', 'mp3'), await readLimitedResponse(r));
}

async function getWeather(place) {   // Open-Meteo: free, no key
  const g = await (await fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&name='
    + encodeURIComponent(place), { signal: AbortSignal.timeout(15000) })).json();
  const loc = g.results && g.results[0];
  if (!loc) return { error: 'Could not find that place' };
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + loc.latitude + '&longitude=' + loc.longitude
    + '&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m'
    + '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=3';
  const w = await (await fetch(url, { signal: AbortSignal.timeout(15000) })).json();
  return { place: [loc.name, loc.admin1, loc.country].filter(Boolean).join(', '), current: w.current, daily: w.daily,
    source: 'Open-Meteo' };
}

function addCards(ctx, a) {
  const hasResearch = Boolean(
    ctx.research?.length || ctx.verifiedPages?.length || ctx.researchFailures?.length
  );
  const normalizeUrl = value => {
    try {
      const u = new URL(value);
      u.hash = '';
      u.pathname = u.pathname.replace(/\/+$/, '') || '/';
      return u.toString();
    } catch {
      return String(value || '').trim();
    }
  };
  const verifiedUrls = new Set(
    (ctx.verifiedPages || []).flatMap(page =>
      [page.url, page.canonicalUrl].filter(Boolean).map(normalizeUrl)
    )
  );

  for (const c of arr(a.cards).slice(0, 6)) {
    ctx.cards.push({
      type: ['text', 'list', 'steps', 'chart', 'stat'].includes(c.type) ? c.type : 'text',
      title: String(c.title || '').slice(0, 80), body: String(c.body || '').slice(0, 800),
      items: arr(c.items).slice(0, 10).map(x => String(x).slice(0, 200)),
      data: arr(c.data).slice(0, 12).map(x => ({ label: String((x && x.label) || '').slice(0, 30), value: +(x && x.value) || 0 })),
      unit: String(c.unit || '').slice(0, 12),
      image: /^https:\/\//.test(c.image || '') ? String(c.image).slice(0, 500) : '',
      links: arr(c.links)
        .filter(l => l && /^https?:\/\//.test(l.url || ''))
        .filter(l => !hasResearch || verifiedUrls.has(normalizeUrl(l.url)))
        .slice(0, 4)
        .map(l => ({ title: String(l.title || l.url).slice(0, 80), url: String(l.url).slice(0, 500) })),
    });
  }
  return { ok: true, note: 'Cards are shown to the user in the app.' };
}

const APPS = ['whatsapp', 'youtube', 'maps', 'chrome', 'gmail', 'calendar', 'clock', 'photos', 'messages', 'camera', 'settings'];
const two = n => String(n).padStart(2, '0');

function proposeWindowsAction(ctx, a) {
  const id = crypto.randomUUID();
  let kind, params, summary;
  if (a.kind === 'create_text_file') {
    const target = String(a.path || '').trim();
    const content = typeof a.content === 'string' ? a.content : '';
    const extension = /\.([a-z0-9]+)$/i.exec(target)?.[1]?.toLowerCase();
    if (!target || target.length > 1024 || target.includes('\0')) return { error: 'A valid Windows file path is required.' };
    if (!['txt', 'md', 'csv', 'json', 'xml'].includes(extension)) return { error: 'Choose a .txt, .md, .csv, .json or .xml file.' };
    if (content.length > 20000 || content.includes('\0')) return { error: 'File content must be at most 20,000 characters.' };
    kind = 'windows_create_text_file';
    params = { path: target, content };
    summary = `Create a new text file on Windows: ${target}`;
  } else if (a.kind === 'open_app') {
    const app = String(a.app || '').trim().toLowerCase();
    if (!['notepad', 'calculator', 'explorer', 'settings'].includes(app)) {
      return { error: 'Choose Notepad, Calculator, File Explorer or Windows Settings.' };
    }
    kind = 'windows_open_app';
    params = { app };
    summary = `Open ${app} on the paired Windows PC`;
  } else {
    return { error: 'Unknown Windows action.' };
  }
  try {
    registerWindowsActionRequest({ id, ownerId: ctx.approvalOwnerId, kind, params });
  } catch (error) {
    return { error: error.message || 'Could not create a secure approval request.' };
  }
  ctx.actions.push({ id, kind, params, summary });
  return { ok: true, status: 'PROPOSED ONLY. Nothing has been done. The user must review and approve this exact Windows action in NOVA within 10 minutes.' };
}

function proposeAction(ctx, a) {
  const id = crypto.randomUUID();
  let params, summary;
  switch (a.kind) {
    case 'alarm': {
      const h = Math.round(+a.hour), m = Math.round(+a.minute || 0);
      if (!(h >= 0 && h <= 23 && m >= 0 && m <= 59)) return { error: 'Invalid time' };
      params = { hour: h, minutes: m, message: String(a.label || 'NOVA').slice(0, 60) };
      summary = `Set an alarm for ${two(h)}:${two(m)}` + (a.label ? ` called ${params.message}` : '');
      break;
    }
    case 'timer': {
      const sec = Math.round(+a.seconds);
      if (!(sec >= 1 && sec <= 86400)) return { error: 'Timer must be between 1 second and 24 hours' };
      params = { seconds: sec, message: String(a.label || 'NOVA').slice(0, 60) };
      summary = `Start a timer for ${sec >= 60 ? Math.floor(sec / 60) + ' minutes' + (sec % 60 ? ' ' + (sec % 60) + ' seconds' : '') : sec + ' seconds'}`;
      break;
    }
    case 'calendar_event': {
      const start = new Date(String(a.start || '')), end = a.end ? new Date(String(a.end)) : new Date(start.getTime() + 3600000);
      if (!a.title || isNaN(start) || isNaN(end) || end <= start) return { error: 'Need a title and valid start and end times' };
      params = { title: String(a.title).slice(0, 120), start: String(a.start), end: a.end ? String(a.end) : '',
        location: String(a.location || '').slice(0, 120), description: String(a.description || '').slice(0, 500) };
      summary = `Add the calendar event ${params.title} on ${String(a.start).replace('T', ' at ').slice(0, 19)}`;
      break;
    }
    case 'open_app': {
      const app = String(a.app || '').toLowerCase();
      if (!APPS.includes(app)) return { error: 'Unknown app. Choose from: ' + APPS.join(', ') };
      params = { app }; summary = `Open ${app}`;
      break;
    }
    case 'call': {
      const number = String(a.number || '').trim();
      if (!/^\+?[0-9 ()-]{3,20}$/.test(number)) return { error: 'Invalid phone number' };
      params = { number }; summary = `Open the dialer for ${number}`;
      break;
    }
    default: return { error: 'Unknown action kind' };
  }
  ctx.actions.push({ id, kind: a.kind, params, summary });
  return { ok: true, status: 'PROPOSED ONLY. Nothing has been done. The user will be asked to confirm on their phone.' };
}

async function findFiles(ctx, query) {
  const q = query.toLowerCase(), found = [];
  try {
    for (const id of await fs.readdir(FILES_DIR)) {
      if (id.startsWith('tmp-')) continue;
      const dir = path.join(FILES_DIR, id);
      const stat = await fs.stat(dir);
      if (!stat.isDirectory()) continue;
      for (const name of await fs.readdir(dir)) {
        if (!q || name.toLowerCase().includes(q)) {
          found.push({ name, url: createSignedFileUrl(id, name), path: path.join(dir, name), when: stat.mtimeMs });
        }
      }
    }
  } catch { /* no files yet */ }
  found.sort((x, y) => y.when - x.when);
  const top = found.slice(0, 8);
  for (const f of top) { ctx.files.push({ name: f.name, url: f.url }); ctx.paths[f.name] = f.path; }
  return { ok: true, shown: top.map(f => f.name), note: top.length ? 'The files are shown to the user.' : 'No saved files matched.' };
}

// Delete generated files older than FILE_RETENTION_DAYS (default 30) once an hour.
async function cleanupFiles() {
  const days = Math.max(1, +env.FILE_RETENTION_DAYS || 30);
  try {
    for (const n of await fs.readdir(FILES_DIR)) {
      const p = path.join(FILES_DIR, n), st = await fs.stat(p);
      if (Date.now() - st.mtimeMs > days * 86400000) await fs.rm(p, { recursive: true, force: true });
    }
  } catch { /* folder does not exist yet */ }
}
cleanupFiles();
setInterval(cleanupFiles, 3600 * 1000).unref();

export async function getTools() {
  if (!(await googleConnected())) return TOOLS;
  return [...TOOLS,
    fn('list_calendar_events', 'List the user real Google Calendar events for the next few days (read only).',
      { days_ahead: N }),
    fn('search_gmail', 'Search the user Gmail (read only). Returns sender, subject, date and a short snippet.',
      { query: S, max: N }, ['query']),
  ];
}

// ======================= restricted NOVA source inspection =======================
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_ROOTS = ['server', 'src'];
const BLOCKED_PARTS = new Set([
  'node_modules','.git','data','files','backups','dist','build',
  'coverage','android','ios','.next','.vite','vendor'
]);
const SOURCE_EXTENSIONS = new Set([
  '.js','.mjs','.cjs','.ts','.tsx','.jsx','.json','.css','.html'
]);

function safeProjectRelative(value) {
  if (typeof value !== 'string' || !value.trim())
    throw new Error('A project-relative path is required.');

  const normalized = value.replace(/\\/g, '/').replace(/^\.\//, '');
  const parts = normalized.split('/');

  if (
    normalized.startsWith('/') ||
    parts.some(x => !x || x === '.' || x === '..') ||
    !SOURCE_ROOTS.includes(parts[0]) ||
    parts.some(x => BLOCKED_PARTS.has(x) || x.startsWith('.env'))
  ) {
    throw new Error('Protected or invalid project path. Only server/ and src/ are available.');
  }

  return normalized;
}

function isInside(parent, target) {
  const rel = path.relative(parent, target);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function inspectProject(
  action,
  requestedPath = '',
  query = '',
  startLine = 1,
  lineCount = 200
) {
  if (!['list', 'read', 'search'].includes(action))
    throw new Error('Unsupported inspection action.');

  const maxFiles = 1000;
  const maxBytes = 8 * 1024 * 1024;
  const maxDepth = 8;
  const errors = [];

  const addError = (file, error) => {
    if (errors.length < 30) {
      errors.push({
        file: String(file || '').slice(0, 200),
        error: String(error?.message || error).slice(0, 250)
      });
    }
  };

  const readFile = async rel => {
    const safe = safeProjectRelative(rel);
    const full = path.resolve(PROJECT_ROOT, safe);
    const real = await fs.realpath(full);

    const allowed = SOURCE_ROOTS.some(root =>
      isInside(path.join(PROJECT_ROOT, root), real)
    );

    if (!allowed)
      throw new Error('Path escapes permitted source directories.');

    const st = await fs.stat(real);

    if (!st.isFile())
      throw new Error('Path is not a regular file.');

    if (!SOURCE_EXTENSIONS.has(path.extname(real).toLowerCase()))
      throw new Error('Only approved source files can be inspected.');

    if (st.size > maxBytes)
      throw new Error('File exceeds the 8 MB inspection limit.');

    return {
      safe,
      text: await fs.readFile(real, 'utf8')
    };
  };

  if (action === 'read') {
    const f = await readFile(requestedPath);
    const lines = f.text.split('\n');

    const first = Number.isInteger(Number(startLine))
      ? Math.max(1, Number(startLine))
      : 1;

    const count = Number.isInteger(Number(lineCount))
      ? Math.min(250, Math.max(1, Number(lineCount)))
      : 200;

    if (first > lines.length + 1)
      throw new Error('start_line is beyond the end of this file.');

    const selected = lines.slice(first - 1, first - 1 + count);
    const content = selected
      .map((line, index) => `${first + index}: ${line}`)
      .join('\n');

    return {
      action,
      file: f.safe,
      totalLines: lines.length,
      startLine: first,
      returnedLines: selected.length,
      hasMore: first - 1 + selected.length < lines.length,
      nextStartLine: first + selected.length,
      content: content.slice(0, 22000),
      contentTruncated: content.length > 22000
    };
  }

  const files = [];

  const requestedRoot = requestedPath
    ? safeProjectRelative(requestedPath)
    : '';

  const walk = async (dir, depth) => {
    if (depth > maxDepth || files.length >= maxFiles) return;

    let entries;

    try {
      const realDir = await fs.realpath(dir);

      const allowed = SOURCE_ROOTS.some(root =>
        realDir === path.join(PROJECT_ROOT, root) ||
        isInside(path.join(PROJECT_ROOT, root), realDir)
      );

      if (!allowed)
        throw new Error('Directory is outside permitted source roots.');

      entries = await fs.readdir(realDir, { withFileTypes: true });
    } catch (error) {
      addError(dir, error);
      return;
    }

    for (const ent of entries) {
      if (files.length >= maxFiles) break;

      if (
        ent.name.startsWith('.') ||
        BLOCKED_PARTS.has(ent.name) ||
        ent.name.startsWith('.env') ||
        ent.isSymbolicLink()
      ) continue;

      const child = path.join(dir, ent.name);
      const rel = path.relative(PROJECT_ROOT, child)
        .split(path.sep).join('/');

      if (ent.isDirectory()) {
        await walk(child, depth + 1);
      } else if (
        ent.isFile() &&
        SOURCE_EXTENSIONS.has(path.extname(ent.name).toLowerCase())
      ) {
        files.push(rel);
      }
    }
  };

  const roots = requestedRoot
    ? [path.resolve(PROJECT_ROOT, requestedRoot)]
    : SOURCE_ROOTS.map(root => path.join(PROJECT_ROOT, root));

  for (const root of roots) {
    await walk(root, 0);
  }

  if (action === 'list') {
    return {
      action,
      root: requestedRoot || 'server/ and src/',
      count: files.length,
      limit: maxFiles,
      files,
      errors,
      scanIncomplete: errors.length > 0 || files.length >= maxFiles
    };
  }

  const needle = String(query || '').trim();

  if (needle.length < 2 || needle.length > 120)
    throw new Error('Search query must be 2–120 characters.');

  const results = [];

  for (const rel of files) {
    if (results.length >= 40) break;

    try {
      const f = await readFile(rel);
      const lines = f.text.split('\n');

      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(needle.toLowerCase())) {
          results.push({
            file: rel,
            line: i + 1,
            excerpt: lines[i].trim().slice(0, 240)
          });

          if (results.length >= 40) break;
        }
      }
    } catch (error) {
      addError(rel, error);
    }
  }

  return {
    action,
    query: needle,
    scannedFiles: files.length,
    matches: results.length,
    results,
    errors,
    scanIncomplete: errors.length > 0 || files.length >= maxFiles
  };
}

// ======================= tool list shown to the model =======================
const fn = (name, description, properties = {}, required = []) =>
  ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } });
const S = { type: 'string' }, N = { type: 'number' };
const SECTIONS = { type: 'array', description: 'Sections of the document',
  items: { type: 'object', properties: { heading: S, text: S, bullets: { type: 'array', items: S } } } };
const FN = { type: 'string', description: 'Optional file name' };

export const TOOLS = [
  fn('project_inspect', 'Read-only NOVA source inspection. List and search server/ and src/. Read files in numbered chunks using start_line and line_count; continue until hasMore is false. Maximum 250 lines per read. Cite exact paths and line numbers.', { action: { type: 'string', enum: ['list','read','search'] }, path: S, query: S, start_line: N, line_count: N }, ['action']),
  fn('windows_status', 'Get basic status from the paired Windows Companion. Read-only.', {}),
  fn('windows_list_directory', 'List one directory inside the Windows Companion approved folders. Read-only; no recursive scan.', { path: S }, ['path']),
  fn('windows_read_file', 'Read a small text file inside the Windows Companion approved folders. Read-only.', { path: S }, ['path']),
  fn('web_search', 'Search the web for current information. Returns titles, links and snippets.', { query: S }, ['query']),
  fn('fetch_url', 'Read the text of a web page.', { url: S }, ['url']),
  fn('research_audit', 'Retrieve actual saved web searches and webpage read records. Use this for research history and audit requests.', { query: S, limit: N }),
  fn('get_weather', 'Current weather and a 3 day forecast for a named place.', { place: S }, ['place']),
  fn('get_datetime', 'Current date and time for the user.'),
  fn('show_cards', 'Show 1 to 6 visual result cards in the app (text, list, steps, chart, or stat = one big number in body '
    + 'with a caption in items), optionally with an '
    + 'https image address and source links. Use for research results.',
    { cards: { type: 'array', items: { type: 'object', properties: {
      type: { type: 'string', enum: ['text', 'list', 'steps', 'chart', 'stat'] }, title: S, body: S,
      items: { type: 'array', items: S }, data: { type: 'array', items: { type: 'object', properties: { label: S, value: N } } },
      unit: S, image: S, links: { type: 'array', items: { type: 'object', properties: { title: S, url: S } } } } } } }, ['cards']),
  fn('draft_message', 'Prepare a draft email, SMS or WhatsApp message. This does NOT send anything; the user decides.',
    { kind: { type: 'string', enum: ['email', 'sms', 'whatsapp'] }, to: S, subject: S, body: S,
      attachments: { type: 'array', description: 'File names created in this conversation turn (email only)', items: S } },
    ['kind', 'to', 'body']),
  fn('find_files', 'Find files NOVA made earlier (saved for a while) and show them to the user. Optional name filter.',
    { query: S }),
  fn('propose_phone_action', 'Propose an action on the user phone: alarm, timer, calendar_event, open_app or call. '
    + 'This does NOT do it. The app asks the user to confirm first. Use local time. '
    + 'alarm needs hour (0-23) and minute. timer needs seconds. calendar_event needs title and start '
    + '(local ISO like 2026-11-15T17:00:00), optional end, location, description. '
    + 'open_app needs app: whatsapp, youtube, maps, chrome, gmail, calendar, clock, photos, messages, camera or settings. '
    + 'call needs number (it only opens the dialer).',
    { kind: { type: 'string', enum: ['alarm', 'timer', 'calendar_event', 'open_app', 'call'] }, hour: N, minute: N,
      seconds: N, label: S, title: S, start: S, end: S, location: S, description: S, app: S, number: S }, ['kind']),
  fn('propose_windows_action', 'Propose a safe action on the paired Windows PC. This does NOT execute until the user reviews the path/content and taps Do it in the NOVA app. Allowed actions: create a new text file inside an approved folder, or open one of the allowlisted Windows apps. Never propose shell commands, deletion, software installation or arbitrary executables.',
    { kind: { type: 'string', enum: ['create_text_file', 'open_app'] }, path: S, content: S, app: S }, ['kind']),

  fn('create_text_file', 'Create a .txt, .md, .csv, .json or .html file.', { filename: S, content: S }, ['filename', 'content']),
  fn('create_pdf', 'Create a PDF document.', { title: S, sections: SECTIONS, filename: FN }, ['title', 'sections']),
  fn('create_docx', 'Create a Word document.', { title: S, sections: SECTIONS, filename: FN }, ['title', 'sections']),
  fn('create_xlsx', 'Create an Excel spreadsheet. The first row of each sheet is the header. Cells are plain text by default. Use an explicit formula object only when a formula is required.',
    { filename: FN, sheets: { type: 'array', items: { type: 'object', properties: { name: S,
      rows: { type: 'array', items: { type: 'array', items: {} } } } } } }, ['sheets']),
  fn('create_pptx', 'Create a PowerPoint presentation.',
    { title: S, filename: FN, slides: { type: 'array', items: { type: 'object', properties: {
      title: S, bullets: { type: 'array', items: S }, notes: S } } } }, ['title', 'slides']),
  fn('create_chart', 'Create a bar, line or pie chart image from numbers.',
    { kind: { type: 'string', enum: ['bar', 'line', 'pie'] }, title: S, labels: { type: 'array', items: S },
      values: { type: 'array', items: N }, unit: S, filename: FN }, ['kind', 'title', 'labels', 'values']),
  fn('generate_image', 'Generate a picture from a text description (English works best).',
    { prompt: S, width: N, height: N, filename: FN }, ['prompt']),
  fn('create_audio', 'Turn text into a spoken MP3 file using the NOVA voice.', { text: S, filename: FN }, ['text']),
];

// ======================= tool runner =======================

function validateToolValue(schema, value, label, depth = 0) {
  if (!schema || !schema.type) return;
  if (depth > 12) throw new Error(`${label}: nesting too deep`);

  if (schema.type === 'string') {
    if (typeof value !== 'string' || value.length > 200000)
      throw new Error(`${label}: invalid or oversized text`);
  } else if (schema.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value))
      throw new Error(`${label}: invalid number`);
  } else if (schema.type === 'array') {
    if (!Array.isArray(value) || value.length > 2000)
      throw new Error(`${label}: invalid or oversized array`);
    if (schema.items) value.forEach((v, i) =>
      validateToolValue(schema.items, v, `${label}[${i}]`, depth + 1));
  } else if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error(`${label}: invalid object`);

    const props = schema.properties || {};

    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(props, key))
        throw new Error(`${label}: unexpected argument "${key}"`);
    }

    for (const key of schema.required || []) {
      if (!Object.hasOwn(value, key))
        throw new Error(`${label}: missing "${key}"`);
    }

    for (const [key, child] of Object.entries(props)) {
      if (Object.hasOwn(value, key))
        validateToolValue(child, value[key], `${label}.${key}`, depth + 1);
    }
  }

  if (schema.enum && !schema.enum.includes(value))
    throw new Error(`${label}: unsupported value`);
}

function validateToolArguments(name, args) {
  const tool = TOOLS.find(t => t.function.name === name);
  if (!tool) throw new Error(`Unknown tool: ${name}`);
  validateToolValue(tool.function.parameters, args, name);
}

async function windowsAction(action, args = {}) {
  const devices = await listDevices();
  const device = devices.find(item =>
    item.platform === 'windows' &&
    !item.revoked &&
    isWindowsDeviceOnline(item.id)
  );
  if (!device) return { error: 'No paired Windows Companion is online. Start it on your PC and pair it with NOVA first.' };
  return requestWindowsTask(device.id, action, args);
}
export async function runTool(name, a, ctx) {
  a = a && typeof a === 'object' && !Array.isArray(a) ? a : {};
  let argumentBytes;
  try {
    argumentBytes = Buffer.byteLength(JSON.stringify(a), 'utf8');
  } catch {
    throw new Error('Invalid tool arguments');
  }
  if (argumentBytes > MAX_TOOL_ARGUMENT_BYTES)
    throw new Error('Tool arguments exceed the 1 MB limit');

  validateToolArguments(name, a);

  switch (name) {
    case 'windows_status': return windowsAction('system_status');
    case 'windows_list_directory': return windowsAction('list_directory', { path: String(a.path || '') });
    case 'windows_read_file': return windowsAction('read_file', { path: String(a.path || '') });
    case 'project_inspect': return inspectProject(String(a.action||''),String(a.path||''),String(a.query||''),Number(a.start_line ?? 1),Number(a.line_count ?? 200));
    case 'web_search': {
      ctx.attemptedResearchDomains ||= new Set();
      const result = await webSearch(
        String(a.query || ''),
        ctx.attemptedResearchDomains
      );
      ctx.discoveredResearchUrls ||= new Set();

      for (const item of result?.results || []) {
        try {
          const u = new URL(item.url);
          if (!['http:', 'https:'].includes(u.protocol) ||
              u.username || u.password) continue;
          u.hash = '';
          u.pathname = u.pathname.replace(/\/+$/, '') || '/';
          ctx.discoveredResearchUrls.add(u.toString());
        } catch {}
      }

      return result;
    }
    case 'fetch_url': {
      const target = String(a.url || '').trim();
      let key;
      try {
        const parsed = new URL(target);
        parsed.hash = '';
        parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
        key = parsed.toString();
      } catch {
        return { error: 'Invalid URL' };
      }

      ctx.discoveredResearchUrls ||= new Set();

      if (!ctx.discoveredResearchUrls.has(key)) {
        return {
          error: 'URL was not returned by NOVA web search. Search for this source before fetching it.'
        };
      }

      ctx.fetchAttempts ||= new Set();

      if (ctx.fetchAttempts.has(key)) {
        return { error: 'This URL was already attempted. Search for a different source.' };
      }

      if (ctx.fetchAttempts.size >= 12) {
        ctx.researchBudgetExhausted = true;
        return { error: 'Research fetch budget exhausted (12 unique URLs). Stop fetching and provide the verified findings, clearly stating any incomplete target.' };
      }

      ctx.fetchAttempts.add(key);

      // Remember this domain even if the page read fails.
      try {
        const host = new URL(key).hostname.toLowerCase().replace(/^www\./, '');
        if (host) {
          ctx.attemptedResearchDomains ||= new Set();
          ctx.attemptedResearchDomains.add(host);
        }
      } catch {}

      return fetchPage(target);
    }
    case 'research_audit': {
      const auditQuery = String(a.query || '').trim();

      if (!auditQuery) {
        return { error: 'A specific research query is required for an accurate audit.' };
      }

      const audit = await getResearchHistory(
        auditQuery,
        Number(a.limit || 30)
      );

      const summary = audit.summary;
      const items = [
        `Search operations: ${summary.searchCount}`,
        `Successfully read pages: ${summary.successfulPageReads}`,
        `Failed page reads: ${summary.failedPageReads}`
      ];

      for (const page of audit.successfullyReadPages.slice(0, 3)) {
        items.push(`READ: ${page.title || page.url} — ${page.url}`);
      }

      for (const page of audit.failedPageReads.slice(0, 3)) {
        items.push(`FAILED: ${page.url} — ${page.error}`);
      }

      const auditCardTitle = 'Research audit — server records';
      ctx.cards = ctx.cards.filter(card => card.title !== auditCardTitle);

      addCards(ctx, {
        cards: [{
          type: 'list',
          title: auditCardTitle,
          body: 'Verified counts from NOVA saved research history. Search results are not counted as successfully read pages.',
          items,
          links: [
            ...audit.successfullyReadPages,
            ...audit.failedPageReads
          ].slice(0, 4).map(page => ({
            title: page.title || page.url,
            url: page.url
          }))
        }]
      });

      return audit;
    }
    case 'get_weather': return getWeather(String(a.place || ''));
    case 'get_datetime': return { now: nowString() };
    case 'show_cards': return addCards(ctx, a);
    case 'draft_message': {
      if (!['email', 'sms', 'whatsapp'].includes(a.kind)) {
        throw new Error('Unsupported message type');
      }
      if (!String(a.to || '').trim() || !String(a.body || '').trim()) {
        throw new Error('A recipient and message body are required');
      }
      if (a.kind === 'email' && !EMAIL_RE.test(String(a.to).trim())) {
        throw new Error('Invalid email address');
      }
      const id = crypto.randomUUID();
      if (typeof ctx.approvalOwnerId !== 'string' || !ctx.approvalOwnerId) {
        return { error: 'A verified authenticated session is required to create an approval request.' };
      }
      const attachments = a.kind === 'email'
        ? arr(a.attachments).map(String).filter(n => ctx.paths[n]).slice(0, 5).map(n => ({ name: n, path: ctx.paths[n] }))
        : [];
      const d = { ownerId: ctx.approvalOwnerId, kind: a.kind, to: String(a.to || ''), subject: String(a.subject || ''), body: String(a.body || ''),
        attachments, expires: Date.now() + 15 * 60 * 1000 };
      await savePendingDraft(id, { ...d, state: 'pending' });
      ctx.drafts.push({ id, kind: d.kind, to: d.to, subject: d.subject, body: d.body,
        attachments: attachments.map(x => x.name) });
      return { ok: true, status: 'DRAFT ONLY. Not sent. Waiting for the user to approve.' };
    }
    case 'find_files': return findFiles(ctx, String(a.query || ''));
    case 'propose_phone_action': return proposeAction(ctx, a);
    case 'propose_windows_action': return proposeWindowsAction(ctx, a);
    case 'list_calendar_events': return listCalendarEvents(a.days_ahead);
    case 'search_gmail': return searchGmail(a.query, a.max);
    case 'create_text_file': {
      const m = /\.([a-z0-9]+)$/i.exec(a.filename || ''),
        ext = m && ['txt', 'md', 'csv', 'json', 'html'].includes(m[1].toLowerCase()) ? m[1].toLowerCase() : 'txt';
      return saveBuf(ctx, fname(a.filename, 'note', ext), Buffer.from(String(a.content || '')));
    }
    case 'create_pdf': return saveBuf(ctx, fname(a.filename, a.title, 'pdf'), await pdfBuffer(String(a.title || 'Document'), a.sections));
    case 'create_docx': return saveBuf(ctx, fname(a.filename, a.title, 'docx'), await docxBuffer(String(a.title || 'Document'), a.sections));
    case 'create_xlsx': return saveBuf(ctx, fname(a.filename, 'spreadsheet', 'xlsx'), Buffer.from(await xlsxBuffer(a.sheets)));
    case 'create_pptx': return saveBuf(ctx, fname(a.filename, a.title, 'pptx'), await pptxBuffer(String(a.title || 'Presentation'), a.slides));
    case 'create_chart': return makeChart(ctx, a);
    case 'generate_image': return makeImage(ctx, a);
    case 'create_audio': return makeAudio(ctx, a);
    default: return { error: 'Unknown tool ' + name };
  }
}
