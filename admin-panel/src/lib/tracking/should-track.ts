/**
 * Pure path predicates shared by the client tracking layer.
 *
 * Kept React-free so the routing logic that decides whether analytics may fire
 * is unit-testable without rendering a client component.
 */

/** The panel (self-traffic, admin actions) and order pages (the address opens the order). */
const UNTRACKED_SECTIONS = ['dashboard', 'admin', 'order'];

/** True where no tracking tool may load or fire. Compares the first path segment, after an optional locale. */
export function isUntrackedPath(pathname: string | null | undefined): boolean {
  const [first = ''] = (pathname ?? '').replace(/^\/(en|pl)(?=\/|$)/, '').split('/').filter(Boolean)
  return UNTRACKED_SECTIONS.includes(first)
}
