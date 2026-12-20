/**
 * "Check live" of the panel: opens a public shop page in a hidden same-origin frame of the admin's browser
 * and reads the consent with the same adapters. The frame carries CONSENT_CHECK_ATTRIBUTE, so Sellf loads
 * no GTM or Pixel there.
 *
 * @see docs/agents/features/consent-providers.md
 */
import type { ExternalConsent } from '@/lib/consent/categories';
import type { AdapterId } from './adapter-ids';
import { activeExternalAdapter, settleExternalConsent, startExternalConsent } from './index';
import { CONSENT_CHECK_PARAM } from './page';
import type { ExternalConsentSettings } from './settings';

export const CONSENT_CHECK_ATTRIBUTE = 'data-consent-check';
export interface LiveCheckResult { adapter: AdapterId | null; consent: ExternalConsent; blocked: string[] }

type Violation = { body?: { blockedURL?: string } };
type ObserverWindow = Window & { ReportingObserver?: new (cb: (reports: Violation[]) => void, options: object) => { observe(): void; disconnect(): void } };

export async function checkConsentInShop(settings: ExternalConsentSettings, url: string, timeoutMs = 5000): Promise<LiveCheckResult> {
  const frame = document.createElement('iframe');
  frame.setAttribute(CONSENT_CHECK_ATTRIBUTE, '');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1200px;height:800px';
  const blocked = new Set<string>();
  const add = (address?: string) => {
    try { const u = new URL(address ?? ''); if (u.protocol === 'https:') blocked.add(u.origin); } catch { /* "inline", "eval" */ }
  };
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The shop page did not load')), 30000);
      frame.onload = () => { clearTimeout(timer); resolve(); };
      frame.src = `${url}${url.includes('?') ? '&' : '?'}${CONSENT_CHECK_PARAM}=1`;
      document.body.appendChild(frame);
    });
    const page = frame.contentWindow as ObserverWindow;
    // Buffered reports include what was blocked before this script could listen.
    const observer = page.ReportingObserver
      ? new page.ReportingObserver(reports => reports.forEach(r => add(r.body?.blockedURL)), { types: ['csp-violation'], buffered: true })
      : null;
    observer?.observe();
    page.document.addEventListener('securitypolicyviolation', e => add(e.blockedURI));
    const stop = startExternalConsent(settings, page);
    const consent = await settleExternalConsent(timeoutMs);
    const adapter = activeExternalAdapter();
    stop();
    observer?.disconnect();
    return { adapter, consent, blocked: [...blocked] };
  } finally {
    frame.remove();
  }
}
