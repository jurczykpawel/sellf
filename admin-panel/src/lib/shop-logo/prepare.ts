import { logoBackground, SHOP_LOGO_MAX_BYTES, SHOP_LOGO_SIZE } from './shared';

export type PreparedLogo = { ok: true; png: string } | { ok: false; reason: 'type' | 'size' | 'broken' };

/** Draws the chosen file on the square the shop stores, keeping its proportions. Browser only. */
export async function prepareShopLogo(file: File): Promise<PreparedLogo> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return { ok: false, reason: 'type' };
  if (file.size > SHOP_LOGO_MAX_BYTES) return { ok: false, reason: 'size' };
  try {
    const image = await createImageBitmap(file);
    const scale = SHOP_LOGO_SIZE / Math.max(image.width, image.height);
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const x = Math.floor((SHOP_LOGO_SIZE - width) / 2);
    const y = Math.floor((SHOP_LOGO_SIZE - height) / 2);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SHOP_LOGO_SIZE;
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, x, y, width, height);
    image.close();
    const background = logoBackground(context.getImageData(x, y, width, height).data);
    if (background) {
      context.globalCompositeOperation = 'destination-over';
      context.fillStyle = background;
      context.fillRect(0, 0, SHOP_LOGO_SIZE, SHOP_LOGO_SIZE);
    }
    return { ok: true, png: canvas.toDataURL('image/png').split(',')[1] };
  } catch {
    return { ok: false, reason: 'broken' };
  }
}
