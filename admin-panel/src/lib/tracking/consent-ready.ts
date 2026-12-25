/** Readiness shared by consent initialization and footer controls. @see components/TrackingProvider.tsx */
let resolveReady: () => void;

export const cookieConsentReady = new Promise<void>((resolve) => {
  resolveReady = resolve;
});

export function markCookieConsentReady(): void {
  resolveReady();
}

/** GTM and the Pixel exist and, with a banner, the saved consent is applied: shop events may follow. */
let started = false;
let resolveStarted: () => void;
export const trackingStarted = new Promise<void>((resolve) => {
  resolveStarted = resolve;
});
export const isTrackingStarted = (): boolean => started;
export function markTrackingStarted(): void {
  started = true;
  resolveStarted();
}
