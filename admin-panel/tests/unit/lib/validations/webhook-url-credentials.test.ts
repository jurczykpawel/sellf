/**
 * An endpoint address is saved without a user name or password inside it; credentials go in
 * a custom header. Delivery to an address saved earlier is unchanged.
 */
import { describe, expect, it } from 'vitest';
import { validateWebhookUrlAsync, validateWebhookUrlForSave } from '@/lib/validations/webhook';

/** Address with the given user info, built from parts. */
function withUserInfo(userInfo: string): string {
  const url = new URL('https://93.184.215.14/hook');
  const [name, word] = userInfo.split(':');
  url.username = name;
  if (word) url.password = word;
  return url.href;
}

describe('webhook address with credentials', () => {
  it.each([withUserInfo('someone:secret'), withUserInfo('someone')])('refuses %s on save', async (url) => {
    expect(await validateWebhookUrlForSave(url)).toMatchObject({ valid: false, reason: 'credentials_in_url' });
  });
  it('accepts an address without credentials', async () => {
    expect(await validateWebhookUrlForSave('https://93.184.215.14/hook')).toEqual({ valid: true });
  });
  it('keeps delivering to an address saved earlier', async () => {
    expect(await validateWebhookUrlAsync(withUserInfo('someone:secret'))).toEqual({ valid: true });
  });
});
