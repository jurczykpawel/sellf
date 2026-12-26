'use client';

/** Shared consent access for storefront and buyer footers. @see TrackingProvider.tsx */
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { cookieLinkKey, externalSettings } from '@/lib/consent/external/settings';
import { hasExternalPreferences, onExternalConsent, openExternalPreferences } from '@/lib/consent/external';
import { cookieConsentReady } from '@/lib/tracking/consent-ready';
import { isUntrackedPath } from '@/lib/tracking/should-track';
import { useTrackingConfig } from '@/components/providers/tracking-config-provider';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

/** The consent system is detected asynchronously: look again after each decision and every 500 ms for 5 s. */
function useExternalPreferences(active: boolean): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    if (!active) return;
    const check = () => setAvailable(hasExternalPreferences());
    check();
    const off = onExternalConsent(check);
    let ticks = 0;
    const timer = window.setInterval(() => { check(); if (++ticks >= 10) window.clearInterval(timer); }, 500);
    return () => { off(); window.clearInterval(timer); };
  }, [active]);
  return active && available;
}

export default function CookiePreferences({ locale }: { locale: string }) {
  const config = useTrackingConfig();
  const external = Boolean(externalSettings(config));
  const externalAvailable = useExternalPreferences(external);
  if (external ? !externalAvailable : !config?.cookie_consent_enabled) return null;
  const label = (locale === 'pl' ? pl : en).landing.footer[cookieLinkKey(config)];
  return <button type="button" className="print:hidden mt-2 cursor-pointer text-xs text-sf-muted underline underline-offset-2 hover:text-sf-heading focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sf-accent"
    onClick={async () => {
      if (external) { openExternalPreferences(); return; }
      await cookieConsentReady;
      const consent = await import('vanilla-cookieconsent');
      consent.showPreferences();
    }}>
    {label}
  </button>;
}

export function BuyerCookieFooter() {
  const pathname = usePathname();
  const config = useTrackingConfig();
  const externalAvailable = useExternalPreferences(Boolean(externalSettings(config)));
  const locale = pathname.split('/')[1] === 'pl' ? 'pl' : 'en';
  const path = pathname.replace(/^\/(en|pl)(?=\/|$)/, '') || '/';
  const external = Boolean(externalSettings(config));
  if ((external ? !externalAvailable : !config?.cookie_consent_enabled) || isUntrackedPath(pathname) || path.startsWith('/template-preview') || path.startsWith('/offer/') || ['/', '/store', '/about'].includes(path)) return null;
  return <footer className="print:hidden border-t border-sf-border px-6 py-6 text-center"><CookiePreferences locale={locale} /></footer>;
}
