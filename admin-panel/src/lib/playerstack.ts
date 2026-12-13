import type { ContentItemConfig } from '@/types';
import type { ParsedVideoUrl } from '@/lib/videoUtils';
import { parseVideoUrl } from '@/lib/videoUtils';

export const PLAYERSTACK_SCRIPT_SRC = '/vendor/playerstack/59e4c98/playerstack.min.js';
export const PLAYERSTACK_SCRIPT_INTEGRITY =
  'sha384-LtZgqoEPPTtLuR5ulpWtZF0k2CcxUt7NJaqbELYWRCTkwhl+HtSzVA3Snu7JAxRT';
export const PLAYERSTACK_COMMIT_SHA = '59e4c987f7dcdd6e12c7bb8a014d6fdabb540018';

/**
 * media-chrome control strings Sellf names in the page language (R pkt 9), by message id in
 * `productView.playerControls`. The value is media-chrome's English key; Playerstack passes the
 * translations to media-chrome through `config.lang` and `config.labels`.
 */
export const PLAYER_CONTROL_STRINGS = {
  playTooltip: 'Play',
  pauseTooltip: 'Pause',
  muteTooltip: 'Mute',
  unmuteTooltip: 'Unmute',
  enterFullscreenTooltip: 'Enter fullscreen mode',
  exitFullscreenTooltip: 'Exit fullscreen mode',
  play: 'play',
  pause: 'pause',
  mute: 'mute',
  unmute: 'unmute',
  enterFullscreen: 'enter fullscreen mode',
  exitFullscreen: 'exit fullscreen mode',
  seek: 'seek',
  playbackTime: 'playback time',
  videoPlayer: 'video player',
  volume: 'volume',
  mediaLoading: 'media loading',
  timeOfTotal: '{currentTime} of {totalTime}',
  timeRemaining: '{time} remaining',
  timeUnknown: 'video not loaded, unknown time.',
  hour: 'hour',
  hours: 'hours',
  minute: 'minute',
  minutes: 'minutes',
  second: 'second',
  seconds: 'seconds',
  networkError: 'Network Error',
  decodeError: 'Decode Error',
  sourceNotSupported: 'Source Not Supported',
  encryptionError: 'Encryption Error',
} as const;

export type PlayerControlId = keyof typeof PLAYER_CONTROL_STRINGS;
const PLAYER_CONTROL_KEYS = new Set<string>(Object.values(PLAYER_CONTROL_STRINGS));
const LANG_PATTERN = /^[a-z]{2}(-[A-Z]{2})?$/;

export type PlayerstackPlatform = 'youtube' | 'vimeo' | 'wistia' | 'twitch' | 'bunny';

export interface PlayerstackRenderConfig {
  src: string;
  poster?: string;
  title?: string;
  dataConfig: string;
  platform: PlayerstackPlatform;
}

interface BuildPlayerstackConfigInput {
  url: string;
  title?: string;
  config?: ContentItemConfig | null;
  poster?: string | null;
  twitchParent?: string | null;
  /** Accessible name of the thumbnail play button, in the page language. */
  playLabel?: string;
  /** Page language of the player controls, e.g. `pl`. */
  lang?: string;
  /** Control names keyed by media-chrome's English string (see PLAYER_CONTROL_STRINGS). */
  labels?: Record<string, string>;
}

type PlayerstackConfigJson = {
  src: string;
  lang?: string;
  labels?: Record<string, string>;
  poster?: string;
  title?: string;
  loop?: boolean;
  muted?: boolean;
  controls?: {
    show?: Array<'play' | 'progress' | 'time' | 'volume' | 'fullscreen' | 'speed'>;
  };
  brandedThumb?: {
    enabled: boolean;
    clickToLoad?: boolean;
    playButtonStyle?: 'circle' | 'box';
    playLabel?: string;
  };
  preview?: {
    enabled: boolean;
    loopUntilInteraction?: boolean;
  };
  twitch?: {
    parent: string;
  };
  savedPosition?: {
    enabled: boolean;
  };
};

const PLAYERSTACK_PLATFORMS = new Set<ParsedVideoUrl['platform']>([
  'youtube',
  'vimeo',
  'wistia',
  'twitch',
  'bunny',
]);

const HOSTNAME_PATTERN = /^(?=.{1,253}$)([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

export function isPlayerstackPlatform(platform: ParsedVideoUrl['platform']): platform is PlayerstackPlatform {
  return PLAYERSTACK_PLATFORMS.has(platform);
}

export function getTwitchParent(): string | null {
  if (typeof window === 'undefined') return null;
  const hostname = window.location.hostname;
  if (!hostname) return null;
  if (!HOSTNAME_PATTERN.test(hostname)) return null;
  return hostname.toLowerCase();
}

export function buildPlayerstackRenderConfig({
  url,
  title,
  config,
  poster,
  twitchParent,
  playLabel,
  lang,
  labels,
}: BuildPlayerstackConfigInput): PlayerstackRenderConfig | null {
  const parsed = parseVideoUrl(url);
  if (!parsed.isValid || !parsed.embedUrl || !isPlayerstackPlatform(parsed.platform)) {
    return null;
  }

  if (parsed.platform === 'twitch' && (!twitchParent || !HOSTNAME_PATTERN.test(twitchParent))) {
    return null;
  }

  const normalizedPoster = safeOptionalHttpUrl(poster || config?.thumbnail_url);
  const playerConfig: PlayerstackConfigJson = {
    src: parsed.embedUrl,
  };

  const normalizedTitle = safeOptionalTitle(title);
  if (normalizedTitle) {
    playerConfig.title = normalizedTitle;
  }

  if (normalizedPoster) {
    playerConfig.poster = normalizedPoster;
  }

  if (config?.loop) {
    playerConfig.loop = true;
  }

  if (config?.muted) {
    playerConfig.muted = true;
  }

  if (config?.controls === false) {
    playerConfig.controls = { show: ['play'] };
  }

  if (config?.autoplay) {
    playerConfig.preview = {
      enabled: true,
      loopUntilInteraction: config.loop !== false,
    };
  } else {
    playerConfig.brandedThumb = {
      enabled: true,
      clickToLoad: true,
      playButtonStyle: 'circle',
    };
    const normalizedPlayLabel = safeOptionalTitle(playLabel);
    if (normalizedPlayLabel) playerConfig.brandedThumb.playLabel = normalizedPlayLabel;
  }

  if (parsed.platform === 'twitch' && twitchParent) {
    playerConfig.twitch = { parent: twitchParent.toLowerCase() };
  }

  if (config?.saved_position) {
    playerConfig.savedPosition = { enabled: true };
  }

  if (lang && LANG_PATTERN.test(lang)) {
    playerConfig.lang = lang;
    const controlLabels = Object.entries(labels ?? {}).filter(
      ([key, value]) => PLAYER_CONTROL_KEYS.has(key) && typeof value === 'string' && value.trim() !== '' && !/[<>]/.test(value)
    );
    if (controlLabels.length) playerConfig.labels = Object.fromEntries(controlLabels);
  }

  return {
    src: playerConfig.src,
    poster: playerConfig.poster,
    title: playerConfig.title,
    dataConfig: JSON.stringify(playerConfig),
    platform: parsed.platform,
  };
}

export function getVideoValidationMessage(url: string): 'ok' | 'bunnyIframeUnsupported' | 'unsupportedVideoPlatform' | 'invalidVideoUrl' {
  const parsed = parseVideoUrl(url);

  if (parsed.isValid && isPlayerstackPlatform(parsed.platform)) {
    return 'ok';
  }

  if (parsed.rejectionReason === 'bunny_iframe_unsupported') {
    return 'bunnyIframeUnsupported';
  }

  if (parsed.rejectionReason === 'unsupported_platform' || parsed.platform === 'unknown') {
    return 'unsupportedVideoPlatform';
  }

  return 'invalidVideoUrl';
}

function safeOptionalHttpUrl(value?: string | null): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

const TITLE_STRIP_PATTERN = /[\u0000-\u001F\u007F<>"'`]/g;

function safeOptionalTitle(value?: string | null): string | undefined {
  if (!value) return undefined;
  const normalized = value.replace(TITLE_STRIP_PATTERN, '').trim();
  if (!normalized) return undefined;
  return truncate(normalized, 200);
}

function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}
