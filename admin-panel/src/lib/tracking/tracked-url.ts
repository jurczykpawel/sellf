/**
 * The only form in which a page address leaves for analytics, ad platforms and the tracking log:
 * origin, path and campaign parameters. Order references, e-mails, names and tokens stay behind.
 */
import { CLICK_ID_TYPES } from '@/lib/attribution/normalize'

const CLICK_IDS: readonly string[] = CLICK_ID_TYPES

export function trackedUrl(url: string): string {
  try {
    const { origin, pathname, searchParams } = new URL(url)
    const kept = new URLSearchParams([...searchParams].filter(([name]) => name.startsWith('utm_') || CLICK_IDS.includes(name)))
    const query = kept.toString()
    return `${origin}${pathname}${query ? `?${query}` : ''}`
  } catch {
    return ''
  }
}
