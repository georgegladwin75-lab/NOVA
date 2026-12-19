/**
 * File creation inside the app: the same documents the NOVA server used to
 * generate with pdfkit/docx/exceljs/pptxgenjs, built here in the WebView and
 * handed to the chat as a local file link.
 */
import { jsPDF } from 'jspdf'

export type LocalFile = { name: string; url: string }
export type DocSection = { heading?: string; text?: string; bullets?: string[] }
export type SheetSpec = { name?: string; rows: unknown[][] }

const MAX_FILE_BYTES = 15 * 1024 * 1024

export function safeFileName(given: unknown, fallback: string, ext: string): string {
  const cleaned = String(given ?? fallback)
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .trim()
    .slice(0, 80)

  return `${cleaned || 'file'}.${ext}`
}

const MIME: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  html: 'text/html',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  svg: 'image/svg+xml',
  mp3: 'audio/mpeg',
}

async function toDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i])

  return `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`
}

async function makeFile(name: string, blob: Blob): Promise<LocalFile> {
  if (blob.size > MAX_FILE_BYTES) throw new Error('Generated file exceeds the 15 MB limit')

  // Keep file bytes with the task result. Blob URLs are tied to a WebView
  // document and can fail when the result is handed to the Android bridge.
  const url = await toDataUrl(blob)
  return { name, url }
}

/** A finished binary the agent produced on the phone (processed image, converted data). */
export async function binaryFile(name: string, blob: Blob): Promise<LocalFile> {
  return makeFile(name, blob)
}

function sectionsOf(input: unknown): DocSection[] {
  return Array.isArray(input)
    ? input
        .filter((section): section is DocSection => Boolean(section) && typeof section === 'object')
        .map((section) => ({
          heading: typeof section.heading === 'string' ? section.heading : '',
          text: typeof section.text === 'string' ? section.text : '',
          bullets: Array.isArray(section.bullets)
            ? section.bullets.filter((b): b is string => typeof b === 'string')
            : [],
        }))
    : []
}

export async function textFile(filename: unknown, content: string): Promise<LocalFile> {
  const ext = String(filename ?? '').match(/\.([a-z0-9]{1,5})$/i)?.[1]?.toLowerCase() ?? 'txt'
  const name = safeFileName(filename, 'note', ext)
  return makeFile(name, new Blob([content], { type: MIME[ext] || 'text/plain' }))
}

export async function pdfFile(title: string, sections: unknown, filename?: unknown): Promise<LocalFile> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  const margin = 56
  const width = doc.internal.pageSize.getWidth() - margin * 2
  let y = margin

  const breakPage = (needed: number) => {
    if (y + needed > doc.internal.pageSize.getHeight() - margin) {
      doc.addPage()
      y = margin
    }
  }

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(20)
  doc.splitTextToSize(title || 'Document', width).forEach((line: string) => {
    breakPage(26)
    doc.text(line, margin, y)
    y += 26
  })
  y += 10

  for (const section of sectionsOf(sections)) {
    if (section.heading) {
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(14)
      breakPage(22)
      doc.text(section.heading, margin, y)
      y += 20
    }

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(11)

    if (section.text) {
      for (const line of doc.splitTextToSize(section.text, width) as string[]) {
        breakPage(16)
        doc.text(line, margin, y)
        y += 16
      }
    }

    for (const bullet of section.bullets || []) {
      for (const line of doc.splitTextToSize(`• ${bullet}`, width) as string[]) {
        breakPage(16)
        doc.text(line, margin, y)
        y += 16
      }
    }

    y += 10
  }

  const blob = doc.output('blob')
  return makeFile(safeFileName(filename, title, 'pdf'), blob)
}

export async function imagePdfFile(filename: string, dataUrl: string): Promise<LocalFile> {
  if (!/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(dataUrl)) {
    throw new Error('This image format cannot be embedded in a PDF.');
  }
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 28;
  const image = doc.getImageProperties(dataUrl);
  const scale = Math.min((pageWidth - margin * 2) / image.width, (pageHeight - margin * 2) / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  const x = (pageWidth - width) / 2;
  const y = (pageHeight - height) / 2;
  const format = /png/i.test(image.fileType) ? 'PNG' : 'JPEG';
  doc.addImage(dataUrl, format, x, y, width, height);
  return makeFile(safeFileName(filename, 'image', 'pdf'), doc.output('blob'));
}

export async function docxFile(title: string, sections: unknown, filename?: unknown): Promise<LocalFile> {
  const { Document, Packer, Paragraph, HeadingLevel } = await import('docx')
  const children: any[] = [
    new Paragraph({ text: title || 'Document', heading: HeadingLevel.TITLE }),
  ]

  for (const section of sectionsOf(sections)) {
    if (section.heading) {
      children.push(new Paragraph({ text: section.heading, heading: HeadingLevel.HEADING_1 }))
    }
    if (section.text) children.push(new Paragraph({ text: section.text }))
    for (const bullet of section.bullets || []) {
      children.push(new Paragraph({ text: bullet, bullet: { level: 0 } }))
    }
  }

  const buffer = await Packer.toBlob(new Document({ sections: [{ children }] }))
  return makeFile(safeFileName(filename, title, 'docx'), buffer)
}

export async function xlsxFile(sheets: unknown, filename?: unknown): Promise<LocalFile> {
  const XLSX = await import('xlsx')
  const list = Array.isArray(sheets) ? (sheets as SheetSpec[]) : []
  if (!list.length) throw new Error('A spreadsheet needs at least one sheet')
  if (list.length > 8) {
    throw new Error('A spreadsheet is limited to 8 sheets. Split the data into multiple workbooks to keep every sheet.')
  }

  const book = (XLSX as any).utils.book_new()
  const usedNames = new Set<string>()
  const uniqueSheetName = (given: unknown, index: number) => {
    const base = String(given || `Sheet${index + 1}`)
      .replace(/[:\\/?*\[\]]/g, '_')
      .replace(/^'+|'+$/g, '')
      .trim()
      .slice(0, 31) || `Sheet${index + 1}`
    let candidate = base
    let suffix = 2
    while (usedNames.has(candidate.toLowerCase())) {
      const ending = ` (${suffix++})`
      candidate = `${base.slice(0, 31 - ending.length)}${ending}`
    }
    usedNames.add(candidate.toLowerCase())
    return candidate
  }

  list.forEach((sheet, index) => {
    const rows = Array.isArray(sheet?.rows) ? sheet.rows : []
    const clean = rows.map((row) => (Array.isArray(row) ? row : [row]))
    const worksheet = XLSX.utils.aoa_to_sheet(
      clean.map((row) =>
        row.map((cell) => {
          const formula = cell as { formula?: string }
          if (formula && typeof formula === 'object' && typeof formula.formula === 'string') {
            return { f: formula.formula.replace(/^=/, '') }
          }
          return cell
        })
      )
    )

    XLSX.utils.book_append_sheet(book, worksheet, uniqueSheetName(sheet?.name, index))
  })

  const data = XLSX.write(book, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer
  return makeFile(
    safeFileName(filename, 'spreadsheet', 'xlsx'),
    new Blob([data], { type: MIME.xlsx })
  )
}

export async function pptxFile(title: string, slides: unknown, filename?: unknown): Promise<LocalFile> {
  const PptxGenJS = (await import('pptxgenjs')).default
  const deck = new PptxGenJS()
  deck.layout = 'LAYOUT_16x9'

  const cover = deck.addSlide()
  cover.addText(title || 'Presentation', { x: 0.6, y: 2.2, w: 8.8, h: 1.4, fontSize: 34, bold: true })

  for (const slide of Array.isArray(slides) ? slides : []) {
    const source = slide as { title?: unknown; bullets?: unknown; notes?: unknown }
    const page = deck.addSlide()
    if (typeof source.title === 'string' && source.title) {
      page.addText(source.title, { x: 0.6, y: 0.5, w: 8.8, h: 0.9, fontSize: 24, bold: true })
    }
    const bullets = Array.isArray(source.bullets)
      ? source.bullets.filter((b): b is string => typeof b === 'string')
      : []
    if (bullets.length) {
      page.addText(
        bullets.map((line) => ({ text: line, options: { bullet: true } })),
        { x: 0.8, y: 1.6, w: 8.4, h: 3.8, fontSize: 16 }
      )
    }
    if (typeof source.notes === 'string' && source.notes) page.addNotes(source.notes)
  }

  const blob = (await deck.write({ outputType: 'blob' })) as Blob
  return makeFile(safeFileName(filename, title, 'pptx'), blob)
}

function escapeXml(value: string) {
  return value.replace(/[<>&"]/g, (char) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[char] as string))
}

export async function chartFile(
  kind: 'bar' | 'line' | 'pie',
  title: string,
  labels: string[],
  values: number[],
  unit?: string,
  filename?: unknown
): Promise<LocalFile> {
  const width = 720
  const height = 420
  const pad = 56
  const max = Math.max(...values, 1)
  const plotW = width - pad * 2
  const plotH = height - pad * 2

  const palette = ['#4f8cff', '#34c759', '#ff9f0a', '#ff3b30', '#af52de', '#00c7be', '#ffd60a', '#8e8e93']
  let body = ''

  if (kind === 'pie') {
    const total = values.reduce((sum, value) => sum + (value > 0 ? value : 0), 0) || 1
    let angle = 0
    const cx = width / 2
    const cy = height / 2 + 10
    const r = 140

    values.forEach((value, index) => {
      const slice = (Math.max(value, 0) / total) * Math.PI * 2
      const x1 = cx + r * Math.cos(angle)
      const y1 = cy + r * Math.sin(angle)
      angle += slice
      const x2 = cx + r * Math.cos(angle)
      const y2 = cy + r * Math.sin(angle)
      const large = slice > Math.PI ? 1 : 0
      body += `<path d="M${cx} ${cy} L${x1} ${y1} A${r} ${r} 0 ${large} 1 ${x2} ${y2} Z" fill="${palette[index % palette.length]}" stroke="#fff" stroke-width="1"/>`
      body += `<text x="${width - 12}" y="${pad + index * 22}" font-size="13" text-anchor="end" fill="#333">${escapeXml(labels[index] ?? '')} ${Math.round((Math.max(value, 0) / total) * 100)}%</text>`
    })
  } else {
    const step = labels.length ? plotW / labels.length : plotW
    const barW = Math.max(8, step * 0.55)
    const points: string[] = []

    const base = pad + plotH
    body += `<line x1="${pad}" y1="${base}" x2="${pad + plotW}" y2="${base}" stroke="#bbb"/>`
    body += `<line x1="${pad}" y1="${pad}" x2="${pad}" y2="${base}" stroke="#bbb"/>`

    values.forEach((value, index) => {
      const barH = (Math.max(value, 0) / max) * (plotH - 8)
      const x = pad + index * step
      if (kind === 'bar') {
        body += `<rect x="${x + (step - barW) / 2}" y="${base - barH}" width="${barW}" height="${barH}" fill="${palette[index % palette.length]}" rx="3"/>`
      } else {
        points.push(`${x + step / 2},${base - barH}`)
      }
      body += `<text x="${x + step / 2}" y="${base + 18}" font-size="11" text-anchor="middle" fill="#444">${escapeXml(labels[index] ?? '')}</text>`
      body += `<text x="${x + step / 2}" y="${base - barH - 6}" font-size="11" text-anchor="middle" fill="#333">${value}${unit ? escapeXml(unit) : ''}</text>`
    })

    if (kind === 'line' && points.length) {
      body += `<polyline points="${points.join(' ')}" fill="none" stroke="${palette[0]}" stroke-width="3"/>`
      for (const point of points) {
        const [px, py] = point.split(',')
        body += `<circle cx="${px}" cy="${py}" r="4" fill="${palette[0]}"/>`
      }
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + `<rect width="${width}" height="${height}" fill="#ffffff"/>`
    + `<text x="${pad}" y="${pad - 24}" font-size="20" font-weight="700" fill="#111">${escapeXml(title || 'Chart')}</text>`
    + body
    + '</svg>'

  return makeFile(safeFileName(filename, title, 'svg'), new Blob([svg], { type: MIME.svg }))
}

export async function audioFile(
  text: string,
  apiKey: string,
  voiceId: string,
  fetchImpl: typeof fetch,
  filename?: unknown,
  signal?: AbortSignal
): Promise<LocalFile> {
  if (!apiKey) throw new Error('Spoken files need a Fish Audio key in Settings.')

  const response = await fetchImpl('https://api.fish.audio/v1/tts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      model: 's2.1-pro-free',
    },
    body: JSON.stringify({
      text: text.slice(0, 4000),
      reference_id: voiceId || undefined,
      format: 'mp3',
    }),
    ...(signal ? { signal } : {}),
  })

  if (!response.ok) throw new Error(`Fish Audio HTTP ${response.status}`)

  const bytes = await response.arrayBuffer()
  return makeFile(safeFileName(filename, 'nova-audio', 'mp3'), new Blob([bytes], { type: MIME.mp3 }))
}
