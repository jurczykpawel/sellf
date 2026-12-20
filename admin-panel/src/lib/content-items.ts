/** Rules of product materials shared by server validation, the product form and the buyer view. */

export const BUTTON_LABEL_MAX_LENGTH = 60;
export const MARKDOWN_MAX_LENGTH = 20_000;

/** Config key that holds the URL of each URL-based content type. */
export const CONTENT_URL_KEY = {
  video_embed: 'embed_url',
  download_link: 'download_url',
  external_link: 'url',
} as const;

export type UrlContentType = keyof typeof CONTENT_URL_KEY;

export function isUrlContentType(type: unknown): type is UrlContentType {
  return typeof type === 'string' && Object.hasOwn(CONTENT_URL_KEY, type);
}

export function isHttpsUrl(url: string): boolean {
  if (!/^https:\/\//i.test(url)) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}
