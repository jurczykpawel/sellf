/**
 * API Integration Test: magic-link gateway
 *
 * Exercises the full path: solve an ALTCHA challenge, request a magic link
 * through /api/auth/magic-link, confirm delivery in Mailpit, and follow the
 * link through /auth/callback.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { createChallenge, solveChallenge } from 'altcha-lib/v1';
import { API_URL, supabaseAdmin } from './setup';
import { MAILPIT_URL, continueUrl, followMagicLink, waitForEmail } from '../helpers/mailpit';
import { deleteAuthUsers } from '../helpers/db-cleanup';

// A successful /api/auth/magic-link request materializes the auth user immediately
// (signInWithOtp), whether or not the link is ever clicked — track every email that
// got a 200 so the user it created can be cleaned up.
const createdEmails: string[] = [];

afterAll(async () => {
  if (createdEmails.length === 0) return;
  const ids: string[] = [];
  for (const email of createdEmails) {
    const { data } = await supabaseAdmin().rpc('find_user_id_by_email', { p_email: email });
    if (data) ids.push(data as string);
  }
  await deleteAuthUsers(supabaseAdmin(), ids);
});

async function getAltchaPayload(): Promise<string> {
  const response = await fetch(`${API_URL}/api/captcha/challenge`);
  const challenge = await response.json();

  const { promise } = solveChallenge(challenge.challenge, challenge.salt, challenge.algorithm);
  const solution = await promise;
  if (!solution) throw new Error('Failed to solve ALTCHA challenge');

  return btoa(
    JSON.stringify({
      algorithm: challenge.algorithm,
      challenge: challenge.challenge,
      number: solution.number,
      salt: challenge.salt,
      signature: challenge.signature,
    }),
  );
}

function extractHref(html: string): string | null {
  const match = html.match(/href="([^"]+)"/);
  return match ? match[1].replace(/&amp;/g, '&') : null;
}

describe('Magic-link gateway', () => {
  it('delivers the first post-checkout link even when receipt context is unavailable', async () => {
    const email = `gw-post-${crypto.randomUUID()}@example.com`;
    const response = await fetch(`${API_URL}/api/auth/magic-link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, captchaToken: await getAltchaPayload(), flow: 'post_checkout', productSlug: 'premium-course' }),
    });
    createdEmails.push(email);
    expect(response.status).toBe(200);
    const message = await waitForEmail(email);
    const href = extractHref(message.HTML || '');
    expect(href).toContain('token_hash=');
    // This test holds no device cookie: the link shows the sign-in button and leaves the token
    // unused, so pressing the button afterwards still signs in.
    const page = await fetch(href!, { redirect: 'manual' });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<form method="post"');
    expect(page.headers.get('set-cookie') ?? '').not.toContain('-auth-token');
    const callback = await followMagicLink(href!);
    expect(callback.status).toBe(200);
    const destination = new URL(continueUrl(await callback.text())!);
    expect(destination.pathname).toBe('/auth/product-access');
    expect(destination.searchParams.get('product')).toBe('premium-course');
    expect(callback.headers.get('set-cookie')).toContain('-auth-token');
    const user = await supabaseAdmin().rpc('find_user_id_by_email', { p_email: email });
    expect(user.data).toBeTruthy();
    const access = await supabaseAdmin().from('user_product_access').select('id').eq('user_id', user.data as string);
    expect(access.error).toBeNull();
    expect(access.data).toHaveLength(0);
  });

  it.each([['pl', undefined], ['pl', 'en'], ['en', undefined], ['en', 'pl']] as const)('sends a %s login link that retains its language with cookie %s', async (locale, cookie) => {
    const email = `gw-${crypto.randomUUID()}@example.com`;
    const captchaToken = await getAltchaPayload();

    const response = await fetch(`${API_URL}/api/auth/magic-link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, captchaToken, flow: 'login', locale }),
    });
    expect(response.status).toBe(200);
    createdEmails.push(email);

    const message = await waitForEmail(email);
    const href = extractHref(message.HTML || '');
    expect(href).toBeTruthy();
    expect(href).toContain('/auth/callback?flow=login');
    expect(href).toContain('token_hash=');
    expect(href).not.toContain('/auth/v1/verify');
    expect(href).not.toContain('redirect_to=');

    expect(new URL(href!).origin).toBe(new URL(API_URL).origin);
    // Another device than the one that asked for the link: the sign-in page's button signs in (POST).
    const callbackResponse = await followMagicLink(href!, { cookie: cookie ? `NEXT_LOCALE=${cookie}` : undefined });
    const destination = new URL(continueUrl(await callbackResponse.text())!);
    expect(destination.origin).toBe(new URL(API_URL).origin);
    expect(callbackResponse.status).toBe(200);
    expect(destination.pathname).toBe(`/${locale}/my-products`);
    expect(callbackResponse.headers.get('set-cookie')).toBeTruthy();
  });

  it('rejects an unsolved captcha token and never sends an email', async () => {
    const email = `gw-bad-${Date.now()}@example.com`;

    const response = await fetch(`${API_URL}/api/auth/magic-link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, captchaToken: 'garbage', flow: 'login' }),
    });
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe('captcha_failed');

    const search = await fetch(
      `${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
    );
    const data = await search.json();
    expect(data.messages || []).toHaveLength(0);
  });

  it('sends a free-product magic link whose redirect targets the product access page', async () => {
    const email = `gw-free-${Date.now()}@example.com`;
    const captchaToken = await getAltchaPayload();

    const response = await fetch(`${API_URL}/api/auth/magic-link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, captchaToken, flow: 'free_product', productSlug: 'free-tutorial' }),
    });
    expect(response.status).toBe(200);
    createdEmails.push(email);

    const message = await waitForEmail(email);
    const href = extractHref(message.HTML || '');
    expect(href).toBeTruthy();
    const redirectTo = decodeURIComponent(href!.split('redirect_to=')[1].split('&token_hash=')[0]);
    const destination = new URL(redirectTo, API_URL);
    expect(destination.pathname).toBe('/auth/product-access');
    expect(destination.searchParams.get('product')).toBe('free-tutorial');
    const contextId = destination.searchParams.get('free_grant');
    expect(contextId).toMatch(/^[0-9a-f-]{36}$/);
    const context = await supabaseAdmin().from('free_grant_contexts').select('email,product_id,custom_field_values').eq('id', contextId!).single();
    const product = await supabaseAdmin().from('products').select('id').eq('slug', 'free-tutorial').single();
    expect(context.error).toBeNull();
    expect(context.data).toEqual({ email, product_id: product.data!.id, custom_field_values: {} });
  });

  it('rejects a replayed solved captcha payload on a second request (no mocks: real challenge, real solve)', async () => {
    const firstEmail = `gw-replay-a-${Date.now()}@example.com`;
    const secondEmail = `gw-replay-b-${Date.now()}@example.com`;
    const captchaToken = await getAltchaPayload();

    const first = await fetch(`${API_URL}/api/auth/magic-link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: firstEmail, captchaToken, flow: 'login' }),
    });
    expect(first.status).toBe(200);
    createdEmails.push(firstEmail);
    await waitForEmail(firstEmail);

    const second = await fetch(`${API_URL}/api/auth/magic-link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: secondEmail, captchaToken, flow: 'login' }),
    });
    expect(second.status).toBe(400);
    expect((await second.json()).code).toBe('captcha_failed');

    const search = await fetch(
      `${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:${secondEmail}`)}`,
    );
    const data = await search.json();
    expect(data.messages || []).toHaveLength(0);
  });
});
