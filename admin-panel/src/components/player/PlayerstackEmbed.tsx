'use client';

import { useLocale, useTranslations } from 'next-intl';
import { createElement, useEffect, useMemo, useState } from 'react';
import type { ContentItemConfig } from '@/types';
import type { PlayerControlId } from '@/lib/playerstack';
import {
  buildPlayerstackRenderConfig,
  getTwitchParent,
  PLAYER_CONTROL_STRINGS,
  PLAYERSTACK_SCRIPT_SRC,
  PLAYERSTACK_SCRIPT_INTEGRITY,
} from '@/lib/playerstack';

interface PlayerstackEmbedProps {
  url: string;
  title: string;
  config?: ContentItemConfig | null;
  poster?: string | null;
}

let playerstackScriptPromise: Promise<void> | null = null;

function removeStalePlayerstackScripts() {
  if (typeof document === 'undefined') return;
  document
    .querySelectorAll<HTMLScriptElement>('script[data-sellf-playerstack="true"]')
    .forEach((node) => node.remove());
}

function loadPlayerstackScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (customElements.get('player-stack')) return Promise.resolve();
  if (playerstackScriptPromise) return playerstackScriptPromise;

  const promise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = PLAYERSTACK_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.crossOrigin = 'anonymous';
    script.integrity = PLAYERSTACK_SCRIPT_INTEGRITY;
    script.dataset.sellfPlayerstack = 'true';
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error('Failed to load Playerstack'));
    };
    document.head.appendChild(script);
  }).catch((err) => {
    removeStalePlayerstackScripts();
    playerstackScriptPromise = null;
    throw err;
  });

  playerstackScriptPromise = promise;
  return promise;
}

export default function PlayerstackEmbed({ url, title, config, poster }: PlayerstackEmbedProps) {
  const t = useTranslations('productView');
  const tControls = useTranslations('productView.playerControls');
  const locale = useLocale();
  const [scriptReady, setScriptReady] = useState(false);
  const [scriptError, setScriptError] = useState(false);
  const [twitchParent] = useState<string | null>(() => getTwitchParent());

  useEffect(() => {
    let cancelled = false;

    loadPlayerstackScript()
      .then(() => {
        if (!cancelled) setScriptReady(true);
      })
      .catch(() => {
        if (!cancelled) setScriptError(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const renderConfig = useMemo(() => {
    // Raw strings: media-chrome fills the {time} placeholders itself.
    const labels = Object.fromEntries(
      (Object.entries(PLAYER_CONTROL_STRINGS) as Array<[PlayerControlId, string]>).map(([id, english]) => [english, tControls.raw(id) as string])
    );
    return buildPlayerstackRenderConfig({
      url, title, config, poster, twitchParent, lang: locale, labels,
      playLabel: title ? t('playVideoTitled', { title }) : t('playVideo'),
    });
  }, [url, title, config, poster, twitchParent, t, tControls, locale]);

  if (!renderConfig) {
    return null;
  }

  if (scriptError) {
    return (
      <div className="flex h-full min-h-[180px] items-center justify-center bg-black text-sm text-white/70">
        {t('videoUnavailable')}
      </div>
    );
  }

  if (!scriptReady) {
    return (
      <div
        className="flex h-full min-h-[180px] items-center justify-center bg-black text-sm text-white/70"
        data-testid="playerstack-loading"
      >
        {t('videoLoading')}
      </div>
    );
  }

  return (
    <>
      {createElement('player-stack', {
        src: renderConfig.src,
        poster: renderConfig.poster,
        title: renderConfig.title,
        'data-config': renderConfig.dataConfig,
        'data-testid': 'playerstack-embed',
        className: 'block h-full w-full',
      })}
    </>
  );
}
