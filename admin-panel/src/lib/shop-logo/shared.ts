/** The shop's logo: what the browser prepares, what the server accepts and what stands in without one. */
export const SHOP_LOGO_SIZE = 256;
export const SHOP_LOGO_MAX_BYTES = 1024 * 1024;

/** A PNG of exactly the prepared size; the dimensions are read from its IHDR header. */
export function isShopLogoPng(bytes: Uint8Array): boolean {
  if (bytes.length < 33 || bytes.length > SHOP_LOGO_MAX_BYTES) return false;
  const head = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82];
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  return head.every((byte, i) => bytes[i] === byte)
    && view.getUint32(16) === SHOP_LOGO_SIZE && view.getUint32(20) === SHOP_LOGO_SIZE;
}

/**
 * The background a logo with transparency gets, so it reads on the dark mail header and in both panel
 * themes: dark behind a light logo, white behind the rest. Null for an opaque picture.
 * `rgba` is the picture itself, without the padding around it.
 */
export function logoBackground(rgba: Uint8ClampedArray): '#111B2E' | '#ffffff' | null {
  let transparent = false, light = 0, weight = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const alpha = rgba[i + 3];
    if (alpha < 250) transparent = true;
    light += alpha * (0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]);
    weight += alpha;
  }
  if (!transparent) return null;
  return weight > 0 && light / weight > 160 ? '#111B2E' : '#ffffff';
}

/** First Latin letter or digit of the name, within the glyphs of the font shipped with the app. */
export function shopInitial(name: string): string | null {
  return name.match(/[A-Za-z0-9À-ÖØ-öø-ſ]/)?.[0].toUpperCase() ?? null;
}
