import { describe, expect, it } from "vitest";
import {
  GLASSES_PICTURES_GLOBAL,
  acupointCatalog,
  installGlassesPictures,
  pngBase64,
  shortHash,
  type GlassesPicturesTarget,
} from "../lens-pictures";
import { MAP_POINTS } from "@/lib/acupuncture-map/points";

describe("lens pictures", () => {
  it("lists every drawn point with a stable version", async () => {
    const a = await acupointCatalog();
    const b = await acupointCatalog();
    expect(a.version).toBe(b.version);
    expect(a.version).toMatch(/^lens-2-[0-9a-z]+$/);
    expect(a.codes.filter((c) => !c.includes("+"))).toHaveLength(MAP_POINTS.length);
    expect(a.codes).toContain("ST-36");
    // Treatment plans are drawn ahead too.
    expect(a.codes.some((c) => c.includes("+"))).toBe(true);
  });

  it("hashes differently for different input", () => {
    expect(shortHash("a")).not.toBe(shortHash("b"));
  });

  it("strips only a PNG data URL prefix", () => {
    expect(pngBase64("data:image/png;base64,QUJD")).toBe("QUJD");
    expect(pngBase64("data:image/jpeg;base64,QUJD")).toBeNull();
  });

  it("installs and removes the renderers for the iPhone app", () => {
    const target: GlassesPicturesTarget = {};
    const remove = installGlassesPictures(target);
    expect(typeof target[GLASSES_PICTURES_GLOBAL]?.acupoint).toBe("function");
    expect(typeof target[GLASSES_PICTURES_GLOBAL]?.acupointCatalog).toBe("function");
    remove();
    expect(target[GLASSES_PICTURES_GLOBAL]).toBeUndefined();
  });
});
