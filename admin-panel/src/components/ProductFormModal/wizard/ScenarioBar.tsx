'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { useLocale } from 'next-intl';
import TutorialHelpButton from '@/components/tutorials/TutorialHelpButton';
import { SCENARIOS, applyScenario, needsConfirmation, scenarioChanges, scenarioOf, scenarioWarnings } from './scenarios';
import type { ScenarioId, ScenarioValue } from './scenarios';
import type { ProductFormData, TranslationFunction } from '../types';

interface ScenarioBarProps {
  formData: ProductFormData;
  /** Sets the chosen scenario on the form as it is at that moment. */
  onApply: (id: ScenarioId) => void;
  t: TranslationFunction;
  /** A blank new product starts with the choice open and may skip it. */
  startOpen: boolean;
  /** Settings of a blank new product; null for an opened product, which always shows the difference first. */
  pristine: ProductFormData | null;
  /** The product is stored, so the server may still refuse a change of how it is paid for. */
  isStored: boolean;
}

type Mode = 'choose' | 'summary' | 'confirm';

const CLICK_SEQUENCE_EVENTS = ['mousedown', 'mouseup', 'click', 'dblclick'] as const;

/**
 * A panel switch moves other content under the pointer, so the rest of the same multi-click (a double click on
 * "Yes, switch", for example) would land on whatever appeared there and take its focus. Mouse events that continue
 * the sequence started by the click with `detail` are dropped; the next separate click, or a keyboard press
 * (detail 0), works as usual.
 */
function dropRestOfClickSequence(detail: number) {
  if (detail < 1) return;
  const drop = (event: MouseEvent) => {
    if (event.detail > detail) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    for (const type of CLICK_SEQUENCE_EVENTS) window.removeEventListener(type, drop, true);
  };
  for (const type of CLICK_SEQUENCE_EVENTS) window.addEventListener(type, drop, true);
}

const buttonClass = 'inline-flex min-h-11 items-center rounded px-2 text-sm font-medium text-sf-accent underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sf-accent';

/** "What are you selling?": picks a starting scenario that sets existing fields, with the difference shown before a switch. */
export function ScenarioBar({ formData, onApply, t, startOpen, pristine, isStored }: ScenarioBarProps) {
  const locale = useLocale();
  const titleId = useId();
  const confirmId = useId();
  const [mode, setMode] = useState<Mode>(startOpen ? 'choose' : 'summary');
  // Until the seller picks a scenario or skips, the choice of a new product stays open.
  const [firstChoice, setFirstChoice] = useState(startOpen);
  const [manual, setManual] = useState(false);
  // Only the scenario waiting for confirmation: its difference is read from the form on every render, so edits made
  // while it is shown update it, and confirming applies the scenario to the form as it is then.
  const [pending, setPending] = useState<ScenarioId | null>(null);
  // Each request moves focus once to the panel just shown (a counter, so the same panel can be focused again); back in
  // the choice, focus returns to the scenario whose confirmation was closed.
  const [focusRequest, setFocusRequest] = useState<{ mode: Mode; count: number; option?: ScenarioId } | null>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLHeadingElement>(null);
  const optionRefs = useRef(new Map<ScenarioId, HTMLButtonElement>());

  useEffect(() => {
    if (!focusRequest) return;
    const { mode: shown, option } = focusRequest;
    const target = shown === 'summary' ? changeRef.current : shown === 'confirm' ? confirmRef.current : optionRefs.current.get(option ?? SCENARIOS[0]);
    target?.focus();
  }, [focusRequest]);

  const money = (amount: number) => {
    try {
      return new Intl.NumberFormat(locale, { style: 'currency', currency: formData.currency }).format(amount);
    } catch {
      return `${amount} ${formData.currency}`;
    }
  };
  const value = ({ key, values }: ScenarioValue) => {
    const interval = values?.interval;
    return t(`scenario.values.${key}`, interval ? { ...values, interval: t(`scenario.intervals.${interval}`, { count: values.count ?? 1 }) } : values);
  };
  const name = (id: ScenarioId) => t(`scenario.options.${id}.name`);
  /** `clicks` is the click's `detail`: the panel shown in its place does not take the rest of that click sequence. */
  const show = (next: Mode, clicks: number, option?: ScenarioId) => {
    dropRestOfClickSequence(clicks);
    setMode(next);
    setFocusRequest(request => ({ mode: next, option, count: (request?.count ?? 0) + 1 }));
  };

  const choose = (id: ScenarioId, clicks: number) => {
    if (needsConfirmation(formData, applyScenario(formData, id), pristine)) {
      setPending(id);
      show('confirm', clicks);
      return;
    }
    onApply(id);
    setFirstChoice(false);
    setManual(false);
    show('summary', clicks);
  };
  const confirm = (clicks: number) => {
    if (pending) onApply(pending);
    setPending(null);
    setFirstChoice(false);
    setManual(false);
    show('summary', clicks);
  };
  const cancelConfirm = (clicks: number) => {
    setPending(null);
    show(firstChoice ? 'choose' : 'summary', clicks, pending ?? undefined);
  };
  const skip = (clicks: number) => { setFirstChoice(false); setManual(true); show('summary', clicks); };

  const current = scenarioOf(formData);
  const preview = pending && (() => {
    const next = applyScenario(formData, pending);
    return { changes: scenarioChanges(formData, next, money), warnings: scenarioWarnings(formData, next, isStored) };
  })();
  return (
    <div data-tour="form-scenario" className="mb-6 border border-sf-border bg-sf-raised p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        {mode === 'summary' ? (
          <p className="flex flex-wrap items-center gap-x-2 text-sf-body">
            <span>{t('scenario.current')} <b className="font-semibold text-sf-heading">{manual ? t('scenario.manualCurrent') : name(current)}</b></span>
            <button ref={changeRef} type="button" className={buttonClass} onClick={event => show('choose', event.detail)} aria-label={manual ? undefined : t('scenario.changeLabel')}>
              {manual ? t('scenario.choose') : t('scenario.change')}
            </button>
          </p>
        ) : <span />}
        <TutorialHelpButton id="product-form" />
      </div>

      {mode === 'choose' && (
        <div role="group" aria-labelledby={titleId} className="space-y-3">
          <div>
            <p id={titleId} className="font-semibold text-sf-heading">{t('scenario.title')}</p>
            <p className="text-sf-muted">{t('scenario.hint')}</p>
          </div>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {SCENARIOS.map(id => (
              <li key={id}>
                <button
                  ref={element => { if (element) optionRefs.current.set(id, element); else optionRefs.current.delete(id); }}
                  type="button"
                  data-scenario={id}
                  aria-pressed={firstChoice ? undefined : current === id && !manual}
                  onClick={event => choose(id, event.detail)}
                  className={`flex h-full min-h-11 w-full flex-col items-start border-2 p-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sf-accent ${
                    !firstChoice && !manual && current === id ? 'border-sf-accent bg-sf-accent-soft' : 'border-sf-border hover:border-sf-accent'
                  }`}
                >
                  <span className="font-medium text-sf-heading">{name(id)}</span>
                  <span className="text-xs text-sf-muted">{t(`scenario.options.${id}.tagline`)}</span>
                </button>
              </li>
            ))}
          </ul>
          {firstChoice
            ? <button type="button" className={buttonClass} onClick={event => skip(event.detail)}>{t('scenario.manual')}</button>
            : <button type="button" className={buttonClass} onClick={event => show('summary', event.detail)}>{t('scenario.cancel')}</button>}
        </div>
      )}

      {mode === 'confirm' && pending && preview && (
        // Escape answers the confirmation like "Don't switch" and stays here: the form dialog around it is not closed.
        <section
          aria-labelledby={confirmId}
          className="space-y-2"
          onKeyDown={event => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            cancelConfirm(0);
          }}
        >
          <h3 id={confirmId} ref={confirmRef} tabIndex={-1} className="font-semibold text-sf-heading focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sf-accent">
            {t('scenario.confirm.title', { name: name(pending) })}
          </h3>
          <p className="text-sf-body">{t('scenario.confirm.intro')}</p>
          <ul className="list-disc space-y-1 pl-5 text-sf-body">
            {preview.changes.map(change => (
              <li key={change.key}>{t(`scenario.fields.${change.key}`)}: {value(change.before)} → {value(change.after)}</li>
            ))}
          </ul>
          {preview.warnings.map(warning => <p key={warning} className="text-sf-warning">{t(`scenario.warnings.${warning}`)}</p>)}
          <p className="text-sf-muted">{t('scenario.confirm.rest')}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={event => confirm(event.detail)} className="min-h-11 bg-sf-accent-bg px-4 py-2 font-medium text-white hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sf-accent">
              {t('scenario.confirm.apply')}
            </button>
            <button type="button" onClick={event => cancelConfirm(event.detail)} className="min-h-11 border border-sf-border px-4 py-2 font-medium text-sf-body hover:bg-sf-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sf-accent">
              {t('scenario.confirm.cancel')}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
