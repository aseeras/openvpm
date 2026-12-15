/**
 * Browser-side: shrink a phone photo of a pet's food or its label before it
 * is read or uploaded. Labels stay readable at 1600 px on the long side, and
 * the file stays well under the server and model limits.
 */

const MAX_SIDE = 1600;
const JPEG_QUALITY = 0.85;

export type ShrunkFoodPhoto = {
  /** Base64 JPEG without the data: prefix. */
  base64: string;
  /** The same JPEG as a file, ready to upload. */
  file: File;
};

export async function shrinkFoodPhoto(
  original: File,
  fileName = "food-photo.jpg",
): Promise<ShrunkFoodPhoto> {
  const bitmap = await createImageBitmap(original);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas");
    context.drawImage(bitmap, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
    const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    return { base64, file: new File([bytes], fileName, { type: "image/jpeg" }) };
  } finally {
    bitmap.close();
  }
}

/** File name for a food photo taken today, e.g. "Bear food photo 2026-12-15.jpg". */
export function foodPhotoFileName(petName: string, now = new Date()): string {
  const safe = petName.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 60) || "Pet";
  return `${safe} food photo ${now.toISOString().slice(0, 10)}.jpg`;
}
