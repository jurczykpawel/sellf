/** The shop row and the uploaded logo are shared by every suite: take a copy, give it back. */
import { deflateSync } from 'node:zlib';
import { createClient } from '@supabase/supabase-js';

export const logoDb = createClient(process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? '', process.env.SUPABASE_SERVICE_ROLE_KEY ?? '');

/** A real PNG of one colour; RGBA, so alpha < 255 makes it transparent. */
export function png(width: number, height: number, [r, g, b, a] = [200, 30, 30, 255]): Buffer {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const byte of buf) { c ^= byte; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header.set([8, 6, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(width).fill([r, g, b, a]).flat())]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

export async function keepShopBranding(): Promise<() => Promise<void>> {
  const shop = await logoDb.from('shop_config').select('id, shop_name, logo_url, supabase_buyer_emails').single();
  if (shop.error) throw shop.error;
  const logo = await logoDb.from('shop_logo').select('*').maybeSingle();
  return async () => {
    const { id, ...values } = shop.data;
    const restored = await logoDb.from('shop_config').update(values).eq('id', id);
    if (restored.error) throw restored.error;
    await logoDb.from('shop_logo').delete().not('hash', 'is', null);
    if (logo.data) await logoDb.from('shop_logo').insert(logo.data);
  };
}
