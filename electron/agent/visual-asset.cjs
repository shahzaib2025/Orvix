const fs = require('node:fs');
const path = require('node:path');
const { isHiddenPath } = require('./file-policy.cjs');
const { canonicalTarget } = require('./workspace-manager.cjs');

async function readVisualAsset({ file, taskId, requestId, workspaces, imageStore, signal }) {
  if (signal.aborted) throw new Error('Task cancelled.');
  const issuedPreview = imageStore.previewFor?.(taskId, file);
  if (issuedPreview) {
    // Only images issued by this store for this task bypass workspace lookup.
    imageStore.read(issuedPreview);
    return { file: issuedPreview.file, images: [issuedPreview], source: 'preview', verificationEligible: true, note: 'Previously captured image from this task; reused without a new browser capture.' };
  }
  const issuedReference = imageStore.referenceFor?.(taskId, file);
  if (issuedReference) {
    imageStore.read(issuedReference);
    return { file: issuedReference.file, name: issuedReference.name, images: [issuedReference], source: 'user-reference', verificationEligible: false, note: 'Previously attached user reference image from this task; reused without a workspace copy.' };
  }
  workspaces.assert(taskId, file);
  const target = canonicalTarget(file);
  workspaces.assert(taskId, target);
  if (isHiddenPath(file) || isHiddenPath(target) || !/\.(png|jpe?g|webp)$/i.test(target)) throw new Error('Choose a non-sensitive PNG, JPEG or WebP inside the approved workspace.');
  const stat = fs.statSync(target);
  if (!stat.isFile() || !stat.size || stat.size > 10_000_000) throw new Error('Visual assets must be files up to 10 MB.');
  const { loadImage, createCanvas } = require('@napi-rs/canvas');
  const source = await loadImage(fs.readFileSync(target));
  if (source.width * source.height > 40_000_000) throw new Error('Image exceeds the 40 megapixel limit.');
  const scale = Math.min(1, 1600 / Math.max(source.width, source.height));
  const canvas = createCanvas(Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)));
  const context = canvas.getContext('2d');
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  let data = null;
  let outputMime = 'image/jpeg';
  if (/\.(png|webp)$/i.test(target)) {
    const pngData = canvas.toBuffer('image/png');
    if (pngData.length <= 1_000_000) {
      data = pngData;
      outputMime = 'image/png';
    }
  }
  if (!data) {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    for (const quality of [82, 65, 45]) { data = canvas.toBuffer('image/jpeg', quality); if (data.length <= 1_000_000) break; }
  }
  if (signal.aborted) throw new Error('Task cancelled.');
  return { file: target, name: path.basename(target), originalWidth: source.width, originalHeight: source.height,
    width: canvas.width, height: canvas.height, images: [imageStore.savePreview(taskId, requestId, 'asset', data, outputMime)],
    source: 'workspace-file', verificationEligible: false,
    note: outputMime === 'image/png'
      ? 'Inspection copy saved as lossless PNG. Original asset is unchanged. This is not a managed preview capture; use preview for source-bound verification.'
      : 'Inspection copy is resized and transparent areas are shown on white. Original asset is unchanged. This is not a managed preview capture; use preview for source-bound verification.' };
}
module.exports = { readVisualAsset };
