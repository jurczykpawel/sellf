import { describe, expect, it } from 'vitest';

import { isHttpsUrl } from '@/lib/content-items';
import { validateUpdateProduct } from '@/lib/validations/product';

const save = (type: string, config: Record<string, unknown>) =>
  validateUpdateProduct({ content_config: { content_items: [{ id: '1', type, title: 'T', order: 1, is_active: true, config }] } });

describe('external_link material', () => {
  it('accepts any https domain with an optional button label', () => {
    expect(save('external_link', { url: 'https://teams.microsoft.com/l/meetup-join/abc' }).errors).toEqual([]);
    expect(save('external_link', { url: 'https://some-own-domain.example/x', button_label: 'a'.repeat(60) }).errors).toEqual([]);
  });

  it.each([
    'http://example.com/x',
    'javascript:alert(1)',
    'data:text/html,<p>x</p>',
    '//example.com/x',
    'https:example.com',
    ' javascript:alert(1)',
    'not a url',
    '',
  ])('rejects the url %j', (url) => {
    expect(save('external_link', { url }).isValid).toBe(false);
  });

  it('requires a url', () => {
    expect(save('external_link', {}).isValid).toBe(false);
    expect(save('external_link', { url: 42 }).isValid).toBe(false);
  });

  it('rejects a label over 60 characters or a non-string label', () => {
    expect(save('external_link', { url: 'https://example.com', button_label: 'a'.repeat(61) }).isValid).toBe(false);
    expect(save('external_link', { url: 'https://example.com', button_label: 7 }).isValid).toBe(false);
  });

  it('keeps the url key tied to the content type', () => {
    expect(save('external_link', { url: 'https://example.com', download_url: 'https://drive.google.com/a' }).isValid).toBe(false);
    expect(save('external_link', { url: 'https://example.com', embed_url: 'https://youtu.be/dQw4w9WgXcQ' }).isValid).toBe(false);
    expect(save('download_link', { url: 'https://example.com' }).isValid).toBe(false);
    expect(save('video_embed', { url: 'https://example.com' }).isValid).toBe(false);
    expect(save('markdown_text', { markdown: 'x', url: 'https://example.com' }).isValid).toBe(false);
  });
});

describe('markdown_text material', () => {
  it('accepts markdown up to 20000 characters', () => {
    expect(save('markdown_text', { markdown: '# Hi\n\n**bold**' }).errors).toEqual([]);
    expect(save('markdown_text', { markdown: 'a'.repeat(20000) }).errors).toEqual([]);
  });

  it.each([[{}], [{ markdown: '' }], [{ markdown: '  \n ' }], [{ markdown: 5 }], [{ markdown: 'a'.repeat(20001) }]])(
    'rejects %#', (config) => {
      expect(save('markdown_text', config).isValid).toBe(false);
    });
});

describe('config keys belong to the content type', () => {
  it('rejects a leftover over-long text on a video', () => {
    const result = save('video_embed', { embed_url: 'https://youtu.be/dQw4w9WgXcQ', markdown: 'a'.repeat(25_000) });
    expect(result.isValid).toBe(false);
    expect(result.errors).toEqual(['Content item 1: "markdown" is not allowed for this content type']);
  });

  it.each([
    ['video_embed', { embed_url: 'https://youtu.be/dQw4w9WgXcQ', button_label: 'x' }],
    ['download_link', { download_url: 'https://drive.google.com/a', autoplay: false }],
    ['external_link', { url: 'https://example.com', file_name: 'a.pdf' }],
    ['markdown_text', { markdown: 'x', autoplay: true }],
  ])('rejects a foreign key on %s', (type, config) => {
    expect(save(type, config).isValid).toBe(false);
  });

  it.each([
    ['video_embed', { embed_url: 'https://youtu.be/dQw4w9WgXcQ', preload: false, useCustomPlayer: false }],
    ['hosted_video', { embed_url: 'https://example.com/v.mp4', controls: true, preload: false }],
    ['markdown_text', { markdown: 'x', foo: 'bar' }],
  ])('lets keys no type knows through on %s', (type, config) => {
    expect(save(type, config).errors).toEqual([]);
  });

  it('keeps every key of its own type and ignores empty leftovers', () => {
    expect(save('video_embed', { embed_url: 'https://youtu.be/dQw4w9WgXcQ', autoplay: true, loop: false, muted: false, controls: true,
      saved_position: true, duration: '3:32', thumbnail_url: 'https://example.com/t.png', access_level: 'basic', markdown: '' }).errors).toEqual([]);
    expect(save('download_link', { download_url: 'https://drive.google.com/a', file_name: 'a.pdf', file_size: '1 MB' }).errors).toEqual([]);
  });
});

describe('link URL length', () => {
  const link = (length: number) => `https://example.com/${'a'.repeat(length - 'https://example.com/'.length)}`;

  it('is one limit for the form check and the server', () => {
    expect(isHttpsUrl(link(2048))).toBe(true);
    expect(isHttpsUrl(link(2049))).toBe(false);
    expect(save('external_link', { url: link(2048) }).errors).toEqual([]);
    expect(save('external_link', { url: link(2049) }).isValid).toBe(false);
  });
});
