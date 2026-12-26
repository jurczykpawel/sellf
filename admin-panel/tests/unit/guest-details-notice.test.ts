/**
 * The notice after the buyer's decision is optional: a browser that blocks storage never stops the way on.
 * @see src/components/guest-details/GuestDetailsNotice.tsx
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rememberGuestDetailsNotice } from '@/components/guest-details/GuestDetailsNotice';

describe('guest details notice', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('does not throw when the browser refuses to store it', () => {
    vi.stubGlobal('sessionStorage', { setItem: () => { throw new DOMException('blocked', 'SecurityError'); } });
    expect(() => rememberGuestDetailsNotice('confirmed')).not.toThrow();
  });
});
