/**
 * The seller pastes the code their consent system gave them. It is stored as a list of scripts
 * (`SnippetScript[]`), never as HTML, so rendering can only ever produce `<script>` elements.
 * Rules: only `<script>`, `src` over plain https, at most 5 scripts and 8 KB of inline code,
 * `async` forced on external scripts, attributes limited to the schema list.
 *
 * @see docs/agents/features/consent-providers.md
 */
import { detectAdapterFromSnippet, externalConsentSchema, type AdapterId, type ExternalConsentSettings, type SnippetScript } from './settings';

export const MAX_SNIPPET_SCRIPTS = 5;
export const MAX_INLINE_BYTES = 8192;
const ALLOWED_ATTR = /^(?:id|type|async|defer|crossorigin|referrerpolicy|charset|data-[a-z0-9_-]+)$/;
const DROPPED_ATTRS = new Set(['nonce', 'src']);
const ATTR = /^\s+([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/;

type Parsed = { ok: true; scripts: SnippetScript[]; detected: AdapterId | null } | { ok: false; error: string };

function httpsSource(src: string): string | null {
  try {
    const url = new URL(src);
    return url.protocol === 'https:' && !url.username && !url.password && src.startsWith('https://') ? url.href : null;
  } catch {
    return null;
  }
}

/** Same rules for pasted and listed scripts: https only, async on external ones, a total inline budget. */
function checkScripts(scripts: SnippetScript[]): Parsed {
  if (scripts.length > MAX_SNIPPET_SCRIPTS) return { ok: false, error: `At most ${MAX_SNIPPET_SCRIPTS} scripts are allowed` };
  let inlineBytes = 0;
  const out: SnippetScript[] = [];
  for (const script of scripts) {
    if (script.src && script.inline) return { ok: false, error: 'A script has both an address (src) and inline code' };
    const bad = Object.keys(script.attrs).find(name => !ALLOWED_ATTR.test(name));
    if (bad) return { ok: false, error: `Attribute "${bad}" is not allowed on a banner script` };
    if (script.src) {
      const src = httpsSource(script.src);
      if (!src) return { ok: false, error: 'Script addresses must use https://' };
      out.push({ src, attrs: { ...script.attrs, async: '' } });
    } else if (script.inline) {
      inlineBytes += new TextEncoder().encode(script.inline).length;
      out.push({ attrs: script.attrs, inline: script.inline });
    }
  }
  if (inlineBytes > MAX_INLINE_BYTES) return { ok: false, error: 'Inline code is limited to 8 KB in total' };
  return { ok: true, scripts: out, detected: detectAdapterFromSnippet(out) };
}

/** Parses pasted banner code; refuses anything but `<script>` elements, HTML comments and whitespace. */
export function parseConsentSnippet(html: string): Parsed {
  const scripts: SnippetScript[] = [];
  let rest = html;
  for (;;) {
    rest = rest.replace(/^(?:\s+|<!--[\s\S]*?-->)+/, '');
    if (!rest) break;
    const open = /^<script\b/i.exec(rest);
    if (!open) {
      const tag = /^<\/?([a-z][a-z0-9-]*)/i.exec(rest);
      return { ok: false, error: tag ? `Only <script> elements are allowed (found <${tag[1].toLowerCase()}>)` : 'Only <script> elements are allowed' };
    }
    rest = rest.slice(open[0].length);
    const attrs: Record<string, string> = {};
    let src: string | undefined;
    for (let m = ATTR.exec(rest); m; m = ATTR.exec(rest)) {
      const name = m[1].toLowerCase();
      const value = m[2] ?? m[3] ?? m[4] ?? '';
      if (name === 'src') src = value;
      if (!DROPPED_ATTRS.has(name)) attrs[name] = value;
      rest = rest.slice(m[0].length);
    }
    const close = /^\s*>/.exec(rest);
    if (!close) return { ok: false, error: 'A <script> tag is malformed' };
    rest = rest.slice(close[0].length);
    const end = /<\/script\s*>/i.exec(rest);
    if (!end) return { ok: false, error: 'A <script> element is not closed' };
    const inline = rest.slice(0, end.index).trim();
    rest = rest.slice(end.index + end[0].length);
    if (src !== undefined && inline) return { ok: false, error: 'A script has both an address (src) and inline code' };
    if (src === undefined && !inline) continue;
    scripts.push(src !== undefined ? { src, attrs } : { attrs, inline });
  }
  return checkScripts(scripts);
}

type Prepared = { ok: true; value: ExternalConsentSettings; detected: AdapterId | null } | { ok: false; errors: string[] };

/** Validates external consent settings from the panel or the API; `snippet` may be pasted code or a script list. */
export function prepareExternalConsent(raw: unknown): Prepared {
  let input = raw;
  if (raw && typeof raw === 'object' && typeof (raw as { snippet?: unknown }).snippet === 'string') {
    const pasted = parseConsentSnippet((raw as { snippet: string }).snippet);
    if (!pasted.ok) return { ok: false, errors: [pasted.error] };
    input = { ...raw, snippet: pasted.scripts };
  }
  const parsed = externalConsentSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map(issue => `${issue.path.join('.') || 'external_consent'}: ${issue.message}`) };
  const checked = checkScripts(parsed.data.snippet);
  if (!checked.ok) return { ok: false, errors: [checked.error] };
  return { ok: true, value: { ...parsed.data, snippet: checked.scripts }, detected: checked.detected };
}
