/**
 * vanilla-cookieconsent wraps Tab inside its banner (a keydown handler on the banner element), so a
 * keyboard user who lands in it cannot reach the page. A capture-phase listener on the banner's root
 * stops Tab before that handler runs: Tab then follows the document order out of the banner. Other
 * keys (Enter, Space, Escape) still reach the library, and the banner stays keyboard reachable.
 */
export function releaseConsentTabTrap(root: HTMLElement): void {
  root.addEventListener('keydown', event => {
    if (event.key === 'Tab') event.stopPropagation();
  }, true);
}
