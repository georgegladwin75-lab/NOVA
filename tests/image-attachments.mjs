import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createImageDataUrl, MAX_IMAGE_FOR_MODEL } from '../server/image-payload.js';

let failed = 0;
const check = (name, condition) => {
  console.log(condition ? 'PASS' : 'FAIL', name);
  if (!condition) failed++;
};

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-image-test-'));
try {
  const sample = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const imagePath = path.join(dir, 'sample.png');
  await fs.writeFile(imagePath, sample);

  const dataUrl = await createImageDataUrl(imagePath, '.png', sample.length);
  check('PNG is converted to a correctly typed data URL',
    dataUrl === `data:image/png;base64,${sample.toString('base64')}`);
  check('Image payload is bounded to five megabytes',
    MAX_IMAGE_FOR_MODEL === 5 * 1024 * 1024);

  let unsupported = false;
  try { await createImageDataUrl(imagePath, '.svg', sample.length); }
  catch (error) { unsupported = /format/.test(error.message); }
  check('Unsupported image formats are rejected', unsupported);

  let oversized = false;
  try { await createImageDataUrl(imagePath, '.png', MAX_IMAGE_FOR_MODEL + 1); }
  catch (error) { oversized = /5 MB/.test(error.message); }
  check('Oversized images are rejected before reading', oversized);

  let changed = false;
  try { await createImageDataUrl(imagePath, '.png', sample.length + 1); }
  catch (error) { changed = /changed/.test(error.message); }
  check('Changed file sizes are rejected', changed);
} finally {
  await fs.rm(dir, { recursive: true, force: true });
}

if (failed) {
  console.error(`${failed} image attachment test(s) failed.`);
  process.exitCode = 1;
} else {
  console.log('All image attachment tests passed.');
}
