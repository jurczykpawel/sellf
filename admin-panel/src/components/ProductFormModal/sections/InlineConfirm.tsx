'use client';

/** A question in place, before a change that rebuilds or removes materials. Focus starts on the safe answer. */
import React, { useEffect, useId, useRef } from 'react';

export function InlineConfirm({ question, confirmLabel, cancelLabel, onConfirm, onCancel, danger, children }: {
  question: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  danger?: boolean;
  children?: React.ReactNode;
}) {
  const id = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    cancel.current?.focus();
    return () => { if (opener?.isConnected) opener.focus(); };
  }, []);
  return (
    <div role="alertdialog" aria-labelledby={id} className="w-full space-y-3 p-3 bg-sf-raised border-2 border-sf-border-medium">
      <p id={id} className="text-sm text-sf-heading">{question}</p>
      {children}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onConfirm} className={`min-h-11 px-4 text-sm font-medium ${danger ? 'bg-sf-danger-bg text-sf-inverse' : 'bg-sf-accent-bg text-white'}`}>
          {confirmLabel}
        </button>
        <button ref={cancel} type="button" onClick={onCancel} className="min-h-11 px-4 text-sm border-2 border-sf-border-medium text-sf-heading hover:bg-sf-hover">
          {cancelLabel}
        </button>
      </div>
    </div>
  );
}
