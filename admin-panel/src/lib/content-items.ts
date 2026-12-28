/** Rules of product materials shared by server validation, the product form and the buyer view. */

export const BUTTON_LABEL_MAX_LENGTH = 60;
export const MARKDOWN_MAX_LENGTH = 20_000;
/** Limit of a link material's address. */
export const MAX_CONTENT_URL_LENGTH = 2048;
/** Marker of the server message for a key that belongs to another content type; the panel translates it. */
export const FOREIGN_CONFIG_KEY_ERROR = 'is not allowed for this content type';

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

const COMMON_KEYS = ['thumbnail_url', 'duration', 'access_level'];
const VIDEO_KEYS = ['autoplay', 'loop', 'muted', 'controls', 'saved_position'];
const HOSTED_KEYS = ['hosted_file_id', 'mime_type', 'file_name', 'file_size', ...COMMON_KEYS];

/** Every `config` key known for each content type; keys listed nowhere are kept for older integrations. */
export const CONFIG_KEYS: Record<string, string[]> = {
  video_embed: [CONTENT_URL_KEY.video_embed, ...VIDEO_KEYS, ...COMMON_KEYS],
  download_link: [CONTENT_URL_KEY.download_link, 'file_name', 'file_size', ...COMMON_KEYS],
  external_link: [CONTENT_URL_KEY.external_link, 'button_label', ...COMMON_KEYS],
  markdown_text: ['markdown', ...COMMON_KEYS],
  // `embed_url`: written by API clients for hosted videos.
  hosted_video: [CONTENT_URL_KEY.video_embed, ...HOSTED_KEYS, ...VIDEO_KEYS],
  hosted_file: HOSTED_KEYS,
};

const KNOWN_KEYS = new Set(Object.values(CONFIG_KEYS).flat());

/** Keys of `config` that belong to another type. Empty values carry nothing and are not reported. */
export function foreignConfigKeys(type: unknown, config: object): string[] {
  if (typeof type !== 'string' || !Object.hasOwn(CONFIG_KEYS, type)) return [];
  return Object.entries(config)
    .filter(([key, value]) => value != null && value !== '' && KNOWN_KEYS.has(key) && !CONFIG_KEYS[type].includes(key))
    .map(([key]) => key);
}

/** `config` without the keys of other types. */
export function pickConfig<T extends object>(type: unknown, config: T): T {
  const foreign = foreignConfigKeys(type, config);
  return Object.fromEntries(Object.entries(config).filter(([key]) => !foreign.includes(key))) as T;
}

export function isHttpsUrl(url: string): boolean {
  if (url.length > MAX_CONTENT_URL_LENGTH || !/^https:\/\//i.test(url)) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Address rule of course materials, images and links: explicit HTTPS, no sign-in data, spaces or control characters. */
export function isCourseUrl(url: string): boolean {
  if (/[\s\x00-\x1f\x7f]/.test(url) || !isHttpsUrl(url)) return false;
  const { username, password } = new URL(url);
  return !username && !password;
}
