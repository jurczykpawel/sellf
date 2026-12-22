import { describe, it, expect, vi, afterEach } from 'vitest';

/**
 * Security audit check `auth-captcha`. Response bodies are recorded from GoTrue v2.192.0.
 *
 * @see lib/actions/security-audit.ts
 */
vi.mock('@/lib/actions/admin-auth', () => ({
  withAdminClient: async (run: (ctx: unknown) => Promise<unknown>) => run({ user: {} }),
}));

const { runSecurityAudit } = await import('@/lib/actions/security-audit');

const CAPTCHA_ON = [400, { code: 400, error_code: 'captcha_failed', msg: 'captcha protection: request disallowed (no captcha_token found)' }] as const;
const CAPTCHA_OFF = [422, { code: 422, error_code: 'otp_disabled', msg: 'Signups not allowed for otp' }] as const;

const calls: { url: string; init?: RequestInit }[] = [];

async function audit(answer: readonly [number, unknown] | Error, locale = 'en') {
  vi.stubEnv('SUPABASE_URL', 'http://auth.test');
  vi.stubEnv('SUPABASE_ANON_KEY', 'anon-key');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (!url.endsWith('/auth/v1/otp')) return new Response('{}', { status: 404 });
    calls.push({ url, init });
    if (answer instanceof Error) throw answer;
    return new Response(typeof answer[1] === 'string' ? answer[1] : JSON.stringify(answer[1]), { status: answer[0] });
  }));
  const result = await runSecurityAudit(locale);
  return result.checks.find(check => check.id === 'auth-captcha')!;
}

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('security audit: captcha in Supabase Auth', () => {
  it('sends one request that can send no mail: public key, no new account, no captcha token', async () => {
    await audit(CAPTCHA_OFF);
    expect(calls).toHaveLength(1);
    expect(new Headers(calls[0].init?.headers).get('apikey')).toBe('anon-key');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ email: 'captcha-probe@invalid.example', create_user: false });
  });

  it('passes when Auth asks for a captcha', async () => {
    const check = await audit(CAPTCHA_ON);
    expect(check.status).toBe('pass');
    expect(check.steps).toBeUndefined();
  });

  it.each(['en', 'pl'])('warns with steps for both kinds of Supabase when Auth accepts the request (%s)', async (locale) => {
    const check = await audit(CAPTCHA_OFF, locale);
    expect(check.status).toBe('warn');
    const steps = check.steps!.join(' ');
    for (const text of ['Turnstile', 'hCaptcha', 'ALTCHA', 'GOTRUE_SECURITY_CAPTCHA_ENABLED', 'GOTRUE_SECURITY_CAPTCHA_SECRET']) {
      expect(steps).toContain(text);
    }
  });

  it.each([
    ['rate limit', [429, { code: 429, error_code: 'over_request_rate_limit', msg: 'Request rate limit reached' }]],
    ['server error', [502, '<html>Bad gateway</html>']],
    ['refused key', [401, { message: 'Invalid API key' }]],
    ['unknown body', [404, { message: 'no Route matched' }]],
    ['network error', new Error('fetch failed')],
  ] as const)('says it could not check: %s', async (_name, answer) => {
    const check = await audit(answer);
    expect(check.status).toBe('warn');
    expect(check.message).toContain('Could not check');
    expect(check.steps).toBeUndefined();
  });
});
