import { createTranslator } from 'next-intl';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

export const CONFIRM_FIELDS = ['token_hash', 'type', 'redirect_to', 'locale'] as const;

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&#39;');

/**
 * The page a link opens when it is not bound to the browser (a mail scanner, another device): one
 * button that POSTs the token. No script, refresh or auto-submit, so a scanner that runs JavaScript
 * still leaves the one-time token unused.
 */
export function renderConfirmPage(locale: 'en' | 'pl', fields: Partial<Record<(typeof CONFIRM_FIELDS)[number], string>>): Response {
  const t = createTranslator({ locale, messages: (locale === 'pl' ? pl : en).auth.emailLinkConfirm });
  const hidden = CONFIRM_FIELDS.filter(name => fields[name] !== undefined)
    .map(name => `<input type="hidden" name="${name}" value="${escapeHtml(fields[name]!)}">`).join('\n');
  // next-intl serves English without a prefix, so a /en action would be redirected and lose the POST.
  const action = locale === 'pl' ? '/pl/auth/callback' : '/auth/callback';
  const html = `<!DOCTYPE html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(t('title'))}</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0}
main{max-width:24rem;padding:2rem;text-align:center}
p{color:#94a3b8;line-height:1.5}
button{margin-top:1rem;padding:.8rem 2rem;border:0;border-radius:.5rem;background:#4f46e5;color:#fff;font-size:1rem;font-weight:600;cursor:pointer}
</style>
</head>
<body>
<main>
<h1>${escapeHtml(t('title'))}</h1>
<p>${escapeHtml(t('description'))}</p>
<form method="post" action="${action}">
${hidden}
<button type="submit">${escapeHtml(t('button'))}</button>
</form>
</main>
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
