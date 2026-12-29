/**
 * The logo auth mails and the panel show. The address is the one templates already pasted into Supabase
 * use. Without an uploaded logo it draws the first letter of the shop name, else a bag.
 */
import { createHash } from 'node:crypto';
import { ImageResponse } from 'next/og';
import { drawOnce } from '@/lib/og-image-once';
import { createAdminClient } from '@/lib/supabase/admin';
import { SHOP_LOGO_SIZE, shopInitial } from '@/lib/shop-logo/shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const size = { width: SHOP_LOGO_SIZE, height: SHOP_LOGO_SIZE };

// The font shipped with the app has one weight; the stroke makes the letter bold.
function draw(letter: string | null) {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0078BB', borderRadius: 32, color: '#fff', fontSize: 136, WebkitTextStroke: '9px #fff' }}>
        {letter ?? (
          <svg width="176" height="176" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
          </svg>
        )}
      </div>
    ),
    size,
  );
}

async function currentLogo(): Promise<{ body: ArrayBuffer | Uint8Array<ArrayBuffer>; tag: string }> {
  const client = createAdminClient();
  const logo = await client.from('shop_logo').select('png_base64, hash').maybeSingle();
  if (logo.error) throw new Error(logo.error.message);
  if (logo.data) return { body: new Uint8Array(Buffer.from(logo.data.png_base64, 'base64')), tag: logo.data.hash };
  const shop = await client.from('shop_config').select('shop_name').maybeSingle();
  if (shop.error) throw new Error(shop.error.message);
  const letter = shopInitial(shop.data?.shop_name ?? '');
  const drawn = await drawOnce(`shop-letter:${letter}`, () => draw(letter));
  const body = await drawn.arrayBuffer();
  return { body, tag: createHash('sha256').update(new Uint8Array(body)).digest('hex') };
}

export async function GET(request: Request) {
  try {
    const { body, tag } = await currentLogo();
    const headers = {
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=300',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Content-Type-Options': 'nosniff',
      ETag: `"${tag}"`,
    };
    if (request.headers.get('if-none-match')?.includes(tag)) return new Response(null, { status: 304, headers });
    return new Response(body, { headers });
  } catch (error) {
    console.error('[shop-logo] unavailable:', error instanceof Error ? error.message : 'unknown');
    // A mail program must not remember a failed picture.
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
