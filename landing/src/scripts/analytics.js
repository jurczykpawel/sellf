/** Consent-gated optional measurement, loaded only by configured builds. */
(() => {
  const win = window;
  const config = document.querySelector('[data-analytics-config]');
  // Preview and local builds never contact analytics services.
  if (config) {
    const production = location.hostname === 'sellf.app';
    const dialog = document.querySelector('#consent-dialog');
    const analytics = document.querySelector('#consent-analytics');
    const marketing = document.querySelector('#consent-marketing');
    const key = 'sellf-landing-consent-v1';
    let consent = { analytics: false, marketing: false };
    let remembered = false;
    try {
      const saved = JSON.parse(localStorage.getItem(key) || 'null');
      if (
        saved &&
        typeof saved === 'object' &&
        'analytics' in saved &&
        'marketing' in saved &&
        typeof saved.analytics === 'boolean' &&
        typeof saved.marketing === 'boolean' &&
        'updatedAt' in saved &&
        typeof saved.updatedAt === 'number' &&
        Date.now() - saved.updatedAt < 180 * 24 * 60 * 60 * 1000
      ) {
        consent = { analytics: saved.analytics, marketing: saved.marketing };
        remembered = true;
      }
    } catch {
      /* Storage can be disabled by the browser. */
    }
    win.dataLayer = win.dataLayer || [];
    function gtag(...args) {
      if (args.length) win.dataLayer?.push(args);
    }
    gtag('consent', 'default', {
      ad_storage: 'denied',
      analytics_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
    });
    const pending = [];
    let umamiLoaded = false;
    let gtmLoaded = false;
    function apply() {
      if (analytics) analytics.checked = consent.analytics;
      if (marketing) marketing.checked = consent.marketing;
      gtag('consent', 'update', {
        analytics_storage: consent.marketing ? 'granted' : 'denied',
        ad_storage: consent.marketing ? 'granted' : 'denied',
        ad_user_data: consent.marketing ? 'granted' : 'denied',
        ad_personalization: consent.marketing ? 'granted' : 'denied',
      });
      if (
        production &&
        consent.analytics &&
        !umamiLoaded &&
        config?.dataset.umamiId &&
        config.dataset.umamiSrc
      ) {
        const script = document.createElement('script');
        script.src = config.dataset.umamiSrc;
        script.defer = true;
        script.dataset.websiteId = config.dataset.umamiId;
        script.dataset.domains = 'sellf.app';
        script.dataset.excludeSearch = 'true';
        script.dataset.excludeHash = 'true';
        script.addEventListener('load', () => {
          if (!consent.analytics) return;
          for (const item of pending) win.umami?.track(item.event, item.data);
          pending.length = 0;
        });
        script.addEventListener('error', () => {
          pending.length = 0;
        });
        document.head.append(script);
        umamiLoaded = true;
      }
      if (
        production &&
        consent.marketing &&
        !gtmLoaded &&
        /^GTM-[A-Z0-9]+$/.test(config?.dataset.gtmId || '')
      ) {
        win.dataLayer?.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
        const script = document.createElement('script');
        script.src = `https://www.googletagmanager.com/gtm.js?id=${config?.dataset.gtmId}`;
        script.async = true;
        document.head.append(script);
        gtmLoaded = true;
      }
    }
    function track(event, name) {
      if (!production) return;
      const eventId = crypto.randomUUID();
      const data = {
        name,
        event_id: eventId,
        locale: document.documentElement.lang,
      };
      if (consent.analytics) {
        if (win.umami) win.umami.track(event, data);
        else if (pending.length < 100) pending.push({ event, data });
      }
      if (consent.marketing) win.dataLayer?.push({ event, ...data });
    }
    document.addEventListener('click', (event) => {
      const link = event.target.closest('a[data-cta]');
      if (link) track('cta_click', link.dataset.cta || '');
    });
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries)
          if (entry.isIntersecting) {
            track('section_view', entry.target.dataset.section || '');
            observer.unobserve(entry.target);
          }
      },
      { threshold: 0.25 },
    );
    function observe() {
      observer.disconnect();
      document
        .querySelectorAll('[data-section]')
        .forEach((section) => observer.observe(section));
    }
    document
      .querySelector('[data-open-consent]')
      ?.addEventListener('click', () => dialog?.showModal());
    document.querySelectorAll('[data-consent]').forEach((button) =>
      button.addEventListener('click', () => {
        const action = button.dataset.consent;
        const next = {
          analytics:
            action === 'accept' || (action === 'save' && !!analytics?.checked),
          marketing:
            action === 'accept' || (action === 'save' && !!marketing?.checked),
        };
        const revoked =
          (consent.analytics && !next.analytics) ||
          (consent.marketing && !next.marketing);
        consent = next;
        if (!consent.analytics) pending.length = 0;
        try {
          localStorage.setItem(
            key,
            JSON.stringify({ ...consent, updatedAt: Date.now() }),
          );
        } catch {
          /* Keep the choice for this visit. */
        }
        apply();
        dialog?.close();
        observe();
        if (revoked) {
          for (const cookie of document.cookie.split(';')) {
            const name = cookie.split('=')[0].trim();
            if (/^(_ga|_gid|_gat|_fbp|_gcl)/.test(name))
              for (const domain of [
                '',
                '; domain=sellf.app',
                '; domain=.sellf.app',
              ])
                document.cookie = `${name}=; Max-Age=0; path=/${domain}; Secure; SameSite=Lax`;
          }
          location.reload();
        }
      }),
    );
    window.addEventListener('load', () => {
      apply();
      observe();
      if (!remembered) dialog?.showModal();
    });
  }
})();
