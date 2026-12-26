/** Address checking limit. @see lib/actions/validate-email.ts */
import { network, address, solved } from './helpers';
import { describe, expect, it, vi } from 'vitest';
import { validateEmailAction } from '@/lib/actions/validate-email';
import { DisposableEmailService } from '@/lib/services/disposable-email';
import { requestMagicLink } from '@/lib/auth/magic-link/request';

describe('address checking', () => {
  it('takes 30 calls a minute per network and keeps sign-in links working after them', async () => {
    network();
    const check = vi.spyOn(DisposableEmailService, 'validateEmail');
    for (let i = 0; i < 30; i++) expect((await validateEmailAction(address('check'))).isValid).toBe(true);
    const refused = await validateEmailAction(address('check'));
    expect(refused).toMatchObject({ isValid: false });
    expect(refused.error).toMatch(/too many/i);
    expect(check).toHaveBeenCalledTimes(30);
    check.mockRestore();
    const email = address('after-checks');
    expect(await requestMagicLink({ email, captchaToken: await solved(), flow: 'login' })).toEqual({ ok: true });
  });
});
