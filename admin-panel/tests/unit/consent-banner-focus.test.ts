// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest';
import { releaseConsentTabTrap } from '@/lib/tracking/consent-focus';

afterEach(() => { document.body.innerHTML = ''; });

describe('consent banner focus', () => {
  it('does not let the banner own Tab: its own Tab handler never sees the key', () => {
    document.body.innerHTML = '<input id="page"><div id="root"><div id="cm"><button id="a">A</button><button id="b">B</button></div></div>';
    const root = document.getElementById('root')!;
    let libSaw = 0, prevented = false;
    document.getElementById('cm')!.addEventListener('keydown', e => { libSaw++; e.preventDefault(); });
    releaseConsentTabTrap(root);
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    document.getElementById('b')!.dispatchEvent(tab);
    prevented = tab.defaultPrevented;
    expect(libSaw).toBe(0);
    expect(prevented).toBe(false);
  });

  it('leaves other keys (Enter, Escape) to the banner', () => {
    document.body.innerHTML = '<div id="root"><div id="cm"><button id="a">A</button></div></div>';
    let seen = 0;
    document.getElementById('cm')!.addEventListener('keydown', () => { seen++; });
    releaseConsentTabTrap(document.getElementById('root')!);
    document.getElementById('a')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(seen).toBe(1);
  });
});
