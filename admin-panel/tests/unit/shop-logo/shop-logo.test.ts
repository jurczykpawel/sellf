/** The picture and the letter of a shop's logo. @see src/lib/shop-logo/shared.ts */
import { describe, expect, it } from 'vitest';
import { isShopLogoPng, logoBackground, SHOP_LOGO_MAX_BYTES, shopInitial } from '@/lib/shop-logo/shared';
import { png } from '../../helpers/shop-logo';

describe('stored logo file', () => {
  it('accepts a 256 × 256 PNG', () => expect(isShopLogoPng(png(256, 256))).toBe(true));
  it.each([
    ['a PDF named logo.png', Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n')],
    ['another size', png(128, 128)],
    ['a wide picture', png(256, 128)],
    ['more than 1 MB', Buffer.concat([png(256, 256), Buffer.alloc(SHOP_LOGO_MAX_BYTES)])],
    ['a bare signature', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])],
  ])('refuses %s', (_, bytes) => expect(isShopLogoPng(bytes)).toBe(false));
});

describe('background behind a transparent logo', () => {
  const pixels = (...list: number[][]) => new Uint8ClampedArray(list.flat());
  it('keeps an opaque picture as it is', () => expect(logoBackground(pixels([0, 0, 0, 255], [255, 255, 255, 255]))).toBeNull());
  it('puts a black logo on white', () => expect(logoBackground(pixels([0, 0, 0, 255], [0, 0, 0, 0]))).toBe('#ffffff'));
  it('puts a white logo on the dark panel colour', () => expect(logoBackground(pixels([255, 255, 255, 255], [0, 0, 0, 0]))).toBe('#111B2E'));
  it('leaves a colourful logo without a square, it reads on light and dark', () => expect(logoBackground(pixels([255, 217, 201, 255], [255, 217, 201, 255], [226, 86, 59, 255], [0, 0, 0, 0]))).toBeNull());
  it('puts dark lettering next to a colourful sign on white', () => expect(logoBackground(pixels([20, 20, 30, 255], [226, 86, 59, 255], [226, 86, 59, 255], [0, 0, 0, 0]))).toBe('#ffffff'));
  it('weighs pixels by how visible they are', () => expect(logoBackground(pixels([255, 255, 255, 255], [0, 0, 0, 10]))).toBe('#111B2E'));
});

describe('letter shown without a logo', () => {
  it.each([['Kursy Ani', 'K'], ['łąka', 'Ł'], ['  „Ósemka”', 'Ó'], ['4 pory', '4'], ['Ω Kursy', 'K']])('%s → %s', (name, letter) => expect(shopInitial(name)).toBe(letter));
  it.each(['', '   ', '日本', '★ !'])('has none for %j', name => expect(shopInitial(name)).toBeNull());
});
