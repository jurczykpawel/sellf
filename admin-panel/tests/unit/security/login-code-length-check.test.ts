import { describe, it, expect, vi, afterEach } from 'vitest';

/**
 * Security audit check `login-code-length`: Auth tells the code length only in the answer of
 * `auth.admin.generateLink`, asked for the administrator who runs the audit.
 *
 * @see lib/actions/security-audit.ts
 */
const ADMIN = 'admin@shop.test';
const generateLink = vi.fn();

vi.mock('@/lib/actions/admin-auth', () => ({
  withAdminClient: async (run: (ctx: unknown) => Promise<unknown>) => run({ user: { email: ADMIN } }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ auth: { admin: { generateLink } } }),
}));

const { runSecurityAudit } = await import('@/lib/actions/security-audit');

const code = (digits: number) => '7'.repeat(digits);
const answer = (digits: number) => ({ data: { properties: { email_otp: code(digits), hashed_token: 'hashed-secret' } }, error: null });

async function audit(locale = 'en') {
  vi.stubEnv('SUPABASE_URL', 'http://auth.test');
  vi.stubEnv('SUPABASE_ANON_KEY', 'anon-key');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
  const result = await runSecurityAudit(locale);
  return { result, check: result.checks.find(check => check.id === 'login-code-length')! };
}

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); generateLink.mockReset(); vi.restoreAllMocks(); });

describe('security audit: length of the sign-in code', () => {
  it('asks Auth only about the administrator who runs the audit', async () => {
    generateLink.mockResolvedValue(answer(10));
    await audit();
    expect(generateLink.mock.calls).toEqual([[{ type: 'magiclink', email: ADMIN }]]);
  });

  it.each([[10, 'pass'], [9, 'warn'], [8, 'warn'], [7, 'fail'], [6, 'fail']] as const)('%i digits: %s', async (digits, status) => {
    generateLink.mockResolvedValue(answer(digits));
    const { check } = await audit();
    expect(check.status).toBe(status);
    expect(Boolean(check.steps)).toBe(status !== 'pass');
  });

  it.each(['en', 'pl'])('gives steps for both kinds of Supabase (%s)', async (locale) => {
    generateLink.mockResolvedValue(answer(6));
    const steps = (await audit(locale)).check.steps!.join(' ');
    expect(steps).toContain('Email OTP length');
    expect(steps).toContain('GOTRUE_MAILER_OTP_LENGTH=10');
  });

  it.each([
    ['an error', () => generateLink.mockResolvedValue({ data: { properties: null }, error: { message: 'unavailable' } })],
    ['no code in the answer', () => generateLink.mockResolvedValue({ data: { properties: {} }, error: null })],
    ['a network error', () => generateLink.mockRejectedValue(new Error('fetch failed'))],
  ])('says it could not check after %s', async (_name, arrange) => {
    arrange();
    const { check } = await audit();
    expect(check.status).toBe('warn');
    expect(check.message).toContain('Could not check');
    expect(check.steps).toBeUndefined();
  });

  it('keeps the code and the token out of the result and the logs', async () => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map(level => vi.spyOn(console, level));
    generateLink.mockResolvedValue(answer(6));
    const { result } = await audit();
    const seen = JSON.stringify([result, logs.map(spy => spy.mock.calls)]);
    expect(seen).not.toContain(code(6));
    expect(seen).not.toContain('hashed-secret');
  });
});
