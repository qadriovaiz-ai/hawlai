// A photo shrunk in the browser before it is sent — D2 of
// docs/PLAN-PHOTO-PRODUCTS.md, 28 Nov 2026. A phone photo is often 4-8MB;
// a request body over ~4.5MB never reaches the server on Vercel, and the
// server refuses anything over 5MB (the Products tab's own limit). 1600px
// on the long side, as JPEG, is plenty for a product photo and a few
// hundred KB.

export const MAX_SIDE = 1600;

/** The size to draw at: the long side at most MAX_SIDE, never enlarged. */
export function fitWithin(width: number, height: number, max = MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

export async function shrinkPhoto(file: File): Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return { ok: false, error: "Only JPG, PNG or WEBP photos." };
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return { ok: false, error: "This browser couldn't prepare the photo." };
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    return { ok: true, dataUrl: canvas.toDataURL("image/jpeg", 0.85) };
  } catch {
    return { ok: false, error: "Couldn't read that photo — try another." };
  }
}
