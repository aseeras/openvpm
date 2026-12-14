/**
 * Pictures the staff app's glasses mode can ask the page for, to show on
 * the lens of Meta Ray-Ban Display glasses. The iPhone app calls
 * `window.zenpawsGlassesPictures.acupoint("ST-36")` and gets back a 600 x 600
 * PNG as base64 (or null), which it hands to Meta's display toolkit as a
 * local image: nothing is fetched by the glasses themselves.
 *
 * Drawing happens in the page because the dog drawings are React SVG
 * components; the server needs no image library for this.
 */

/** The native side looks the renderer up here. */
export const GLASSES_PICTURES_GLOBAL = "zenpawsGlassesPictures";

export type GlassesPictures = {
  acupoint: (code: string) => Promise<string | null>;
};

export type GlassesPicturesTarget = {
  [GLASSES_PICTURES_GLOBAL]?: GlassesPictures;
};

/** Strips the "data:image/png;base64," prefix. */
export function pngBase64(dataUrl: string): string | null {
  const prefix = "data:image/png;base64,";
  return dataUrl.startsWith(prefix) ? dataUrl.slice(prefix.length) : null;
}

/** Draws the point's close-up and returns it as base64 PNG, or null when the point is not drawn on the map. */
export async function renderAcupointPicture(code: string): Promise<string | null> {
  const [{ createElement }, { renderToStaticMarkup }, picture] = await Promise.all([
    import("react"),
    import("react-dom/server"),
    import("@/components/acupuncture/acupoint-picture"),
  ]);
  if (!picture.acupointFrame(code)) return null;
  const svg = renderToStaticMarkup(createElement(picture.AcupointPicture, { code }));
  const size = picture.LENS_PICTURE_SIZE;
  const image = new Image(size, size);
  image.decoding = "async";
  const loaded = new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("Could not draw the point picture"));
  });
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await loaded;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.fillStyle = "#fbf9f6";
  context.fillRect(0, 0, size, size);
  context.drawImage(image, 0, 0, size, size);
  return pngBase64(canvas.toDataURL("image/png"));
}

/** Makes the renderers reachable from the iPhone app; returns a function that removes them. */
export function installGlassesPictures(
  target: GlassesPicturesTarget = window as unknown as GlassesPicturesTarget,
): () => void {
  const pictures: GlassesPictures = { acupoint: renderAcupointPicture };
  target[GLASSES_PICTURES_GLOBAL] = pictures;
  return () => {
    if (target[GLASSES_PICTURES_GLOBAL] === pictures) delete target[GLASSES_PICTURES_GLOBAL];
  };
}
