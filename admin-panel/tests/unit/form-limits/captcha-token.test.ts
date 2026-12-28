/** The captcha token of a request body is a string. @see lib/captcha/verify.ts */
import { solved, db } from './helpers';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyCaptchaToken } from '@/lib/captcha/verify';

describe('captcha token', () => {
  it('accepts the widget string once', async () => {
    const token = await solved();
    expect((await verifyCaptchaToken(token, 'altcha')).success).toBe(true);
    expect((await verifyCaptchaToken(token, 'altcha')).success).toBe(false);
  });

  it('refuses a token that is not a string and records nothing', async () => {
    const fields = JSON.parse(Buffer.from(await solved(), 'base64').toString());
    const signature = `fresh-${Math.random()}`;
    const token = { ...fields, type: 'Buffer', data: [...Buffer.from(JSON.stringify({ signature }))] };
    expect((await verifyCaptchaToken(token as never, 'altcha')).success).toBe(false);
    const rows = await db.from('captcha_nonces').select('*').eq('nonce_hash', createHash('sha256').update(signature).digest('hex'));
    expect(rows.data).toEqual([]);
  });
});
