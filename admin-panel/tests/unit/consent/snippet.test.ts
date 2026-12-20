/** The pasted banner code becomes a list of scripts; anything else is refused with a reason the seller can act on. */
import { describe, expect, it } from 'vitest';
import { parseConsentSnippet, prepareExternalConsent } from '@/lib/consent/external/snippet';

const COOKIEBOT = '<script id="Cookiebot" src="https://consent.cookiebot.com/uc.js" data-cbid="00000000-1111-2222-3333-444444444444" data-blockingmode="auto" type="text/javascript"></script>';
const ONETRUST = `<!-- OneTrust Cookies Consent Notice start -->
<script src="https://cdn.cookielaw.org/scripttemplates/otSDKStub.js" type="text/javascript" charset="UTF-8" data-domain-script="abc-123"></script>
<script type="text/javascript">
function OptanonWrapper() { }
</script>
<!-- OneTrust Cookies Consent Notice end -->`;

function ok(html: string) {
  const result = parseConsentSnippet(html);
  if (!result.ok) throw new Error(`expected ok, got: ${result.error}`);
  return result;
}
function refused(html: string) {
  const result = parseConsentSnippet(html);
  if (result.ok) throw new Error('expected a refusal');
  return result.error;
}

describe('parseConsentSnippet', () => {
  it('keeps a Cookiebot tag as one script with its data attributes, loaded async, and names the system', () => {
    const { scripts, detected } = ok(COOKIEBOT);
    expect(scripts).toEqual([{
      src: 'https://consent.cookiebot.com/uc.js',
      attrs: { id: 'Cookiebot', 'data-cbid': '00000000-1111-2222-3333-444444444444', 'data-blockingmode': 'auto', type: 'text/javascript', async: '' },
    }]);
    expect(detected).toBe('cookiebot');
  });

  it('keeps an external and an inline script, skipping HTML comments and whitespace', () => {
    const { scripts, detected } = ok(ONETRUST);
    expect(scripts).toHaveLength(2);
    expect(scripts[0]).toMatchObject({ src: 'https://cdn.cookielaw.org/scripttemplates/otSDKStub.js', attrs: { charset: 'UTF-8', 'data-domain-script': 'abc-123', async: '' } });
    expect(scripts[1]).toEqual({ attrs: { type: 'text/javascript' }, inline: 'function OptanonWrapper() { }' });
    expect(detected).toBe('onetrust');
  });

  it('accepts single-quoted, unquoted and bare attributes in any letter case', () => {
    const { scripts } = ok("<SCRIPT src='https://cdn-cookieyes.com/client_data/x/script.js' id=cookieyes defer></SCRIPT>");
    expect(scripts[0]).toEqual({ src: 'https://cdn-cookieyes.com/client_data/x/script.js', attrs: { id: 'cookieyes', defer: '', async: '' } });
  });

  it('treats empty code as no scripts', () => {
    expect(ok('  \n ').scripts).toEqual([]);
    expect(ok('').detected).toBeNull();
  });

  it('drops a nonce: Sellf sets its own on every request', () => {
    expect(ok('<script nonce="abc" src="https://consent.cookiebot.com/uc.js"></script>').scripts[0].attrs).not.toHaveProperty('nonce');
  });

  it.each([
    ['<iframe src="https://example.org"></iframe>', '<iframe>'],
    ['<style>body{}</style>', '<style>'],
    ['<link rel="stylesheet" href="https://example.org/a.css">', '<link>'],
    [`${COOKIEBOT}<noscript><img src="x"></noscript>`, '<noscript>'],
  ])('refuses other elements: %s', (html, tag) => {
    expect(refused(html)).toContain(tag);
  });

  it.each([
    '<script src="http://consent.cookiebot.com/uc.js"></script>',
    '<script src="javascript:alert(1)"></script>',
    '<script src="//consent.cookiebot.com/uc.js"></script>',
    `<script src="https://user:${'pass'}@consent.cookiebot.com/uc.js"></script>`,
  ])('refuses a script address that is not plain https: %s', (html) => {
    expect(refused(html)).toMatch(/https/);
  });

  it('refuses event handler and unknown attributes by name', () => {
    expect(refused('<script src="https://consent.cookiebot.com/uc.js" onload="x()"></script>')).toContain('onload');
    expect(refused('<script src="https://consent.cookiebot.com/uc.js" integrity="sha384-x"></script>')).toContain('integrity');
  });

  it('refuses text outside scripts and an unclosed script', () => {
    expect(refused(`hello ${COOKIEBOT}`)).toMatch(/only <script>/i);
    expect(refused('<script src="https://consent.cookiebot.com/uc.js">')).toMatch(/not closed/i);
  });

  it('refuses a script with both an address and inline code', () => {
    expect(refused('<script src="https://consent.cookiebot.com/uc.js">var a = 1;</script>')).toMatch(/both/i);
  });

  it('allows at most 5 scripts', () => {
    expect(ok(COOKIEBOT.repeat(5)).scripts).toHaveLength(5);
    expect(refused(COOKIEBOT.repeat(6))).toMatch(/5/);
  });

  it('allows at most 8 KB of inline code in total (UTF-8 bytes)', () => {
    const half = 'a'.repeat(4096);
    expect(ok(`<script>${half}</script><script>${half}</script>`).scripts).toHaveLength(2);
    expect(refused(`<script>${half}</script><script>${half}b</script>`)).toMatch(/8 KB/);
    expect(refused(`<script>${'ą'.repeat(4097)}</script>`)).toMatch(/8 KB/);
  });
});

describe('prepareExternalConsent', () => {
  it('turns pasted code into scripts and reports the detected system', () => {
    const result = prepareExternalConsent({ adapter: 'auto', snippet: COOKIEBOT });
    expect(result).toEqual({ ok: true, value: { adapter: 'auto', snippet: [expect.objectContaining({ src: 'https://consent.cookiebot.com/uc.js' })] }, detected: 'cookiebot' });
  });

  it('applies the same rules to a script list sent back as read (async forced, inline budget)', () => {
    const listed = prepareExternalConsent({ adapter: 'cookiebot', snippet: [{ src: 'https://consent.cookiebot.com/uc.js', attrs: { 'data-cbid': 'x' } }] });
    expect(listed.ok && listed.value.snippet[0].attrs).toEqual({ 'data-cbid': 'x', async: '' });
    const big = prepareExternalConsent({ adapter: 'custom', snippet: [{ attrs: {}, inline: 'a'.repeat(5000) }, { attrs: {}, inline: 'a'.repeat(5000) }] });
    expect(big.ok).toBe(false);
  });

  it('refuses listed inline code that would close its script element, in any letter case', () => {
    for (const inline of ['a()</script><form action="https://evil.example">', 'x</SCRIPT >', 'y</ScRiPt']) {
      const result = prepareExternalConsent({ adapter: 'custom', snippet: [{ attrs: {}, inline }] });
      expect(result.ok, inline).toBe(false);
      expect(!result.ok && result.errors.join(' ')).toContain('</script>');
    }
    expect(prepareExternalConsent({ adapter: 'custom', snippet: [{ attrs: {}, inline: 'var s = "<" + "/script>";' }] }).ok).toBe(true);
  });

  it('refuses settings outside the schema and reports the pasted-code reason', () => {
    expect(prepareExternalConsent({ adapter: 'nope', snippet: [] }).ok).toBe(false);
    expect(prepareExternalConsent({ adapter: 'auto', snippet: [], extra: 1 }).ok).toBe(false);
    expect(prepareExternalConsent(null).ok).toBe(false);
    const pasted = prepareExternalConsent({ adapter: 'auto', snippet: '<iframe></iframe>' });
    expect(!pasted.ok && pasted.errors.join(' ')).toContain('<iframe>');
  });
});
