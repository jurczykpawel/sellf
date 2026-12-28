/**
 * Coalesce cart changes while retaining every returned session for replacement.
 * @see src/app/[locale]/checkout/[slug]/components/PaidProductForm.tsx
 */
type CloseReason = 'leave' | 'cart';

export interface CheckoutSessionIdentity {
  clientSecret?: string;
  bindingToken?: string | null;
  checkoutSessionId?: string;
}

export interface CheckoutSessionTask<T extends CheckoutSessionIdentity> {
  key: string;
  run: (previous: CheckoutSessionIdentity | null) => Promise<T>;
  apply: (result: T) => void;
  fail: (error: unknown) => void;
}

export function createCheckoutSessionQueue<T extends CheckoutSessionIdentity>(
  expire: (identity: CheckoutSessionIdentity, cartChanged: boolean) => Promise<void | 'pending'>,
  onPendingChange: (pending: boolean) => void = () => {},
): { update: (task: CheckoutSessionTask<T> | null, reason?: CloseReason, remembered?: CheckoutSessionIdentity) => Promise<void>; pause: () => void; reset: () => void } {
  let desired: CheckoutSessionTask<T> | null = null;
  let identity: CheckoutSessionIdentity | null = null;
  let closedSecret: string | undefined;
  let signature: string | null = null;
  let running = false;
  let draining: Promise<void> = Promise.resolve();
  let closeReason: CloseReason | undefined;
  let paused = false;
  let applyOnReturn = false;
  let result: T | null = null;

  async function drain(): Promise<void> {
    if (running) return;
    running = true;
    try {
      while (true) {
        if (paused) return;
        const task = desired;
        if (!task) {
          if (identity) {
            onPendingChange(true);
            if (await expire(identity, closeReason === 'cart' && result !== null) === 'pending') return;
            closedSecret = identity.clientSecret;
            identity = null;
            signature = null;
            result = null;
            // The buyer may have returned to paid checkout during expiration.
            if (desired) continue;
          }
          result = null;
          signature = null;
          applyOnReturn = false;
          return;
        }
        if (signature === task.key) {
          if (applyOnReturn && result) { applyOnReturn = false; task.apply(result); }
          return;
        }
        try {
          onPendingChange(true);
          const received = await task.run(identity);
          result = received;
          identity = received.clientSecret ? { clientSecret: received.clientSecret, bindingToken: received.bindingToken, checkoutSessionId: received.checkoutSessionId } : null;
          signature = task.key;
          const latest = desired as CheckoutSessionTask<T> | null;
          if (latest?.key === task.key) { applyOnReturn = false; latest.apply(received); }
        } catch (error) {
          // The previous session may already have expired before creation failed.
          signature = null;
          const latest = desired as CheckoutSessionTask<T> | null;
          if (latest?.key === task.key) {
            desired = null;
            latest.fail(error);
            return;
          }
        }
      }
    } catch (error) {
      signature = null;
      result = null;
      if (closeReason === 'leave' || (error instanceof Error && error.name === 'AbortError')) return;
      console.error('[checkoutSessionQueue] Expiration failed:', error instanceof Error ? error.message : 'Unknown error');
    } finally {
      running = false;
      if (!paused) onPendingChange(false);
    }
  }

  return {
    update(task, reason, remembered) {
      if (!task && !identity && remembered?.clientSecret && remembered.clientSecret !== closedSecret) identity = remembered;
      paused = false;
      closeReason = reason;
      desired = task;
      if (!running) draining = drain();
      return draining;
    },
    reset() {
      identity = null;
      result = null;
      signature = null;
      applyOnReturn = false;
      onPendingChange(false);
    },
    pause() {
      paused = true;
      applyOnReturn = true;
      desired = null;
    },
  };
}
