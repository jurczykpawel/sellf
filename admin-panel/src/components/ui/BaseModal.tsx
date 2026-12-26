'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';

interface BaseModalProps {
  isOpen: boolean;
  labelledBy?: string;
  initialFocusSelector?: string;
  returnFocusTo?: HTMLElement | null;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
  showCloseButton?: boolean;
  closeOnBackdropClick?: boolean;
  closeOnEscape?: boolean;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'full';
}

const BaseModal: React.FC<BaseModalProps> = ({
  isOpen,
  labelledBy,
  initialFocusSelector,
  returnFocusTo,
  onClose,
  children,
  className = '',
  showCloseButton = true,
  closeOnBackdropClick = true,
  closeOnEscape = true,
  size = 'md'
}) => {
  const tCommon = useTranslations('common');
  const modalRef = useRef<HTMLDivElement>(null);

  const initialFocusRef = useRef(initialFocusSelector);
  const previousFocusRef = useRef<Element | null>(null);
  // Capture before React commits descendants' autoFocus, including on a reopened modal.
  const [focusSession, setFocusSession] = useState(() => ({
    isOpen,
    opener: returnFocusTo ?? (typeof document === 'undefined' ? null : document.activeElement),
  }));
  const [scrolled, setScrolled] = useState(false);
  if (focusSession.isOpen !== isOpen) {
    setScrolled(false);
    setFocusSession({ isOpen, opener: isOpen ? returnFocusTo ?? document.activeElement : null });
  }
  useLayoutEffect(() => { initialFocusRef.current = initialFocusSelector; }, [initialFocusSelector]);
  useLayoutEffect(() => {
    if (focusSession.isOpen) previousFocusRef.current = focusSession.opener;
  }, [focusSession]);

  // Handle ESC key. A layout effect listens from the commit that shows the dialog: a dialog opened
  // after an awaited load renders at normal priority, and its passive effects can run after a key press.
  useLayoutEffect(() => {
    if (!isOpen || !closeOnEscape) return;

    const handleEscapeKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('keydown', handleEscapeKey);
    return () => {
      document.removeEventListener('keydown', handleEscapeKey);
    };
  }, [isOpen, closeOnEscape, onClose]);

  // Handle body scroll lock
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }

    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isOpen]);

  // Focus trap
  useEffect(() => {
    if (!isOpen) return;

    const modal = modalRef.current;
    if (!modal) return;

    const focusableElements = () => modal.querySelectorAll<HTMLElement>(
      'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
    );

    const handleTabKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const elements = focusableElements();
      const firstElement = elements[0];
      const lastElement = elements[elements.length - 1];
      if (!firstElement) { e.preventDefault(); modal.focus(); return; }

      if (e.shiftKey) {
        if (document.activeElement === firstElement) {
          lastElement?.focus();
          e.preventDefault();
        }
      } else {
        if (document.activeElement === lastElement) {
          firstElement.focus();
          e.preventDefault();
        }
      }
    };

    modal.addEventListener('keydown', handleTabKey);
    if (!modal.contains(document.activeElement) || document.activeElement === modal) {
      const initial = initialFocusRef.current ? modal.querySelector<HTMLElement>(initialFocusRef.current) : null;
      (initial ?? focusableElements()[0] ?? modal).focus();
    }

    return () => {
      modal.removeEventListener('keydown', handleTabKey);
      // StrictMode replays effects while the dialog is still mounted.
      if (!modal.isConnected && previousFocusRef.current instanceof HTMLElement) {
        const opener = previousFocusRef.current;
        const target = opener.isConnected ? opener : opener.id ? document.getElementById(opener.id) : null;
        target?.focus();
      }
    };
  }, [isOpen]);

  const handleBackdropClick = (e: React.MouseEvent) => {
    if (closeOnBackdropClick && e.target === e.currentTarget) {
      onClose();
    }
  };

  const getSizeClasses = () => {
    switch (size) {
      case 'sm':
        return 'max-w-sm';
      case 'md':
        return 'max-w-md';
      case 'lg':
        return 'max-w-2xl';
      case 'xl':
        return 'max-w-4xl';
      case 'full':
        return 'max-w-7xl';
      default:
        return 'max-w-md';
    }
  };

  if (!isOpen) return null;

  const modalContent = (
    <div
      // sf-modal-overlay: globals.css keeps room for the phone cookie banner below the dialog.
      className="sf-modal-overlay fixed inset-0 z-50 bg-black/50 backdrop-blur-sm overflow-y-auto"
      onClick={handleBackdropClick}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
    >
      <div className="flex min-h-full items-center justify-center p-4">
      <div
        ref={modalRef}
        tabIndex={-1}
        className={`
          relative w-full ${getSizeClasses()}
          bg-sf-base

          transform transition-all duration-300 ease-out
          animate-[modalIn_0.3s_ease-out]
          flex flex-col
          ${size === 'xl' || size === 'full' ? 'h-[85vh]' : 'max-h-[90vh]'}
          my-8
          ${className}
        `}
        onClick={(e) => e.stopPropagation()}
      >
        {showCloseButton && (
          <button
            onClick={onClose}
            className={`absolute top-4 right-4 z-10 p-2 text-sf-muted hover:text-sf-heading hover:bg-sf-hover transition-colors duration-200 ${scrolled ? 'bg-sf-base' : ''}`}
            aria-label={tCommon('closeModal')}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
        {/* Taller content scrolls here, on the dialog's background, under the close button that stays put. */}
        <div className="flex min-h-0 grow flex-col overflow-y-auto" onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}>{children}</div>
      </div>
      </div>
    </div>
  );

  if (typeof window !== 'undefined') {
    return createPortal(modalContent, document.body);
  }

  return modalContent;
};

export default BaseModal;
