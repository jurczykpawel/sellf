/**
 * After a sign-in with waiting guest order details, /auth/callback shows the confirmation screen once and
 * carries the sign-in destination along.
 * @see src/app/[locale]/auth/callback/route.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const verifyOtp = vi.hoisted(() => vi.fn());
const rpc = vi.hoisted(() => vi.fn());

vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({ auth: { verifyOtp }, rpc }) }));
vi.mock('@/lib/services/disposable-email', () => ({ DisposableEmailService: { validateEmail: async () => ({ isValid: true }) } }));
vi.mock('@/lib/auth/first-admin', () => ({ claimFirstAdmin: async () => {} }));

import { GET } from '@/app/[locale]/auth/callback/route';
import { boundCallbackRequest } from '../../helpers/device-link';

const SHOP = 'https://shop.example.com';
const open = async (query: string) => (await GET(boundCallbackRequest(`${SHOP}/auth/callback?${query}&type=magiclink&token_hash=pkce_0123456789abcdef`))).headers.get('location')!;
const waiting = (value: { data: unknown; error?: unknown } | Error) => rpc.mockImplementation(async (name: string) => {
  if (name !== 'take_guest_details_screen') return { data: false };
  if (value instanceof Error) throw value;
  return value;
});
const product = '/auth/product-access?product=course';

describe('auth callback guest order details', () => {
  afterEach(() => vi.unstubAllEnvs());
  beforeEach(() => {
    vi.stubEnv('DEMO_MODE', 'false');
    vi.stubEnv('SITE_URL', SHOP);
    vi.stubEnv('SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('SUPABASE_ANON_KEY', 'anon');
    verifyOtp.mockResolvedValue({ data: { session: { user: { id: 'user-1', email: 'buyer@example.com', app_metadata: {} } } }, error: null });
    rpc.mockReset();
  });

  it.each([
    [`redirect_to=${encodeURIComponent(product)}`, '/auth/guest-details', product],
    [`redirect_to=${encodeURIComponent(`/pl${product}`)}`, '/pl/auth/guest-details', `/pl${product}`],
    ['flow=login&locale=en', '/en/auth/guest-details', '/en/my-products'],
  ])('goes to the screen first: %s', async (query, screen, next) => {
    waiting({ data: true });
    const location = new URL(await open(query));
    expect(location.origin).toBe(SHOP);
    expect(location.pathname).toBe(screen);
    expect(location.searchParams.get('next')).toBe(next);
  });

  it.each([
    ['nothing waits or the screen was shown', { data: false }],
    ['the read is refused', { data: null, error: { message: 'down' } }],
    ['the read throws', new Error('network')],
  ])('goes straight to the destination when %s', async (_case, value) => {
    waiting(value);
    expect(await open(`redirect_to=${encodeURIComponent(product)}`)).toBe(`${SHOP}${product}`);
  });
});
