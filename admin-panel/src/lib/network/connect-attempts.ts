import { getDefaultAutoSelectFamilyAttemptTimeout, setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';

/**
 * How long one address of an IPv4 + IPv6 host may take to connect before the next one is tried.
 * Node's 250 ms also runs out when the process itself is busy for that long, and on a server without
 * IPv6 every address is then used up: webhooks, Stripe and other calls failed with ETIMEDOUT although
 * the host was answering. One second still leaves four addresses inside the 5 s webhook limit.
 */
export const CONNECT_ATTEMPT_MS = 1000;

/** Applies to every outgoing connection of this process (fetch, undici agents, https). */
export function allowSlowConnects(): void {
  if (getDefaultAutoSelectFamilyAttemptTimeout() < CONNECT_ATTEMPT_MS) setDefaultAutoSelectFamilyAttemptTimeout(CONNECT_ATTEMPT_MS);
}
