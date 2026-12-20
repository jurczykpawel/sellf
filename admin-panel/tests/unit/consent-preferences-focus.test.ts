// @vitest-environment happy-dom
/**
 * W467v-2: the banner no longer owns Tab, but the "Manage preferences" window is a modal dialog
 * (aria-modal) and must keep focus inside while it is open. Runs the real vanilla-cookieconsent
 * with the same root and release call as TrackingProvider.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as CookieConsent from 'vanilla-cookieconsent';
import { releaseConsentTabTrap } from '@/lib/tracking/consent-focus';

const FOCUSABLE = 'button:not([tabindex="-1"]),input:not([tabindex="-1"]),[href]:not([tabindex="-1"])';
const tab = (target: Element, shiftKey = false) => {
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
};

describe('consent preferences window keeps keyboard focus (W467v-2)', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<a id="page" href="/x">page</a>';
    const root = document.createElement('div');
    root.id = 'sf-cc-root';
    document.body.appendChild(root);
    releaseConsentTabTrap(root);
    await CookieConsent.run({
      root,
      lazyHtmlGeneration: false,
      hideFromBots: false,
      guiOptions: { consentModal: { layout: 'box', position: 'bottom right' }, preferencesModal: { layout: 'box' } },
      categories: { necessary: { enabled: true, readOnly: true }, analytics: {} },
      language: {
        default: 'en',
        translations: {
          en: {
            consentModal: { title: 'Cookies', description: 'd', acceptAllBtn: 'All', acceptNecessaryBtn: 'Necessary', showPreferencesBtn: 'Manage' },
            preferencesModal: {
              title: 'Preferences', acceptAllBtn: 'All', acceptNecessaryBtn: 'Necessary', savePreferencesBtn: 'Save', closeIconLabel: 'Close',
              sections: [{ title: 'Analytics', description: 'd', linkedCategory: 'analytics' }],
            },
          },
        },
      },
    });
  });
  afterAll(() => { CookieConsent.reset(true); document.body.innerHTML = ''; });

  it('lets Tab leave the banner', () => {
    CookieConsent.show();
    const banner = document.querySelector('#cc-main .cm')!;
    const buttons = banner.querySelectorAll(FOCUSABLE);
    (buttons[buttons.length - 1] as HTMLElement).focus();
    expect(tab(document.activeElement!).defaultPrevented).toBe(false);
  });

  it('wraps Tab from the last control of the open preferences window back to its first, and Shift+Tab the other way', async () => {
    CookieConsent.showPreferences();
    await new Promise(resolve => setTimeout(resolve, 250));
    const modal = document.querySelector('#cc-main .pm')!;
    const controls = [...modal.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const first = controls[0], last = controls[controls.length - 1];

    last.focus();
    expect(tab(last).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    expect(tab(first, true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);

    document.getElementById('page')!.focus();
    expect(tab(document.activeElement!).defaultPrevented).toBe(true);
    expect(modal.contains(document.activeElement)).toBe(true);
  });

  it('releases Tab in the banner again once the preferences window is closed', () => {
    CookieConsent.hidePreferences();
    CookieConsent.show();
    const buttons = document.querySelector('#cc-main .cm')!.querySelectorAll<HTMLElement>(FOCUSABLE);
    buttons[buttons.length - 1].focus();
    expect(tab(document.activeElement!).defaultPrevented).toBe(false);
  });
});
