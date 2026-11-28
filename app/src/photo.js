// Shrink a camera photo on the phone before upload: 12 MP → ~1456 px long edge
// (what the vision model reads natively), JPEG ~85 %. A few hundred KB instead
// of several MB, so scanning stays quick on mobile data.
// <img> decoding applies EXIF orientation, so portrait photos stay upright.
export async function shrinkPhoto(file, maxEdge = 1456, quality = 0.85) {
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality));
    const base64 = await new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).split(',')[1]);
      r.onerror = rej;
      r.readAsDataURL(blob);
    });
    return { base64, previewUrl: URL.createObjectURL(blob), width: w, height: h, bytes: blob.size };
  } finally {
    URL.revokeObjectURL(src);
  }
}
