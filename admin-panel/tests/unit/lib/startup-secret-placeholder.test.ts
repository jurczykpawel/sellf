/** A secret copied from a template as its comment must stop the start. @see src/lib/security/startup-assertions.ts */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertSecretsAreNotTemplateText } from '@/lib/security/startup-assertions';

describe('secrets left as template text', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(['CHECKOUT_BINDING_SECRET', 'LOGINWALL_SECRET', 'APP_ENCRYPTION_KEY', 'CRON_SECRET'])('rejects %s starting with #', (name) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv(name, '# openssl rand -hex 32');
    expect(() => assertSecretsAreNotTemplateText()).toThrow(name);
  });

  it('accepts a generated secret', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('LOGINWALL_SECRET', 'a1b2c3');
    expect(() => assertSecretsAreNotTemplateText()).not.toThrow();
  });
});
