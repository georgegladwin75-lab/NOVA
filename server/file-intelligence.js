import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import Busboy from 'busboy';
import mammoth from 'mammoth';
import ExcelJS from 'exceljs';
import { parse as parseCsv } from 'csv-parse/sync';
import yauzl from 'yauzl';
import { FILES_DIR } from './paths.js';

const MAX_FILE = 15 * 1024 * 1024;
const MAX_FILES = 5;
const MAX_TEXT = 40000;
const MAX_TOTAL_TEXT = 80000;
const MAX_IMAGE_FOR_MODEL = 5 * 1024 * 1024;
const IMAGE_MIME = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
});

const allowed = new Set([
  '.pdf', '.docx', '.xlsx', '.pptx', '.zip',
  '.txt', '.md', '.csv', '.json', '.xml',
  '.html', '.css', '.js', '.mjs', '.cjs',
  '.ts', '.tsx', '.jsx', '.py', '.java',
  '.kt', '.c', '.cpp', '.h', '.hpp',
  '.go', '.rs', '.php', '.sql', '.sh',
  '.yaml', '.yml', '.toml', '.log',
  '.png', '.jpg', '.jpeg', '.webp', '.gif'
]);

const uploads = new Map();

export function getUploadOwner(req) {
  const token = req.headers['x-nova-token'];
  if (typeof token !== 'string' || !token.trim()) return '';
  return crypto.createHash('sha256').update(token).digest('hex');
}

function safeName(value) {
  const name = String(value || 'upload')
    .replace(/\\/g, '/').split('/').pop()
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .slice(0, 120);

  if (!name || name.startsWith('.')) throw new Error('Hidden filenames are not allowed.');
  return name;
}

function checkSignature(ext, b) {
  if (ext === '.pdf') return b.subarray(0, 5).toString() === '%PDF-';
  if (['.docx', '.xlsx', '.pptx', '.zip'].includes(ext)) {
    return b[0] === 0x50 && b[1] === 0x4b;
  }
  if (ext === '.png') return b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if (ext === '.jpg' || ext === '.jpeg') return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (ext === '.gif') return ['GIF87a', 'GIF89a'].includes(b.subarray(0, 6).toString());
  if (ext === '.webp') return b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP';
  return !b.includes(0);
}

function decodeXml(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function zipEntries(filePath, matcher, maxEntries = 300, readText = false) {
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true, autoClose: true }, (err, zip) => {
      if (err) return reject(err);
      const result = [];
      let total = 0;
      let entriesSeen = 0;
      let settled = false;

      const fail = error => {
        if (settled) return;
        settled = true;
        try { zip.close(); } catch {}
        reject(error);
      };

      zip.on('error', fail);
      zip.on('end', () => {
        if (!settled) {
          settled = true;
          resolve(result);
        }
      });

      zip.on('entry', entry => {
        entriesSeen++;
        if (entriesSeen > maxEntries) return fail(new Error('Archive contains too many entries.'));
        const name = String(entry.fileName || '');
        if (name.includes('\0')) return fail(new Error('Invalid archive entry.'));
        total += Number(entry.uncompressedSize || 0);
        if (total > 50 * 1024 * 1024) return fail(new Error('Archive expands beyond the inspection limit.'));

        if (!matcher(name)) {
          zip.readEntry();
          return;
        }

        if (!readText) {
          result.push({ name, size: Number(entry.uncompressedSize || 0) });
          zip.readEntry();
          return;
        }

        if (entry.uncompressedSize > 2 * 1024 * 1024) {
          return fail(new Error('A presentation slide is too large to inspect.'));
        }

        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError) return fail(streamError);
          const chunks = [];
          let size = 0;
          stream.on('data', chunk => {
            size += chunk.length;
            if (size > 2 * 1024 * 1024) stream.destroy(new Error('XML entry too large.'));
            else chunks.push(chunk);
          });
          stream.on('error', fail);
          stream.on('end', () => {
            result.push({ name, text: Buffer.concat(chunks).toString('utf8') });
            zip.readEntry();
          });
        });
      });

      zip.readEntry();
    });
  });
}

async function extractFile(filePath, ext) {
  const buffer = await fs.readFile(filePath);
  if (!checkSignature(ext, buffer)) throw new Error('File signature does not match its extension.');

  if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) {
    return { kind: 'image', text: '[Image uploaded. Image content is not text-extracted.]' };
  }

  if (ext === '.pdf') {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const pdf = await pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true
    }).promise;
    const pages = [];
    const count = Math.min(pdf.numPages, 80);

    for (let i = 1; i <= count; i++) {
      const page = await pdf.getPage(i);
      const data = await page.getTextContent();
      pages.push(data.items.map(item => item.str || '').join(' '));
      if (pages.join('\n').length > MAX_TEXT) break;
    }
    return { kind: 'pdf', text: pages.join('\n').slice(0, MAX_TEXT) };
  }

  if (ext === '.docx') {
    const result = await mammoth.extractRawText({ buffer });
    return { kind: 'word', text: result.value.slice(0, MAX_TEXT) };
  }

  if (ext === '.xlsx') {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const lines = [];

    for (const sheet of workbook.worksheets.slice(0, 20)) {
      lines.push(`Sheet: ${sheet.name}`);
      sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber > 1000 || lines.join('\n').length > MAX_TEXT) return;
        const values = [];
        row.eachCell({ includeEmpty: true }, cell => {
          let value = cell.text || '';
          if (typeof value !== 'string') value = String(value);
          values.push(value.slice(0, 500));
        });
        lines.push(values.join(' | '));
      });
    }
    return { kind: 'spreadsheet', text: lines.join('\n').slice(0, MAX_TEXT) };
  }

  if (ext === '.pptx') {
    const slides = await zipEntries(
      filePath,
      name => /^ppt\/slides\/slide\d+\.xml$/i.test(name),
      1000,
      true
    );
    const text = slides.map(slide => {
      const parts = [...slide.text.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)];
      return parts.map(part => decodeXml(part[1])).join(' ');
    }).join('\n');
    return { kind: 'presentation', text: text.slice(0, MAX_TEXT) };
  }

  if (ext === '.zip') {
    const entries = await zipEntries(filePath, () => true, 300, false);
    return {
      kind: 'archive',
      text: 'Archive listing (contents were not extracted):\n' +
        entries.map(e => `${e.name} (${e.size} bytes)`).join('\n')
    };
  }

  const raw = buffer.toString('utf8');
  if (raw.includes('\u0000')) throw new Error('Binary files are not supported as text.');
  if (ext === '.csv') {
    const rows = parseCsv(raw, { relax_column_count: true, skip_empty_lines: true, to_line: 1000 });
    return { kind: 'csv', text: rows.map(row => row.join(' | ')).join('\n').slice(0, MAX_TEXT) };
  }

  if (ext === '.json') {
    const parsed = JSON.parse(raw);
    return { kind: 'json', text: JSON.stringify(parsed, null, 2).slice(0, MAX_TEXT) };
  }

  return { kind: 'text', text: raw.slice(0, MAX_TEXT) };
}

export async function receiveUploads(req, owner) {
  if (!owner) throw new Error('Device authentication is required.');
  const created = [];
  const tasks = [];
  let count = 0;

  return new Promise((resolve, reject) => {
    let busboy;
    try {
      busboy = Busboy({
        headers: req.headers,
        limits: { files: MAX_FILES, fileSize: MAX_FILE, fields: 5 }
      });
    } catch {
      return reject(new Error('Invalid upload request.'));
    }

    let finished = false;
    const fail = async error => {
      if (finished) return;
      finished = true;
      await Promise.all(created.map(dir => fs.rm(dir, { recursive: true, force: true }).catch(() => {})));
      reject(error);
    };

    busboy.on('filesLimit', () => { void fail(new Error('Maximum five files per upload.')); });

    busboy.on('file', (field, stream, info) => {
      count++;
      if (field !== 'files' || count > MAX_FILES) {
        stream.resume();
        return;
      }

      const task = (async () => {
        const name = safeName(info.filename);
        const ext = path.extname(name).toLowerCase();
        if (!allowed.has(ext)) {
          stream.resume();
          throw new Error(`Unsupported file type: ${ext || 'unknown'}`);
        }

        const id = crypto.randomUUID();
        const dir = path.join(FILES_DIR, 'uploads', id);
        await fs.mkdir(dir, { recursive: true });
        created.push(dir);

        const filePath = path.join(dir, 'source' + ext);
        await pipeline(stream, createWriteStream(filePath, { flags: 'wx' }));

        const stat = await fs.stat(filePath);
        if (stream.truncated || stat.size > MAX_FILE) throw new Error(`${name} exceeds the upload limit.`);

        let extracted;
        let extractionError = '';
        try {
          extracted = await extractFile(filePath, ext);
        } catch (error) {
          extractionError = String(error.message || 'Could not read this file.').slice(0, 180);
          extracted = { kind: 'unsupported-content', text: '' };
        }

        const record = {
          id, owner, name, ext, size: stat.size, filePath,
          kind: extracted.kind,
          text: String(extracted.text || '').slice(0, MAX_TEXT),
          extractionError,
          createdAt: Date.now()
        };

        uploads.set(id, record);
        return {
          id, name, type: record.kind, size: record.size,
          readable: Boolean(record.text), warning: extractionError
        };
      })();

      tasks.push(task);
    });

    busboy.on('error', error => { void fail(error); });

    busboy.on('finish', async () => {
      if (finished) return;
      const results = await Promise.allSettled(tasks);
      const failed = results.find(item => item.status === 'rejected');
      if (failed) return fail(failed.reason);
      const files = results.map(item => item.value);
      if (!files.length) return fail(new Error('No files were uploaded.'));
      finished = true;
      resolve(files);
    });

    req.pipe(busboy);
  });
}

export async function resolveUploads(ids, owner) {
  if (!Array.isArray(ids) || ids.length > MAX_FILES) {
    throw new Error('Invalid attachment list.');
  }

  const seen = new Set();
  const result = [];
  let total = 0;

  for (const id of ids) {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id) || seen.has(id)) {
      throw new Error('Invalid attachment reference.');
    }
    seen.add(id);

    const item = uploads.get(id);
    if (!item || item.owner !== owner) {
      throw new Error('An attachment is missing or does not belong to this device. Upload it again.');
    }

    total += item.text.length;
    if (total > MAX_TOTAL_TEXT) throw new Error('Combined attachment text exceeds the limit.');

    const record = {
      name: item.name,
      kind: item.kind,
      text: item.text,
      warning: item.extractionError
    };

    // Keep the image in the authenticated upload store and only materialize a
    // bounded data URL for the owning device's current agent request.
    if (item.kind === 'image') {
      if (!IMAGE_MIME[item.ext]) {
        throw new Error('This image format cannot be sent for visual analysis.');
      }
      if (item.size > MAX_IMAGE_FOR_MODEL) {
        throw new Error('Images must be 5 MB or smaller for visual analysis.');
      }
      const bytes = await fs.readFile(item.filePath);
      record.dataUrl = `data:${IMAGE_MIME[item.ext]};base64,${bytes.toString('base64')}`;
    }

    result.push(record);
  }

  return result;
}
