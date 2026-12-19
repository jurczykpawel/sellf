/**
 * Helper functions for Mailpit API
 * Mailpit is the email testing service used by Supabase local development
 */

import { getTestStackServiceUrl } from './database-container';

/** MAILPIT_URL wins; otherwise the Mailpit of the stack behind SUPABASE_URL, then the default port. */
function resolveMailpitUrl(): string {
  if (process.env.MAILPIT_URL) return process.env.MAILPIT_URL;
  try {
    return getTestStackServiceUrl('inbucket', 8025);
  } catch {
    return 'http://127.0.0.1:54324';
  }
}
export const MAILPIT_URL = resolveMailpitUrl();

export interface MailpitMessage {
  ID: string;
  MessageID: string;
  From: { Name: string; Address: string };
  To: Array<{ Name: string; Address: string }>;
  Subject: string;
  Created: string;
  Text?: string;
  HTML?: string;
}

/**
 * Search for messages by recipient email
 */
export async function searchMessages(email: string): Promise<MailpitMessage[]> {
  const response = await fetch(`${MAILPIT_URL}/api/v1/search?query=to:${encodeURIComponent(email)}`);
  if (!response.ok) {
    throw new Error(`Mailpit search failed: ${response.statusText}`);
  }
  const data = await response.json();
  return data.messages || [];
}

/**
 * Get full message including body
 */
export async function getMessage(messageId: string): Promise<MailpitMessage> {
  const response = await fetch(`${MAILPIT_URL}/api/v1/message/${messageId}`);
  if (!response.ok) {
    throw new Error(`Mailpit get message failed: ${response.statusText}`);
  }
  return response.json();
}

/**
 * Extract magic link from email text
 */
export function extractMagicLink(emailText: string): string | null {
  // Read the delivered href verbatim (only decode HTML entities). In particular,
  // never reconstruct a callback from token_hash or repair a rejected redirect.
  const decoded = emailText.replace(/&amp;/g, '&').replace(/&#38;/g, '&');
  const links = decoded.match(/https?:\/\/[^\s"'<>]+/g) || [];
  return links.find(link => {
    return link.includes('token_hash=');
  }) || null;
}

/**
 * Wait for email to arrive and return it
 */
export async function waitForEmail(
  email: string,
  options: { timeout?: number; interval?: number } = {}
): Promise<MailpitMessage> {
  const timeout = options.timeout || 10000;
  const interval = options.interval || 1000;
  const startTime = Date.now();

  while (Date.now() - startTime < timeout) {
    const messages = await searchMessages(email);

    if (messages.length > 0) {
      // Get the latest message
      const latestMessageId = messages[0].ID;
      return getMessage(latestMessageId);
    }

    // Wait before next check
    await new Promise(resolve => setTimeout(resolve, interval));
  }

  throw new Error(`No email received for ${email} within ${timeout}ms`);
}

/**
 * Delete all messages (cleanup)
 */
export async function deleteAllMessages(): Promise<void> {
  await fetch(`${MAILPIT_URL}/api/v1/messages`, { method: 'DELETE' });
}

/** Text a reader sees in a mail's HTML: tags and styles removed, entities the auth mailer escapes (&nbsp;, &#43;) decoded. */
export const visibleMailText = (html: string): string => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&#43;/g, '+').replace(/\s+/g, ' ');

const CONFIRM_BUTTON = 'form[method="post"][action$="/auth/callback"] button[type="submit"]';

/**
 * Opens a mail link in a browser the way a buyer does: an unbound link (another device, a server
 * mail) shows a sign-in button, which the buyer presses; a link bound to this browser signs in alone.
 */
export async function openMagicLink(page: import('@playwright/test').Page, link: string): Promise<void> {
  await page.goto(link);
  const button = page.locator(CONFIRM_BUTTON);
  if (await button.count() === 0) return;
  await Promise.all([page.waitForURL(url => !url.pathname.endsWith('/auth/callback')), button.click()]);
}

/**
 * Follows a mail link without a browser: GET (through next-intl's own redirects to /auth/callback);
 * when the answer is the sign-in page, POST its form from the link's origin. Returns the redirect
 * that ends the sign-in (session cookies in `set-cookie`).
 */
export async function followMagicLink(link: string, init: { cookie?: string } = {}): Promise<Response> {
  const headers = init.cookie ? { cookie: init.cookie } : undefined;
  let url = new URL(link);
  for (let hop = 0; hop < 3; hop++) {
    const response = await fetch(url, { redirect: 'manual', headers });
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location && new URL(location, url).pathname.endsWith('/auth/callback')) {
      url = new URL(location, url);
      continue;
    }
    if (response.status !== 200 || !(response.headers.get('content-type') ?? '').includes('text/html')) return response;
    const html = await response.text();
    const fields = new URLSearchParams();
    for (const match of html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)) {
      fields.set(match[1], match[2].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'"));
    }
    const action = html.match(/<form method="post" action="([^"]+)"/)![1];
    return fetch(new URL(action, url.origin), {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: url.origin, ...headers },
      body: fields.toString(),
    });
  }
  throw new Error('Too many redirects before the sign-in page');
}

/** Same as followMagicLink for a Playwright request context (the buyer's browser cookies are kept in it). */
export async function followMagicLinkWith(
  request: import('@playwright/test').APIRequestContext, link: string, maxRedirects = 0,
): Promise<import('@playwright/test').APIResponse> {
  const first = await request.get(link, { maxRedirects: 0 });
  const html = first.status() === 200 && (first.headers()['content-type'] ?? '').includes('text/html') ? await first.text() : null;
  if (html === null) return first;
  const form: Record<string, string> = {};
  for (const match of html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)) {
    form[match[1]] = match[2].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'");
  }
  const origin = new URL(link).origin;
  return request.post(new URL(html.match(/<form method="post" action="([^"]+)"/)![1], origin).href, { form, headers: { origin }, maxRedirects });
}
