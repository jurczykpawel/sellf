'use client';
/**
 * Keeps `<html lang>` on the page language. The root layout sets it on the first render only;
 * a language switch from the menu is a client navigation that leaves it unchanged (E1-B6).
 * @see app/[locale]/layout.tsx
 */
import { useEffect } from 'react';
import { useLocale } from 'next-intl';

export default function DocumentLang() {
  const locale = useLocale();
  useEffect(() => {
    if (document.documentElement.lang !== locale) document.documentElement.lang = locale;
  }, [locale]);
  return null;
}
