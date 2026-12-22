/** Server rendering of the seller's banner code in <head>. */
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ConsentHeadScripts } from '@/components/consent/ConsentHeadScripts';
import type { SnippetScript } from '@/lib/consent/external/settings';

const render = (scripts: SnippetScript[], nonce = 'N0NCE') => renderToStaticMarkup(createElement(ConsentHeadScripts, { nonce, scripts }));

describe('ConsentHeadScripts', () => {
  it('puts the nonce on every script and keeps async', () => {
    const html = render([
      { src: 'https://consent.example/uc.js', attrs: { id: 'cb', async: '', 'data-cbid': 'abc' } },
      { attrs: {}, inline: 'window.x=1' },
    ]);
    expect(html.match(/<script/g)).toHaveLength(2);
    expect(html.match(/nonce="N0NCE"/g)).toHaveLength(2);
    expect(html).toContain('src="https://consent.example/uc.js"');
    expect(html).toContain('async=""');
    expect(html).toContain('data-cbid="abc"');
    expect(html).toContain('window.x=1');
  });

  it('maps crossorigin, referrerpolicy and charset to React props', () => {
    const html = render([{ src: 'https://a.example/a.js', attrs: { crossorigin: 'anonymous', referrerpolicy: 'no-referrer', charset: 'utf-8', defer: '' } }]);
    expect(html).toContain('crossorigin="anonymous"');
    expect(html).toMatch(/referrerpolicy="no-referrer"/i);
    expect(html).toMatch(/charset="utf-8"/i);
    expect(html).toContain('defer=""');
  });

  it('renders the TrackStack JSON block without a script terminator', () => {
    const html = render([{ attrs: { type: 'application/json', id: 'visitor-prefs-config' }, inline: '{"a":"\\u003c/script\\u003e"}' }]);
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html).toContain('id="visitor-prefs-config"');
  });

  it('renders nothing without scripts', () => {
    expect(render([])).toBe('');
  });
});
