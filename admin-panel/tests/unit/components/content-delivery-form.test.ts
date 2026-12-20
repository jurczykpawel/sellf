// @vitest-environment happy-dom
/** Admin form of product materials: what stays in an item's config, and the link length message. */
import React, { useState } from 'react';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ContentDeliverySection } from '@/components/ProductFormModal/sections/ContentDeliverySection';
import en from '@/messages/en.json';

import type { ContentDeliverySectionProps } from '@/components/ProductFormModal/types';
import type { ContentItem } from '@/types';

afterEach(cleanup);

let saved: ContentItem[] = [];
function Form({ item }: { item: ContentItem }) {
  const t = useTranslations('admin.products.form') as unknown as ContentDeliverySectionProps['t'];
  const [formData, setFormData] = useState({ content_delivery_type: 'content', content_config: { content_items: [item] } });
  saved = formData.content_config.content_items;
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
  it('drops the text and the button label when text becomes a video', () => {
    const view = show('markdown_text', { markdown: 'x'.repeat(100), button_label: 'Join' });
    choose(view, 'video_embed');
    expect(saved[0].config).toEqual({ embed_url: '' });
  });

  it('carries the address over between URL types and drops the rest', () => {
    const view = show('external_link', { url: 'https://example.com/a', button_label: 'Join' });
    choose(view, 'download_link');
    expect(saved[0].config).toEqual({ download_url: 'https://example.com/a' });
  });
});
