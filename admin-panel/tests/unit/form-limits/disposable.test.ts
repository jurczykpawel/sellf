/** The disposable domain list ships with the release. @see lib/services/disposable-email.ts */
import { network } from './helpers';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/validate-email/route';
import { DisposableEmailService } from '@/lib/services/disposable-email';

const FILE = 'src/lib/services/disposable-email-domains.json';
const list = (): string[] => JSON.parse(readFileSync(FILE, 'utf8'));

describe('disposable domain list', () => {
  it('is a file of lower-case domains without the large providers', () => {
    expect(existsSync(FILE)).toBe(true);
    for (const domain of ['gmail.com', 'outlook.com', 'hotmail.com', 'icloud.com', 'yahoo.com', 'proton.me', 'wp.pl', 'o2.pl', 'onet.pl', 'interia.pl']) {
      expect(list()).not.toContain(domain);
    }
    expect(list().filter(d => typeof d !== 'string' || d !== d.toLowerCase() || !/^[a-z0-9._-]+\.[a-z0-9-]+$/.test(d))).toEqual([]);
  });

  it('refuses a listed domain without using the network, unless the seller allows it', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    expect((await DisposableEmailService.validateEmail('a@mailinator.com')).isDisposable).toBe(true);
    expect((await DisposableEmailService.validateEmail('a@example.com')).isValid).toBe(true);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    vi.resetModules();
    process.env.DISPOSABLE_EMAIL_WHITELIST = 'mailinator.com';
    const allowed = (await import('@/lib/services/disposable-email')).DisposableEmailService;
    expect((await allowed.validateEmail('a@mailinator.com')).isValid).toBe(true);
    delete process.env.DISPOSABLE_EMAIL_WHITELIST;
  });

  it('reports the number of domains in the file', async () => {
    network();
    const response = await POST(new NextRequest('http://localhost/api/validate-email', { method: 'POST', body: JSON.stringify({ email: `listed-${Date.now()}@example.com` }) }));
    expect((await response.json()).meta.domainsLoaded).toBe(list().length);
  });
});
