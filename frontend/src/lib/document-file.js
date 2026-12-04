// lib/document-file.js
// Prepares a driver document for upload.
//
// Desktop browsers usually send a tidy PDF. Phones often send a 4–8 MB camera
// photo, and iPhones may send HEIC, which the OCR endpoint does not accept.
// This helper downscales large photos to a sensible size and converts them to
// JPEG before the base64 upload. PDFs are passed through untouched.

const MAX_IMAGE_EDGE = 2000;          // enough detail for a document photo
const RECOMPRESS_ABOVE_BYTES = 1.5 * 1024 * 1024;
const JPEG_QUALITY = 0.85;

function loadImage(file) {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file).catch(() => loadWithObjectUrl(file));
  }
  return loadWithObjectUrl(file);
}

function loadWithObjectUrl(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This image could not be read. Try a JPG or PNG.'));
    };
    image.src = url;
  });
}

function toJpegName(name) {
  const base = name.replace(/\.[^.]+$/, '');
  return `${base || 'document'}.jpg`;
}

export async function prepareDocument(file) {
  if (!file || !file.type?.startsWith('image/')) return file;

  const isHeic = /^image\/(heic|heif)$/i.test(file.type);
  const shouldShrink = file.size > RECOMPRESS_ABOVE_BYTES;

  // A small JPEG or PNG is already fine; do not degrade it. Anything larger
  // is downscaled and re-encoded, which also converts HEIC/HEIF photos.
  if (!isHeic && !shouldShrink) return file;

  let bitmap;
  try {
    bitmap = await loadImage(file);
  } catch {
    // Some browsers cannot decode HEIC. Fall back to the original file so the
    // user still sees a clear upload error rather than a silent failure.
    return file;
  }

  const width = bitmap.width || bitmap.naturalWidth;
  const height = bitmap.height || bitmap.naturalHeight;
  if (!width || !height) return file;

  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));

  const context = canvas.getContext('2d');
  if (!context) return file;
  // White background: PNG documents may have transparency, which JPEG cannot.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  if (typeof bitmap.close === 'function') bitmap.close();

  const blob = await new Promise((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY)
  );
  if (!blob) return file;

  // If the original was already small and only mildly over the limit, keep it
  // when the conversion did not actually help.
  if (!isHeic && blob.size >= file.size) return file;

  return new File([blob], toJpegName(file.name), {
    type: 'image/jpeg',
    lastModified: Date.now(),
  });
}
