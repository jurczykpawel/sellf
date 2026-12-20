// @vitest-environment happy-dom
/** Seller markdown rendering. @see components/MarkdownContent.tsx */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import MarkdownContent from '@/components/MarkdownContent';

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
