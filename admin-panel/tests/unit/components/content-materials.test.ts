// @vitest-environment happy-dom
/** Buyer view of the link and text materials. */
import React from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import DigitalContentRenderer from '@/components/DigitalContentRenderer';
import en from '@/messages/en.json';

import type { ContentItem } from '@/types';

vi.mock('@/components/providers/config-provider', () => ({ useConfig: () => ({ trustedDownloadDomains: [] }) }));
afterEach(cleanup);

const item = (type: ContentItem['type'], config: ContentItem['config']): ContentItem =>
  ({ id: '1', type, title: 'Meeting', description: 'Weekly call', config, order: 1, is_active: true });
const show = (content: ContentItem) => render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en },
  React.createElement(DigitalContentRenderer, { contentItems: [content], productName: 'P' })));

describe('external_link', () => {
  it('shows a new-tab button with the seller label, title and description', () => {
    const view = show(item('external_link', { url: 'https://teams.microsoft.com/x', button_label: 'Join the meeting' }));
    const link = view.getByRole('link', { name: 'Join the meeting' });
    expect(link.getAttribute('href')).toBe('https://teams.microsoft.com/x');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.hasAttribute('download')).toBe(false);
    expect(view.getByText('Meeting')).toBeTruthy();
    expect(view.getByText('Weekly call')).toBeTruthy();
  });

  it('falls back to the default label', () => {
    expect(show(item('external_link', { url: 'https://example.com' })).getByRole('link', { name: 'Open link' })).toBeTruthy();
  });

  it('renders no link for a stored value that is not https', () => {
    expect(show(item('external_link', { url: 'javascript:alert(1)' })).container.querySelector('a')).toBeNull();
  });
});

describe('video in a lesson of the same name', () => {
  const lesson = (description: string) => render(React.createElement(NextIntlClientProvider, { locale: 'en', messages: en },
    React.createElement(DigitalContentRenderer, { contentItems: [{ ...item('video_embed', { embed_url: 'https://vimeo.com/1' }), description }], productName: 'P', course: { lessonTitle: 'Meeting' } })));

  it('has no empty header, and keeps the header for a description', () => {
    expect(lesson('').queryByText('Vimeo')).toBeNull();
    cleanup();
    expect(lesson('Weekly call').getByText('Vimeo')).toBeTruthy();
  });
});

describe('markdown_text', () => {
  it('formats the text and opens its links in a new tab', () => {
    const view = show(item('markdown_text', { markdown: '## Notes\n\n**bold** and [docs](https://example.com/d)' }));
    expect(view.getByRole('heading', { name: 'Notes' })).toBeTruthy();
    expect(view.container.querySelector('strong')?.textContent).toBe('bold');
    const link = view.getByRole('link', { name: 'docs' });
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer nofollow');
  });

  it('keeps raw HTML and script links inert', () => {
    const { container } = show(item('markdown_text', {
      markdown: '<script>window.x=1</script>\n\n<img src=x onerror="window.x=1">\n\n[go](javascript:alert(1)) <iframe src="https://example.com"></iframe>',
    }));
    expect(container.querySelector('script, iframe, img, [onerror]')).toBeNull();
    for (const link of container.querySelectorAll('a')) expect(link.getAttribute('href') ?? '').not.toMatch(/javascript:/i);
  });

  it.each([
    '![x](javascript:alert(1))',
    '![x](data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+)',
    '[x](vbscript:msgbox(1))',
    '[x](data:text/html,<script>alert(1)</script>)',
    '[x](&#106;avascript:alert(1))',
    '[l]\n\n[l]: javascript:alert(1)',
  ])('leaves no script or data address in %j', (markdown) => {
    const { container } = show(item('markdown_text', { markdown }));
    for (const element of container.querySelectorAll('[href], [src]')) {
      expect(element.getAttribute('href') ?? element.getAttribute('src')).not.toMatch(/^\s*(javascript|vbscript|data):/i);
    }
  });
});
