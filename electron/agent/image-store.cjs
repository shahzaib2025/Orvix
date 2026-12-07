const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const idPattern = /^[\w-]{1,100}$/;
const mimeExtensions = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };
const reviewImageFilePattern = /^[\w-]{1,100}-(?:[01]\.(?:png|jpg|webp|gif)|preview-(?:desktop|mobile|asset|viewport-[1-4])-[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:jpg|png))$/i;
const reviewImageIdPattern = /^([\w-]{1,100})\/([\w-]{1,100}-(?:[01]\.(?:png|jpg|webp|gif)|preview-(?:desktop|mobile|asset|viewport-[1-4])-[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:jpg|png)))$/i;

const MAX_VISION_DIMENSION = 2560;
const MAX_VISION_PIXELS = 3_600_000;

function clampImageBuffer(data, mime) {
  if (!Buffer.isBuffer(data) || !data.length) return data;
  try {
    const { Image, createCanvas } = require('@napi-rs/canvas');
    const img = new Image();
    img.src = data;
    if (img.width > MAX_VISION_DIMENSION || img.height > MAX_VISION_DIMENSION || (img.width * img.height) > MAX_VISION_PIXELS) {
      const scale = Math.min(
        1,
        MAX_VISION_DIMENSION / Math.max(img.height, 1),
        MAX_VISION_DIMENSION / Math.max(img.width, 1),
        Math.sqrt(MAX_VISION_PIXELS / Math.max(img.width * img.height, 1))
      );
      const canvas = createCanvas(Math.max(1, Math.round(img.width * scale)), Math.max(1, Math.round(img.height * scale)));
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const outputMime = mime === 'image/png' ? 'image/png' : 'image/jpeg';
      return outputMime === 'image/png' ? canvas.toBuffer('image/png') : canvas.toBuffer('image/jpeg', 70);
    }
  } catch {}
  return data;
}

function createImageStore(app) {
  const root = path.join(app.getPath('userData'), 'agent-images');
  fs.mkdirSync(root, { recursive: true });
  const issuedPreviews = new Map();
  const issuedReferences = new Map();
  const issuedReviewImages = new Set();
  function save(taskId, requestId, images) {
    if (![taskId, requestId].every(id => typeof id === 'string' && idPattern.test(id))) throw new Error('Invalid image task ID.');
    if (!Array.isArray(images)) throw new Error('Reference images must be an array.');
    const directory = path.join(root, taskId);
    fs.mkdirSync(directory, { recursive: true });
    return images.map((image, index) => {
      let mime = String(image?.mime ?? '').toLowerCase();
      if (mime === 'image/jpg') mime = 'image/jpeg';
      const extension = mimeExtensions[mime];
      if (!extension || typeof image.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(image.data)) throw new Error('Unsupported reference image.');
      const data = Buffer.from(image.data, 'base64');
      if (!data.length || data.length > 800_000) throw new Error('Reference image exceeds the 800 KB processed-image limit.');
      const valid = mime === 'image/png' ? data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : mime === 'image/jpeg' ? data[0] === 0xff && data[1] === 0xd8
          : mime === 'image/gif' ? data.toString('ascii', 0, 3) === 'GIF'
            : data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP';
      if (!valid) throw new Error('Reference image data does not match its format.');
      const file = path.join(directory, `${requestId}-${index}${extension}`);
      fs.writeFileSync(file, data, { mode: 0o600 });
      const ref = { type: 'orvix_image_ref', file, mime, name: String(image.name ?? 'Reference image').slice(0, 120), userReference: true };
      issuedReferences.set(path.resolve(file), { taskId, ref });
      return ref;
    });
  }
  function read(ref) {
    const file = path.resolve(String(ref?.file ?? ''));
    const relative = path.relative(root, file);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || !Object.hasOwn(mimeExtensions, ref?.mime)) throw new Error('Invalid image reference.');
    let data = fs.readFileSync(file);
    if (!data.length || data.length > 1_000_000) throw new Error('Saved reference image is unavailable or too large.');
    const clamped = clampImageBuffer(data, ref?.mime);
    if (clamped !== data) {
      data = clamped;
      try { fs.writeFileSync(file, data); } catch {}
    }
    return data.toString('base64');
  }
  function reviewImageMeta(taskId, requestId, ref) {
    if (![taskId, requestId].every(id => typeof id === 'string' && idPattern.test(id))) return null;
    const file = path.resolve(String(ref?.file ?? ''));
    const relative = path.relative(root, file);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
    const parts = relative.split(path.sep);
    if (parts.length !== 2 || !idPattern.test(parts[0]) || !reviewImageFilePattern.test(parts[1])) return null;
    const extension = path.extname(parts[1]).toLowerCase();
    const mime = Object.keys(mimeExtensions).find(type => mimeExtensions[type] === extension);
    if (!mime || ref?.mime !== mime) return null;
    try {
      const imageRoot = fs.realpathSync(root);
      const directory = fs.realpathSync(path.join(root, parts[0]));
      const realFile = fs.realpathSync(file);
      if (path.dirname(directory) !== imageRoot || path.dirname(realFile) !== directory) return null;
      const stat = fs.statSync(realFile);
      if (!stat.isFile() || stat.size < 1 || stat.size > 1_000_000) return null;
    } catch { return null; }
    const id = `${parts[0]}/${parts[1]}`;
    const accessKey = `${taskId}\0${requestId}\0${id}`;
    issuedReviewImages.add(accessKey);
    if (issuedReviewImages.size > 4096) issuedReviewImages.delete(issuedReviewImages.values().next().value);
    const suppliedName = String(ref?.name ?? '').replace(/\\/g, '/').split('/').pop().slice(0, 120);
    return { id, name: suppliedName || 'Review image', mime };
  }
  function readReviewImage(taskId, requestId, imageId, allowSavedActivity = false) {
    if (![taskId, requestId].every(id => typeof id === 'string' && idPattern.test(id)) || typeof imageId !== 'string') throw new Error('Invalid review image request.');
    const match = reviewImageIdPattern.exec(imageId);
    const accessKey = `${taskId}\0${requestId}\0${imageId}`;
    if (!match || (!issuedReviewImages.has(accessKey) && !allowSavedActivity)) throw new Error('This image is not attached to the requested visual review.');
    const [, imageTaskId, filename] = match;
    const directory = path.resolve(root, imageTaskId);
    const file = path.resolve(directory, filename);
    if (path.dirname(directory) !== path.resolve(root) || path.dirname(file) !== directory) throw new Error('Invalid review image path.');
    const realRoot = fs.realpathSync(root);
    const realDirectory = fs.realpathSync(directory);
    const realFile = fs.realpathSync(file);
    if (path.dirname(realDirectory) !== realRoot || path.dirname(realFile) !== realDirectory) throw new Error('Review image path is outside its task folder.');
    const stat = fs.statSync(realFile);
    if (!stat.isFile() || stat.size < 1 || stat.size > 1_000_000) throw new Error('Review image is unavailable or too large.');
    let data = fs.readFileSync(realFile);
    const extension = path.extname(filename).toLowerCase();
    const mime = Object.keys(mimeExtensions).find(type => mimeExtensions[type] === extension);
    if (!mime) throw new Error('Unsupported review image format.');
    const clamped = clampImageBuffer(data, mime);
    if (clamped !== data) {
      data = clamped;
      try { fs.writeFileSync(realFile, data); } catch {}
    }
    return { mime, data: data.toString('base64') };
  }
  function savePreview(taskId, requestId, label, data, mime = 'image/jpeg') {
    if (![taskId, requestId].every(id => typeof id === 'string' && idPattern.test(id)) || !/^(desktop|mobile|asset|viewport-[1-4])$/.test(label)) throw new Error('Invalid preview image ID.');
    const outputMime = mime === 'image/png' ? 'image/png' : 'image/jpeg';
    const ext = outputMime === 'image/png' ? '.png' : '.jpg';
    const directory = path.join(root, taskId);
    fs.mkdirSync(directory, { recursive: true });
    const file = path.join(directory, `${requestId}-preview-${label}-${crypto.randomUUID()}${ext}`);
    data = clampImageBuffer(data, outputMime);
    if (!Buffer.isBuffer(data) || !data.length || data.length > 1_000_000) throw new Error('Preview screenshot is too large.');
    fs.writeFileSync(file, data, { mode: 0o600 });
    const ref = { type: 'orvix_image_ref', file, mime: outputMime, name: `${label} preview` };
    issuedPreviews.set(path.resolve(file), { taskId, ref });
    return ref;
  }
  function forget(taskId) {
    if (typeof taskId !== 'string' || !idPattern.test(taskId)) throw new Error('Invalid image task ID.');
    const directory = path.resolve(root, taskId);
    if (path.dirname(directory) !== path.resolve(root)) throw new Error('Invalid image directory.');
    fs.rmSync(directory, { recursive: true, force: true });
    for (const [file, saved] of issuedPreviews) if (saved.taskId === taskId) issuedPreviews.delete(file);
    for (const [file, saved] of issuedReferences) if (saved.taskId === taskId) issuedReferences.delete(file);
    for (const key of issuedReviewImages) if (key.startsWith(`${taskId}\0`)) issuedReviewImages.delete(key);
  }
  function previewFor(taskId, file) {
    const saved = issuedPreviews.get(path.resolve(String(file ?? '')));
    return saved?.taskId === taskId ? saved.ref : null;
  }
  function referenceFor(taskId, fileOrName) {
    const raw = String(fileOrName ?? '').trim();
    if (!raw) return null;
    const exact = issuedReferences.get(path.resolve(raw));
    if (exact?.taskId === taskId) return exact.ref;
    const needle = path.basename(raw).toLowerCase();
    for (const saved of issuedReferences.values()) {
      if (saved.taskId !== taskId) continue;
      if (String(saved.ref?.name ?? '').trim().toLowerCase() === raw.toLowerCase()
        || path.basename(saved.ref?.file ?? '').toLowerCase() === needle) {
        return saved.ref;
      }
    }
    return null;
  }
  return { save, read, savePreview, previewFor, referenceFor, reviewImageMeta, readReviewImage, forget };
}

function visualImages(value) {
  const images = [], seen = new Set();
  const add = (ref, name) => {
    if (!ref?.file || seen.has(ref.file)) return;
    seen.add(ref.file); images.push({ ...ref, name: name || ref.name });
  };
  for (const view of value?.views ?? []) {
    add(view.image, `${view.label} page`);
    for (const frame of view.motion?.frames ?? []) add(frame.image, `${view.label} motion: ${frame.label}`);
  }
  for (const ref of value?.images ?? []) add(ref);
  return images;
}

module.exports = { createImageStore, visualImages };
