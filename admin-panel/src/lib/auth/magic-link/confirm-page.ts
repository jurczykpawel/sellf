import { createTranslator } from 'next-intl';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

export const CONFIRM_FIELDS = ['token_hash', 'type', 'redirect_to', 'locale'] as const;

const STYLE = `<style>
:root{color-scheme:light dark;--bg:#ffffff;--fg:#0f172a;--muted:#334155;--btn:#3730a3;--btntext:#ffffff;--focus:#3730a3}
@media (prefers-color-scheme:dark){:root{--bg:#0f172a;--fg:#f1f5f9;--muted:#cbd5e1;--btn:#c7d2fe;--btntext:#1e1b4b;--focus:#c7d2fe}}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;background:var(--bg);color:var(--fg)}
main{max-width:24rem;padding:2rem;text-align:center}
p{color:var(--muted);line-height:1.5}
button{margin-top:1rem;padding:.8rem 2rem;border:0;border-radius:.5rem;background:var(--btn);color:var(--btntext);font-size:1rem;font-weight:600;cursor:pointer}
button:active{transform:translateY(1px)}
button:focus-visible{outline:3px solid var(--focus);outline-offset:3px}
button:disabled{cursor:progress;opacity:.8}
.hint{font-size:.875rem;margin:.75rem 0 0}
a{color:var(--btn);font-weight:600}
a:focus-visible{outline:3px solid var(--focus);outline-offset:3px}
.account{font-size:.9375rem;color:var(--fg);overflow-wrap:anywhere}
</style>`;

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&#39;');

/**
 * The page a link opens when it is not bound to the browser (a mail scanner, another device): one
 * button that POSTs the token. No refresh, onload or auto-submit, so a scanner that runs JavaScript
 * still leaves the one-time token unused. The one optional script (only with the CSP nonce) listens
 * to the form's `submit` event and nothing else: it greys the button, it never submits or navigates.
 * Theme: the shop's default is the visitor's system theme, so the page follows prefers-color-scheme.
 * `signedInAs`: the browser is signed in to another account (or one the link may not belong to); the
 * page names it and `linkEmail` (the link's account, when readable), so the press that switches
 * accounts is not a surprise and a stranger's link is recognisable (W467v-3, W467d). Without a session
 * the page names `linkEmail` alone, which the caller passes masked.
 */
export function renderConfirmPage(locale: 'en' | 'pl', fields: Partial<Record<(typeof CONFIRM_FIELDS)[number], string>>, nonce?: string, signedInAs?: string, linkEmail?: string): Response {
  const t = createTranslator({ locale, messages: (locale === 'pl' ? pl : en).auth.emailLinkConfirm });
  const hidden = CONFIRM_FIELDS.filter(name => fields[name] !== undefined)
    .map(name => `<input type="hidden" name="${name}" value="${escapeHtml(fields[name]!)}">`).join('\n');
  // next-intl serves English without a prefix, so a /en action would be redirected and lose the POST.
  const action = locale === 'pl' ? '/pl/auth/callback' : '/auth/callback';
  // Only listens to `submit` (a click the visitor made): sets disabled + text. Never submits, navigates or times anything.
  const script = nonce
    ? `\n<script nonce="${escapeHtml(nonce)}">document.querySelector('form').addEventListener('submit',function(){var b=this.querySelector('button');b.textContent=${JSON.stringify(t('pending')).replace(/</g, '\\u003c')};b.setAttribute('disabled','');});</script>`
    : '';
  const note = signedInAs
    ? linkEmail ? t('signedInAsSwitch', { email: signedInAs, linkEmail }) : t('signedInAs', { email: signedInAs })
    : linkEmail ? t('linkAccount', { linkEmail }) : '';
  return htmlPage(locale, t('title'), `<h1>${escapeHtml(t('title'))}</h1>
<p>${escapeHtml(t('description'))}</p>${note ? `\n<p class="account">${escapeHtml(note)}</p>` : ''}
<form method="post" action="${action}">
${hidden}
<button type="submit">${escapeHtml(t('button'))}</button>
<p class="hint">${escapeHtml(t('hint'))}</p>
</form>
`, script);
}

/**
 * The answer to a successful button press. A redirect would still be the form's navigation, which CSP
 * `form-action 'self'` stops as soon as it leaves the shop; a refresh starts a new one.
 */
export function renderContinuePage(locale: 'en' | 'pl', url: string): Response {
  const t = createTranslator({ locale, messages: (locale === 'pl' ? pl : en).auth.emailLinkConfirm });
  return htmlPage(locale, t('signedInTitle'), `<h1>${escapeHtml(t('signedInTitle'))}</h1>
<p><a href="${escapeHtml(url)}">${escapeHtml(t('continue'))}</a></p>
`, '', `\n<meta http-equiv="refresh" content="0;url=${escapeHtml(url)}">`);
}

/** Shown after the first of the two confirmations of an address change. */
export function renderChangePendingPage(locale: 'en' | 'pl'): Response {
  const t = createTranslator({ locale, messages: (locale === 'pl' ? pl : en).auth.emailLinkConfirm });
  return htmlPage(locale, t('changePendingTitle'), `<h1>${escapeHtml(t('changePendingTitle'))}</h1>
<p>${escapeHtml(t('changePendingDescription'))}</p>
`);
}

function htmlPage(locale: 'en' | 'pl', title: string, main: string, script = '', head = ''): Response {
  const html = `<!DOCTYPE html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">${head}
<title>${escapeHtml(title)}</title>
${STYLE}
</head>
<body>
<main>
${main}</main>${script}
</body>
</html>`;
  // No referrer policy of its own (next.config.ts sets the site's): under `no-referrer` the form
  // POST would carry `Origin: null` and the same-origin check in the callback would refuse it.
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
