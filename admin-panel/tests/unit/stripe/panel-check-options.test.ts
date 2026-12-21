/** A Settings check of the Stripe key gives up after one attempt instead of three (W481). */
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import Stripe from 'stripe';
import { afterEach, describe, expect, it } from 'vitest';
import { STRIPE_API_VERSION } from '@/lib/constants';
import { STRIPE_PANEL_CHECK_OPTIONS } from '@/lib/stripe/panel-check-options';

let server: Server | undefined;
const sockets = new Set<Socket>();
afterEach(() => new Promise<void>(done => {
  sockets.forEach(socket => socket.destroy());
  sockets.clear();
  if (server) server.close(() => done()); else done();
}));

/** Asks a network that never answers: every attempt ends by the client's own timeout. */
async function attemptsUntilFailure(options: Record<string, unknown>): Promise<{ attempts: number; ms: number }> {
  let attempts = 0;
  server = createServer(socket => { attempts += 1; sockets.add(socket); });
  await new Promise<void>(ready => server!.listen(0, '127.0.0.1', ready));
  const stripe = new Stripe('sk_test_51Abcdefghijklmnopqrstuvwxyz1234', {
    apiVersion: STRIPE_API_VERSION, host: '127.0.0.1', port: (server.address() as AddressInfo).port, protocol: 'http', ...options,
  } as ConstructorParameters<typeof Stripe>[1]);
  const started = Date.now();
  await expect(stripe.webhookEndpoints.list({ limit: 1 })).rejects.toBeInstanceOf(Stripe.errors.StripeConnectionError);
  return { attempts, ms: Date.now() - started };
}

describe('Stripe client options of a Settings check', () => {
  it('declares 15 s and no retries', () => expect(STRIPE_PANEL_CHECK_OPTIONS).toEqual({ timeout: 15_000, maxNetworkRetries: 0 }));
  it('tries a silent network once, so the wait is the timeout, not three times it', async () => {
    // The 15 s limit is shortened to keep the test fast; the retry setting is the one the panel uses.
    const { attempts, ms } = await attemptsUntilFailure({ ...STRIPE_PANEL_CHECK_OPTIONS, timeout: 300 });
    expect(attempts).toBe(1);
    expect(ms).toBeLessThan(1500);
  });
  it('would have tried three times with the SDK default (what the check no longer does)', async () => {
    const { attempts } = await attemptsUntilFailure({ timeout: 300 });
    expect(attempts).toBe(3);
  });
});
