/** The maintenance pause reads an address the way it is written after decoding. */
import { describe, expect, it } from 'vitest';
import { classifyMaintenancePath } from '@/lib/maintenance/surfaces';

describe('maintenance pause', () => {
  it.each([
    ['/api/create-payment-%69ntent', 'api'], ['/api/%63reate-payment-intent', 'api'], ['/%61pi/create-payment-intent', 'api'],
    ['/api/embed%2Fcheckout-session', 'api'], ['/pl/%63heckout/course', 'page'],
  ] as const)('%s is paused', (pathname, surface) => {
    expect(classifyMaintenancePath(pathname)).toBe(surface);
  });

  it('pauses an address that cannot be decoded', () => {
    expect(classifyMaintenancePath('/api/create-payment-intent%FF')).toBe('api');
    expect(classifyMaintenancePath('/p/%E0%A4%A')).toBe('page');
  });

  it.each([
    '/api/orders/0b7f1d0e%40example/participants', '/api/webhooks/stripe', '/pl/p/course/payment-status', '/my-products/za%C5%BC%C3%B3%C5%82%C4%87',
  ])('%s keeps working', (pathname) => {
    expect(classifyMaintenancePath(pathname)).toBeNull();
  });
});
