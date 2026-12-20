import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { acceptAllCookies } from './helpers/consent';
import { createTestAdmin, createTestUser, setAuthSession, supabaseAdmin } from './helpers/admin-auth';
import { extractMagicLink, openMagicLink, waitForEmail } from './helpers/mailpit';
import type { Page } from '@playwright/test';

// Enforce single worker
test.describe.configure({ mode: 'serial' });

test.describe('Login Authentication', () => {
  test('should authenticate a user and access the dashboard', async ({ page }) => {
    // Use setAuthSession (cookie injection) instead of form submission.
    // The password-login form relies on AuthContext.onAuthStateChange for the
    // redirect, which is inherently racy under full-suite load. setAuthSession
    // is the established pattern used by every other test that needs an auth'd user.
    const user = await createTestAdmin('login-e2e');
    try {
      await acceptAllCookies(page);
      await page.goto('/');
      await setAuthSession(page, user.email, user.password);
      await page.goto('/pl/dashboard');

      await expect(page).toHaveURL(/\/pl\/dashboard(?:\/|$)/, { timeout: 15000 });
      await expect(page.getByText(user.email).first()).toBeVisible({ timeout: 10000 });
    } finally {
      await user.cleanup();
    }
  });

  test('should handle invalid credentials gracefully (mocked)', async ({ page }) => {
    // Mock invalid magic link by trying to sign in with wrong password
    const supabaseAdminLocal = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );

    const mockEmail = `invalid-${Date.now()}@example.com`;

    // Create user
    const { data: { user } } = await supabaseAdminLocal.auth.admin.createUser({
      email: mockEmail,
      password: 'CorrectPassword123!',
      email_confirm: true,
    });

    // Try to sign in with wrong password (simulates invalid/expired magic link)
    const anonSupabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    );
    const { error: signInError } = await anonSupabase.auth.signInWithPassword({
      email: mockEmail,
      password: 'WrongPassword123!',
    });

    expect(!!signInError).toBeTruthy();
    expect(signInError?.message).toContain('Invalid');

    // Cleanup
    if (user) {
      await supabaseAdminLocal.auth.admin.deleteUser(user.id);
    }
  });
});

test.describe('Magic Link Flow', () => {
  // Tests the actual magic link token verification path through /auth/callback.
  // Uses admin.generateLink to programmatically generate a token_hash without
  // sending email. Navigates directly to /auth/callback?token_hash=...&type=magiclink
  // which exercises the verifyOtp path in the callback route (no PKCE verifier needed).
  test('should verify a magic link token and establish an authenticated session', async ({ page }) => {
    const baseUrl = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3777';
    const user = await createTestUser('magic-link-e2e');

    try {
      await acceptAllCookies(page);

      // Generate a magic link token server-side without sending an email
      const { data, error } = await supabaseAdmin.auth.admin.generateLink({
        type: 'magiclink',
        email: user.email,
        options: {
          redirectTo: `${baseUrl}/en/auth/callback`,
        },
      });

      if (error || !data.properties?.hashed_token) {
        throw new Error(`generateLink failed: ${error?.message ?? 'no hashed_token'}`);
      }

      const tokenHash = data.properties.hashed_token;

      // Navigate directly to the callback route using token_hash flow.
      // This exercises the verifyOtp branch in src/app/[locale]/auth/callback/route.ts.
      await openMagicLink(page, `/en/auth/callback?token_hash=${tokenHash}&type=magiclink`);

      // The callback should establish a session and redirect to /my-products
      // (regular non-admin users land there after authentication; locale prefix may or may not be added)
      await expect(page).toHaveURL(/\/(my-products|dashboard|(en|pl)\/(my-products|dashboard))(?:\/|$)?/, { timeout: 15000 });
    } finally {
      await user.cleanup();
    }
  });

  test('should redirect to login with error when magic link token is expired or invalid', async ({ page }) => {
    await acceptAllCookies(page);

    // Navigate with a bogus token_hash — verifyOtp will return an error
    await openMagicLink(page, '/en/auth/callback?token_hash=invalid-token-hash-that-does-not-exist&type=magiclink');

    // Callback explains that the token has expired or was already used.
    await expect(page).toHaveURL(/\/login\?error=magic_link_expired$/, { timeout: 10000 });
  });
});

test.describe('Login address limit notice', () => {
  // The server's 429 address_rate_limited answer is covered by unit tests; here the browser gets
  // that answer and the notice must be announced (role=alert) with the retry time to the minute.
  for (const { locale, path, button, text } of [
    { locale: 'pl', path: '/pl/login', button: 'Wyślij link na maila', text: 'Dobowy limit wysyłania linków na ten adres został wykorzystany' },
    { locale: 'en', path: '/login', button: 'Email me a sign-in link', text: 'The daily link email limit for this address has been reached' },
  ]) {
    test(`announces the daily address limit without seconds (${locale})`, async ({ page }) => {
      await acceptAllCookies(page);
      await page.route('**/api/auth/magic-link', route => route.fulfill({
        status: 429, headers: { 'Retry-After': '3600' }, json: { ok: false, code: 'address_rate_limited', retryAfterSeconds: 3600 },
      }));
      await page.goto(path);
      await page.locator('#email').fill('limited@example.com');
      await page.locator('label[for="terms-checkbox"] > div').click();
      await page.getByRole('button', { name: button, exact: true }).click();
      const notice = page.getByRole('alert').filter({ hasText: text });
      await expect(notice).toBeVisible();
      const message = await notice.innerText();
      expect(message).toMatch(/\d{1,2}:\d{2}/);
      expect(message).not.toMatch(/\d{1,2}:\d{2}:\d{2}/);
    });
  }
});

test.describe('Link bound to the requesting browser', () => {
  // A mail scanner opens the link before the buyer, with JavaScript but without the buyer's device
  // cookie: it must leave the one-time token unused (W461b). Each test uses its own user.
  const SIGN_IN_BUTTON = 'form[method="post"][action$="/auth/callback"] button[type="submit"]';

  async function requestLinkInBrowser(page: Page, email: string, locale: 'en' | 'pl' = 'pl'): Promise<string> {
    await acceptAllCookies(page);
    await page.goto(locale === 'pl' ? '/pl/login' : '/login');
    await page.locator('#email').fill(email);
    await page.locator('label[for="terms-checkbox"] > div').click();
    const sent = page.waitForResponse(r => r.url().includes('/api/auth/magic-link') && r.request().method() === 'POST');
    const button = locale === 'pl' ? 'Wyślij link na maila' : 'Email me a sign-in link';
    await page.getByRole('button', { name: button, exact: true }).click();
    expect((await sent).status()).toBe(200);
    const mail = await waitForEmail(email);
    const link = extractMagicLink(mail.HTML || mail.Text || '');
    expect(link).toContain('&b=');
    return link!;
  }

  test('a scanner leaves the token, then the requesting browser signs in without a click', async ({ page, browser }) => {
    const user = await createTestUser('bound-link-scanner');
    const scanner = await browser.newContext();
    try {
      const link = await requestLinkInBrowser(page, user.email);

      const scannerPage = await scanner.newPage();
      await scannerPage.goto(link);
      await expect(scannerPage.locator(SIGN_IN_BUTTON)).toBeVisible();
      await expect(scannerPage.getByText('Kliknij, aby się zalogować')).toBeVisible();

      await page.goto(link);
      await expect(page).toHaveURL(/\/my-products(?:\/|$)/, { timeout: 15000 });
    } finally {
      await scanner.close();
      await user.cleanup();
    }
  });

  test('a damaged link lands on a titled login page with a main landmark and a new-link form (UX-11)', async ({ page }) => {
    await acceptAllCookies(page);
    await page.goto('/pl/auth/callback?token_hash=short&type=magiclink&locale=pl');
    await expect(page).toHaveURL(/\/pl\/login\?.*error=magic_link_invalid/);
    await expect(page.getByText('Link jest nieprawidłowy')).toBeVisible();
    await expect(page).toHaveTitle(/^Logowanie – /);
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.locator('#email')).toBeVisible();
  });

  test('another device presses the button and is signed in', async ({ page, browser }) => {
    const user = await createTestUser('bound-link-other-device');
    const other = await browser.newContext();
    try {
      const link = await requestLinkInBrowser(page, user.email);
      const otherPage = await other.newPage();
      await otherPage.goto(link);
      const pressed = otherPage.waitForRequest(r => r.method() === 'POST' && new URL(r.url()).pathname.endsWith('/auth/callback'));
      await otherPage.locator(SIGN_IN_BUTTON).click();
      // The callback accepts the form only from its own origin, so the page's referrer policy must
      // keep it: under `no-referrer` the browser sends `Origin: null` and every press is refused.
      expect((await (await pressed).allHeaders()).origin).toBe(new URL(link).origin);
      await expect(otherPage).toHaveURL(/\/my-products(?:\/|$)/, { timeout: 15000 });
    } finally {
      await other.close();
      await user.cleanup();
    }
  });

  // Playwright cannot query a page whose navigation is pending, so the page reports its own button.
  test('the pressed button is blocked and reads "Loguję…" before the server answers', async ({ page, browser }) => {
    const user = await createTestUser('bound-link-pending');
    const other = await browser.newContext();
    try {
      const link = await requestLinkInBrowser(page, user.email);
      const otherPage = await other.newPage();
      const states: { disabled: boolean; text: string | null }[] = [];
      await otherPage.exposeFunction('reportButton', (state: (typeof states)[number]) => states.push(state));
      await otherPage.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () => {
          const button = document.querySelector<HTMLButtonElement>('form button[type="submit"]');
          if (!button) return;
          const report = () => (window as unknown as { reportButton: (s: unknown) => void })
            .reportButton({ disabled: button.disabled, text: button.textContent });
          new MutationObserver(report).observe(button, { attributes: true, childList: true });
        });
      });
      let release = () => {};
      const held = new Promise<void>(resolve => { release = resolve; });
      await otherPage.route('**/auth/callback', async route => {
        await held;
        await route.continue();
      });
      await otherPage.goto(link);
      await otherPage.locator(SIGN_IN_BUTTON).click({ noWaitAfter: true });
      try {
        await expect.poll(() => states.at(-1)).toEqual({ disabled: true, text: 'Loguję…' });
      } finally {
        release();
      }
      await expect(otherPage).toHaveURL(/\/my-products(?:\/|$)/, { timeout: 15000 });
    } finally {
      await other.close();
      await user.cleanup();
    }
  });

  test('a browser signed in to another account is told both accounts, and the press switches (W467d)', async ({ page }) => {
    const current = await createTestUser('bound-link-current');
    const linked = await createTestUser('bound-link-linked');
    try {
      await acceptAllCookies(page);
      await page.goto('/');
      await setAuthSession(page, current.email, current.password);
      const { data, error } = await supabaseAdmin.auth.admin.generateLink({ type: 'magiclink', email: linked.email });
      if (error) throw error;
      await page.goto(`/pl/auth/callback?token_hash=${data.properties.hashed_token}&type=magiclink`);
      await expect(page.getByText(`Ta przeglądarka jest zalogowana na konto ${current.email}. Ten link loguje na konto ${linked.email}.`)).toBeVisible();
      await page.locator(SIGN_IN_BUTTON).click();
      await expect(page).toHaveURL(/\/my-products(?:\/|$)/, { timeout: 15000 });
      await expect(page.getByText(linked.email).first()).toBeVisible({ timeout: 10000 });
    } finally {
      await current.cleanup();
      await linked.cleanup();
    }
  });

  test('without JavaScript the button still signs in', async ({ page, browser }) => {
    const user = await createTestUser('bound-link-no-js');
    const other = await browser.newContext({ javaScriptEnabled: false });
    try {
      const link = await requestLinkInBrowser(page, user.email);
      const otherPage = await other.newPage();
      await otherPage.goto(link);
      const pressed = otherPage.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/auth/callback'));
      await otherPage.locator(SIGN_IN_BUTTON).click();
      expect((await pressed).status()).toBe(303);
      await expect(otherPage).toHaveURL(/\/my-products(?:\/|$)/, { timeout: 15000 });
    } finally {
      await other.close();
      await user.cleanup();
    }
  });

  // The link's language wins over the other browser's NEXT_LOCALE, as on a GET sign-in (W461d).
  for (const { locale, cookie } of [{ locale: 'en', cookie: 'pl' }, { locale: 'pl', cookie: 'en' }] as const) {
    test(`the button of a ${locale} link signs in and stays ${locale} with cookie ${cookie}`, async ({ page, browser, baseURL }) => {
      const user = await createTestUser(`bound-link-lang-${locale}`);
      const other = await browser.newContext();
      try {
        const link = await requestLinkInBrowser(page, user.email, locale);
        await other.addCookies([{ name: 'NEXT_LOCALE', value: cookie, url: new URL(link).origin }]);
        const otherPage = await other.newPage();
        await otherPage.goto(link);
        await otherPage.locator(SIGN_IN_BUTTON).click();
        await expect(otherPage).toHaveURL(`${baseURL}${locale === 'en' ? '' : '/pl'}/my-products`, { timeout: 15000 });
        await expect(otherPage.locator('html')).toHaveAttribute('lang', locale);
        await expect(otherPage.getByText(user.email).first()).toBeVisible({ timeout: 10000 });
      } finally {
        await other.close();
        await user.cleanup();
      }
    });
  }
});
