// @vitest-environment happy-dom
/** Seller markdown rendering. @see components/MarkdownContent.tsx */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { cleanup, fireEvent, render as mount, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from 'vitest';

import MarkdownContent from '@/components/MarkdownContent';
import SellfBranding from "@/components/SellfBranding";

const render = (markdown: string) => {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(createElement(MarkdownContent, null, markdown));
  return host;
};

describe('MarkdownContent', () => {
  it('puts a table in its own horizontal scroller and gives every cell spacing and a border', () => {
    const host = render('|a|b|\n|-|-|\n|1|2|');
    expect(host.querySelector('table')?.parentElement?.className).toContain('overflow-x-auto');
    const cells = [...host.querySelectorAll('th, td')];
    expect(cells.map(cell => cell.textContent)).toEqual(['a', 'b', '1', '2']);
    for (const cell of cells) expect(cell.className).toMatch(/(?=.*\bborder\b)(?=.*border-sf-border)(?=.*\bpx-3\b)/);
  });
  it('keeps the column alignment', () => {
    expect(render('|a|\n|-:|\n|1|').querySelector('td')?.getAttribute('style')).toContain('text-align:right');
  });
  it('does not render raw HTML', () => {
    const host = render('|a|\n|-|\n|<img src=x onerror=alert(1)>|\n\n<script>alert(1)</script>');
    expect(host.querySelector('img, script')).toBeNull();
  });
});

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function show(children: string) {
  return mount(createElement(MarkdownContent, { children })).container;
}

it('continues numbering after code', () => {
  expect(show('1. One\n2. Two\n\n```\ncode\n```\n\n3. Three').querySelector('ol[start="3"]')).toBeTruthy();
});

it('keeps seller HTML inert', () => {
  expect(show('<script>alert(1)</script>\n\n<img onerror="foo()">').querySelector('script,img')).toBeNull();
});

it('keeps product branding in flow', () => {
  mount(createElement(SellfBranding, { variant: 'product' }));
  const link = screen.getByRole('link');
  expect(link.getAttribute('href')).toBe('https://demo.sellf.app?ref=product');
  expect(link.parentElement!.className).not.toMatch(/fixed|absolute/);
});

it('names and focuses only overflowing tables', async () => {
  let resize = () => {};
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
    disconnect() {}
  });
  const box = show('A|B\n---|---\n1|2').querySelector('table')!.parentElement!;
  expect(box.tabIndex).toBe(-1);
  Object.defineProperty(box, 'scrollWidth', { value: 500 });
  resize();
  expect((await screen.findByRole('region', { name: 'scrollTable' })).tabIndex).toBe(0);
  expect(screen.getByText('scrollTable')).toBeTruthy();
});

it('wraps and copies only block code including whitespace', async () => {
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  const source = 'echo <a>  \n  next\n';
  const root = show('`inline`\n\n```\n' + source + '```');
  fireEvent.click(screen.getByRole('button'));
  expect(write).toHaveBeenCalledWith(source);
  expect(await screen.findByText('copied')).toBeTruthy();
  expect(root.querySelector('pre')!.className).toContain('whitespace-pre-wrap');
});

it('hides only task markers and keeps disabled checks', () => {
  const items = show('- [ ] first\n- [x] second\n- third').querySelectorAll('li');
  expect([...items].map(item => item.classList.contains('list-none'))).toEqual([true, true, false]);
  expect([...document.querySelectorAll<HTMLInputElement>('input:disabled')].map(i => i.checked)).toEqual([false, true]);
});
