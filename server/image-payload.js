import fs from 'node:fs/promises';

export const MAX_IMAGE_FOR_MODEL = 5 * 1024 * 1024;

const IMAGE_MIME = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
});

export async function createImageDataUrl(filePath, extension, expectedSize) {
  const mime = IMAGE_MIME[String(extension || '').toLowerCase()];
  if (!mime) throw new Error('This image format cannot be sent for visual analysis.');
  if (!Number.isSafeInteger(expectedSize) || expectedSize < 1 || expectedSize > MAX_IMAGE_FOR_MODEL) {
    throw new Error('Images must be 5 MB or smaller for visual analysis.');
  }

  const bytes = await fs.readFile(filePath);
  if (bytes.length !== expectedSize || bytes.length > MAX_IMAGE_FOR_MODEL) {
    throw new Error('The uploaded image changed or exceeds the visual analysis limit.');
  }

  return `data:${mime};base64,${bytes.toString('base64')}`;
}
