import { Capacitor, registerPlugin } from '@capacitor/core'

type OcrResult = { text: string; blocks?: number }
type NovaOcrPlugin = {
  recognize(options: { data: string }): Promise<OcrResult>
}

const NovaOcr = registerPlugin<NovaOcrPlugin>('NovaOcr')

export async function recognizeImageDataUrl(dataUrl: string): Promise<string> {
  if (!/^data:image\/(png|jpe?g|webp|bmp);base64,/i.test(dataUrl)) {
    throw new Error('OCR needs a PNG, JPEG, WebP or BMP image.')
  }
  if (!Capacitor.isNativePlatform()) {
    throw new Error('On-device OCR is available in the NOVA Android app.')
  }
  const result = await NovaOcr.recognize({ data: dataUrl })
  return (result.text || '').trim()
}
