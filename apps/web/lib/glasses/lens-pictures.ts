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
  /** A point code ("ST-36") or several joined with "+" ("BL-23+GB-30"). */
  acupoint: (code: string) => Promise<string | null>;
  /**
   * Every point that has a picture, and a version that changes whenever the
   * points or drawings change. The iPhone app draws them all ahead of time
   * and keeps them, so the lens can show a point with the phone locked.
   */
  acupointCatalog: () => Promise<{ version: string; codes: string[] }>;
};

/** Bump when the lens picture's drawing changes. */
const PICTURE_STYLE = "lens-2";

/** A short, stable hash (djb2) for the catalog version. */
export function shortHash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export async function acupointCatalog(): Promise<{ version: string; codes: string[] }> {
  const [{ MAP_POINTS }, picture, plans] = await Promise.all([
    import("@/lib/acupuncture-map/points"),
    import("@/components/acupuncture/acupoint-picture"),
    tutorialPictureKeys(),
  ]);
  const single = MAP_POINTS.map((p) => p.code).filter((code) => picture.acupointFrame(code) !== null);
  const codes = [...single, ...plans.filter((key) => !single.includes(key))];
  const fingerprint = JSON.stringify([
    MAP_POINTS.map((p) => [p.code, p.marks, Boolean(p.locationSource)]),
    plans,
  ]);
  return { version: `${PICTURE_STYLE}-${shortHash(fingerprint)}`, codes };
}

/**
 * The picture keys of every treatment plan the assistant can read out (each
 * tutorial, for each dog size and age), so plan pictures are drawn ahead too.
 */
export async function tutorialPictureKeys(): Promise<string[]> {
  const [{ TUTORIALS }, { lookupTutorial, pictureKey }] = await Promise.all([
    import("@/lib/acupuncture-map/tutorials"),
    import("@/lib/acupuncture-map/lookup"),
  ]);
  const keys = new Set<string>();
  for (const t of TUTORIALS) {
    for (const size of ["toy", "small", "medium", "large", "giant"] as const) {
      for (const age of ["young", "adult", "senior"] as const) {
        const result = lookupTutorial(t.id, { size, age });
        if (!result.found) continue;
        const key = pictureKey(result.plan.flatMap((item) => item.points));
        if (key) keys.add(key);
      }
    }
  }
  return [...keys];
}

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
  const pictures: GlassesPictures = { acupoint: renderAcupointPicture, acupointCatalog };
  target[GLASSES_PICTURES_GLOBAL] = pictures;
  return () => {
    if (target[GLASSES_PICTURES_GLOBAL] === pictures) delete target[GLASSES_PICTURES_GLOBAL];
  };
}
