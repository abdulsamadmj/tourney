/**
 * Resizes and compresses an image file in the browser using an offscreen canvas.
 */
export async function compressImageToWebp(file: File, maxDimension = 600, quality = 0.82): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Failed to initialize image compression canvas.');
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (webpBlob) => {
        if (webpBlob) {
          resolve(webpBlob);
          return;
        }
        // Fallback to JPEG if WebP encoding isn't supported
        canvas.toBlob(
          (jpgBlob) => (jpgBlob ? resolve(jpgBlob) : reject(new Error('Image compression failed.'))),
          'image/jpeg',
          quality
        );
      },
      'image/webp',
      quality
    );
  });
}
