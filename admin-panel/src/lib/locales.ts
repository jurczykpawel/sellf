// Supported locales
export const locales = ['en', 'pl', 'fr'] as const;
export type Locale = (typeof locales)[number];

// Default locale
export const defaultLocale: Locale = 'en';
