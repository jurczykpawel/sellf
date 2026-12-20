// @vitest-environment happy-dom
/** Admin form of product materials: what stays in an item's config, and the link length message. */
import React, { useEffect, useState } from 'react';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ContentDeliverySection } from '@/components/ProductFormModal/sections/ContentDeliverySection';
import en from '@/messages/en.json';

import type { ContentDeliverySectionProps } from '@/components/ProductFormModal/types';
import type { ContentItem } from '@/types';

afterEach(cleanup);

let saved: ContentItem[] = [];
const remember = (items: ContentItem[]) => { saved = items; };
function Form({ item }: { item: ContentItem }) {
  const t = useTranslations('admin.products.form') as unknown as ContentDeliverySectionProps['t'];
  const [formData, setFormData] = useState({ content_delivery_type: 'content', content_config: { content_items: [item] } });
  useEffect(() => remember(formData.content_config.content_items), [formData]);
  return React.createElement(ContentDeliverySection, {
    formData, setFormData, t, urlValidation: {}, setUrlValidation: () => {},
    validateContentItemUrl: () => ({ isValid: true, message: '' }),
  } as unknown as ContentDeliverySectionProps);
}
const show = (type: ContentItem['type'], config: ContentItem['config']) => render(React.createElement(NextIntlClientProvider,
  { locale: 'en', messages: en }, React.createElement(Form, { item: { id: '1', type, title: 'T', config, order: 1, is_active: true } })));
const choose = (view: ReturnType<typeof show>, type: ContentItem['type']) =>
  fireEvent.change(view.getByRole('combobox', { name: 'Content type' }), { target: { value: type } });

describe('changing the content type', () => {
  it('keeps the text through a round trip to video and back', () => {
    const view = show('markdown_text', { markdown: '# Notes' });
    choose(view, 'video_embed');
    choose(view, 'markdown_text');
    expect(saved[0].config.markdown).toBe('# Notes');
  });

  it('keeps the video address through a round trip to text and back', () => {
    const view = show('video_embed', { embed_url: 'https://youtu.be/dQw4w9WgXcQ' });
    choose(view, 'markdown_text');
    choose(view, 'video_embed');
    expect(saved[0].config.embed_url).toBe('https://youtu.be/dQw4w9WgXcQ');
  });

  it('carries the address over between URL types', () => {
    const view = show('external_link', { url: 'https://example.com/a', button_label: 'Join' });
    choose(view, 'download_link');
    expect(saved[0].config.download_url).toBe('https://example.com/a');
  });
});
