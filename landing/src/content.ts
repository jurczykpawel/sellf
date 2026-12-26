/** Localized marketing copy, migrated from the application's about route. */
import pl from './messages/pl.json';
import en from './messages/en.json';
export type Locale = 'pl' | 'en';
export type Copy = typeof en;
export const copy: Record<Locale, Copy> = { pl, en };
export const links = {
  demo: 'https://demo.sellf.app',
  docs: 'https://docs.sellf.app',
  github: 'https://github.com/jurczykpawel/sellf',
  registered: 'https://sellf.techskills.academy/p/sellf-registered',
  pro: 'https://sellf.techskills.academy/p/sellf-pro',
};
export function deployUrl(locale: Locale): string {
  return `${links.docs}/${locale === 'pl' ? 'pl/' : ''}deployment/`;
}
export function licenseGuide(locale: Locale): string {
  return `${links.docs}/${locale === 'pl' ? 'pl/' : ''}license-integration/`;
}
export function pageUrl(locale: Locale): string {
  return `https://sellf.app/${locale === 'en' ? 'en/' : ''}`;
}
