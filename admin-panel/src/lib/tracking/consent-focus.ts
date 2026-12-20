/**
 * vanilla-cookieconsent wraps Tab inside its banner (a keydown handler on the banner element), so a
 * keyboard user who lands in it cannot reach the page. A capture-phase listener on the banner's root
 * stops Tab before that handler runs: Tab then follows the document order out of the banner. Other
 * keys (Enter, Space, Escape) still reach the library, and the banner stays keyboard reachable.
 * The "Manage preferences" window is a modal dialog (aria-modal): while it is open (the library sets
 * `show--preferences` on <html>) Tab is left to the library, which keeps focus inside it (W467v-2).
 */
export function releaseConsentTabTrap(root: HTMLElement): void {
  root.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    if (root.ownerDocument.documentElement.classList.contains('show--preferences')) return;
    event.stopPropagation();
  }, true);
}
