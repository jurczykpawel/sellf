/**
 * The n8n templates sellers import (`n8n/*.json`), checked as data and by running their Code nodes
 * and expressions. The KSeF mirror is maintained and tested in the ksef-gateway repository.
 */
import { createHmac } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { currencyExponent } from '@/lib/currency/minor-units';
import type { RefundRequestListItem } from '@/lib/refunds/api-transform';

interface Node { name: string; type: string; typeVersion: number; parameters: Record<string, any>; [key: string]: unknown }
interface Template {
  nodes: Node[];
  connections: Record<string, { main: { node: string }[][] }>;
  settings: Record<string, unknown>;
}

const DIR = path.resolve(__dirname, '../../../../n8n');
const FILES = readdirSync(DIR).filter((f) => f.endsWith('.json') && !f.startsWith('sellf-ksef')).sort();
const load = (file: string): Template => JSON.parse(readFileSync(path.join(DIR, file), 'utf8'));
const has = (t: Template, name: string) => t.nodes.some((n) => n.name === name);
const node = (t: Template, name: string): Node => {
  const found = t.nodes.find((n) => n.name === name);
  if (!found) throw new Error(`no node "${name}"`);
  return found;
};
const next = (t: Template, name: string, output = 0) => (t.connections[name]?.main[output] ?? []).map((c) => c.node);
const WEBHOOK_FILES = FILES.filter((f) => has(load(f), 'Sellf Webhook'));
const config = (t: Template): Record<string, any> => Object.fromEntries(
  node(t, 'Configuration (EDIT ME)').parameters.assignments.assignments.map((a: any) => [a.name, a.value]),
);

const nodeRequire = createRequire(__filename);
/** The parts of n8n's expression and Code node globals the templates use. */
function scope(refs: Record<string, any>, input: any[]) {
  const $ = (name: string) => {
    if (!(name in refs)) throw new Error(`unexpected reference to "${name}"`);
    const item = { json: refs[name] };
    return { first: () => item, all: () => [item], item, isExecuted: refs[name] !== undefined };
  };
  return { $, $input: { first: () => input[0], all: () => input }, $json: input[0]?.json };
}
function runCode(t: Template, name: string, refs: Record<string, any> = {}, input: any[] = []): any[] {
  const s = scope(refs, input);
  return new Function('require', '$', '$input', '$json', node(t, name).parameters.jsCode)(nodeRequire, s.$, s.$input, s.$json);
}
/** Evaluate an n8n `={{ … }}` parameter. */
function evaluate(value: string, refs: Record<string, any> = {}, json: any = {}): string {
  const s = scope(refs, [{ json }]);
  return value.replace(/^=/, '').replace(/\{\{([\s\S]*?)\}\}/g, (_, code) =>
    new Function('$', '$json', `return (${code});`)(s.$, s.$json));
}

const SECRET = 'whsec_9f2c4a7b1e';
const PLACEHOLDER = 'paste-the-endpoint-signing-secret';
function delivery(body: object, secret = SECRET, ageSeconds = 10) {
  const raw = JSON.stringify(body);
  const t = Math.floor(Date.now() / 1000) - ageSeconds;
  const v1 = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  return {
    v1,
    item: { json: { headers: { 'x-sellf-signature': `t=${t},v1=${v1}` } }, binary: { data: { data: Buffer.from(raw).toString('base64') } } },
  };
}
const verify = (t: Template, secret: string, body: object = { id: 'd-1', event: 'purchase.completed' }) => {
  const sent = delivery(body, secret);
  const [out] = runCode(t, 'Verify Signature', { 'Configuration (EDIT ME)': { webhookSecret: secret } }, [sent.item]);
  return { ...out.json, sent };
};
const verifyBody = (t: Template, body: object) => verify(t, SECRET, body);

afterEach(() => vi.restoreAllMocks());

describe.each(WEBHOOK_FILES)('%s: only the endpoint signing secret opens the webhook', (file) => {
  const t = load(file);

  it.each([PLACEHOLDER, `  ${PLACEHOLDER} `, '   '])('refuses a request signed with the unusable secret %j and says what to paste', (secret) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(verify(t, secret).valid).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('paste the endpoint signing secret'));
    expect(next(t, 'Signature Valid?', 1)).toEqual(['Respond Unauthorized']);
    expect(node(t, 'Respond Unauthorized').parameters.options.responseCode).toBe(401);
  });

  it('accepts a request signed with the real secret 10 seconds ago', () => {
    expect(verify(t, SECRET).valid).toBe(true);
    expect(next(t, 'Signature Valid?', 0)).toEqual(['Respond OK']);
  });
});

describe('both languages of a template', () => {
  it.each(FILES.filter((f) => !f.endsWith('-PL.json')))('%s: the Polish copy differs only in the notes and the wording block', (file) => {
    const withoutWording = (n: Node) => (n.parameters.jsCode
      ? { ...n.parameters, jsCode: n.parameters.jsCode.replace(/^const WORDING = \{\n[\s\S]*?\n\};\n/, '') }
      : n.parameters);
    const logic = (name: string) => {
      const t = load(name);
      return {
        ...t, name: '',
        nodes: t.nodes.filter((n) => !n.type.endsWith('.stickyNote'))
          .map((n) => ({ ...n, notes: undefined, parameters: withoutWording(n) })),
      };
    };
    expect(logic(file.replace('.json', '-PL.json'))).toEqual(logic(file));
  });
});

describe.each(WEBHOOK_FILES)('%s: one delivery runs once', (file) => {
  const t = load(file);
  const key = (body: object) => {
    const verified = verifyBody(t, body);
    return { verified, value: evaluate(node(t, 'Skip Repeated Deliveries').parameters.dedupeValue, { 'Verify Signature': verified }) };
  };

  it('checks every delivery against earlier runs right after answering 200', () => {
    expect(next(t, 'Respond OK')).toEqual(['Skip Repeated Deliveries']);
    expect(next(t, 'Skip Repeated Deliveries')).toHaveLength(1);
    const skip = node(t, 'Skip Repeated Deliveries');
    expect(skip).toMatchObject({ type: 'n8n-nodes-base.removeDuplicates', typeVersion: 2 });
    expect(skip.parameters).toMatchObject({
      operation: 'removeItemsSeenInPreviousExecutions',
      logic: 'removeItemsWithAlreadySeenKeyValues',
      options: { scope: 'node' },
    });
  });

  it('keys on the signed delivery id, so a re-signed retry is the same delivery', () => {
    expect(key({ id: 'd-1' }).value).toBe('d-1');
    expect(key({ id: 'd-2' }).value).toBe('d-2');
  });

  it('keys a delivery without an id on the verified signature', () => {
    const { verified, value } = key({ event: 'test' });
    expect(value).toBe(verified.sent.v1);
  });
});

const HOSTILE = '<a href="x">O\'Neil & co</a>';
const ENCODED = '&lt;a href=&quot;x&quot;&gt;O&#39;Neil &amp; co&lt;/a&gt;';

describe.each(FILES.filter((f) => has(load(f), 'Append Sale Row')))('%s: the sales sheet keeps buyer data as text', (file) => {
  const t = load(file);
  const row = (data: object) => runCode(t, 'Format Row Data', {}, [{ json: { body: { timestamp: '2026-12-23T10:00:00Z', data } } }])[0].json;
  const order = (over: object = {}) => ({
    customer: { email: 'jan@example.com', firstName: 'Jan', lastName: 'K' },
    product: { id: 'p-1', name: 'Course' },
    order: { amount: 4950, currency: 'PLN', sessionId: 'cs_1', paymentIntentId: 'pi_1', isGuest: true },
    ...over,
  });

  it.each(['=', '+', '-', '@', '\t', '\r'])('marks a value starting with %j as text', (first) => {
    const value = `${first}HYPERLINK("https://x","y")`;
    const out = row(order({
      customer: { email: value, firstName: value },
      product: { id: 'p-1', name: value },
      bumpProduct: { name: value },
      order: { ...order().order, couponId: value },
    }));
    for (const field of ['email', 'name', 'product', 'bump', 'coupon']) expect(out[field]).toBe(`'${value}`);
  });

  it('leaves ordinary values, the empty-value dash, numbers and dates as they are', () => {
    expect(row(order())).toMatchObject({ email: 'jan@example.com', name: 'Jan K', product: 'Course', bump: '-', coupon: '-', amount: 49.5, date: '2026-12-23' });
    expect(node(t, 'Append Sale Row').parameters.options.cellFormat).toBe('USER_ENTERED');
  });

  it('gives bank transfer orders, which have no Stripe session, no key that could match an earlier row', () => {
    const transfer = { amount: 100, currency: 'PLN', paymentIntentId: null, orderId: 'o-2' };
    expect(row(order({ order: transfer })).stripe_session).toBeUndefined();
  });
});

describe.each(FILES.filter((f) => has(load(f), 'Send Thank-you Email')))('%s: the thank-you email shows buyer data as text', (file) => {
  const t = load(file);

  it('encodes the first name, product name and currency', () => {
    const refs = { 'Extract Purchase Data': { firstName: HOSTILE, productName: HOSTILE, currency: HOSTILE, amount: 49.5 } };
    const html = evaluate(node(t, 'Send Thank-you Email').parameters.html, refs);
    expect(html.split(ENCODED)).toHaveLength(4);
    expect(html).not.toContain('<a href');
    expect(html).toContain('<p>Hi ');
    expect(html).toContain('49.5');
  });
});

const TELEGRAM = FILES.filter((f) => load(f).nodes.some((n) => n.type === 'n8n-nodes-base.telegram'));
const format = (t: Template, data: Record<string, any>) => {
  if (has(t, 'Format Alert')) return runCode(t, 'Format Alert', {}, [{ json: data }]);
  if (has(t, 'Format Report')) return runCode(t, 'Format Report', { 'Get Dashboard Stats': data.stats, 'Get Top Products': data.top }, []);
  return runCode(t, 'Check for Failures', { 'Configuration (EDIT ME)': { sellfUrl: 'https://shop.example/' } }, data.logs.map((json: object) => ({ json })));
};
const textOf = (t: Template, out: any[]) =>
  evaluate(t.nodes.find((n) => n.type === 'n8n-nodes-base.telegram')!.parameters.text, {}, out[0].json);

describe.each(TELEGRAM)('%s: Telegram shows API values as text', (file) => {
  const t = load(file);
  const hostile = {
    data: [{ customer_email: HOSTILE, product_name: HOSTILE, amount: 100, currency: 'pln' }],
    stats: { data: { revenue: { today: HOSTILE } } },
    top: { data: { products: [{ name: HOSTILE, revenue: 1 }] } },
    logs: [{ id: 'l-1', endpoint_id: HOSTILE, event_type: HOSTILE, created_at: HOSTILE }],
  };

  it('sends HTML with every value encoded', () => {
    for (const n of t.nodes.filter((x) => x.type === 'n8n-nodes-base.telegram')) {
      expect(n.parameters.additionalFields.parse_mode).toBe('HTML');
    }
    const text = textOf(t, format(t, hostile));
    expect(text).toContain(ENCODED);
    expect(text).toContain('<b>');
    expect(text).not.toContain('<a href');
  });
});

describe('daily sales report', () => {
  type Revenue = Record<string, number>;
  const product = (name: string, revenue: Revenue) => ({
    name, revenue: Object.values(revenue).reduce((a, b) => a + b, 0),
    by_currency: Object.fromEntries(Object.entries(revenue).map(([c, r]) => [c, { revenue: r, count: 1 }])),
  });
  const report = (file: string, products: ReturnType<typeof product>[], orders = products.length) => {
    vi.useFakeTimers({ now: new Date('2026-12-29T09:00:00Z') });
    const t = load(file);
    const stats = { data: {
      revenue: { today: products.reduce((sum, p) => sum + p.revenue, 0) }, transactions: { today: orders },
      users: { with_access: 4 }, products: { active: 2 }, refunds: { pending_count: 0 },
    } };
    // Intl separates the amount and the symbol with a no-break space.
    return textOf(t, format(t, { stats, top: { data: { products } } })).replace(/[\u00a0\u202f]/g, ' ');
  };
  const EN = 'sellf-daily-sales-report.json';
  const PL = 'sellf-daily-sales-report-PL.json';
  afterEach(() => { vi.useRealTimers(); });

  it('writes the Polish message with amounts in the currency', () => {
    expect(report(PL, [product('Plan treningowy dla biegaczy', { PLN: 14700 }), product('Rozgrzewka przed biegiem', { PLN: 2900 })], 4)).toBe([
      '📊 <b>Raport sprzedaży Sellf</b>', '📅 2026-12-29', '',
      '💰 Przychód dziś: <b>176,00 zł</b>', '🛒 Zamówienia dziś: <b>4</b>', '👥 Osoby z dostępem: <b>4</b>',
      '📦 Aktywne produkty: <b>2</b>', '↩️ Prośby o zwrot: <b>0</b>', '',
      '🏆 <b>Najlepsze produkty (dziś):</b>',
      '  1. Plan treningowy dla biegaczy - 147,00 zł', '  2. Rozgrzewka przed biegiem - 29,00 zł',
    ].join('\n'));
  });

  it('writes the English message with amounts in the currency', () => {
    expect(report(EN, [product('Running plan', { USD: 5700 }), product('Warm-up', { USD: 900 })])).toBe([
      '📊 <b>Sellf Daily Report</b>', '📅 2026-12-29', '',
      '💰 Revenue today: <b>$66.00</b>', '🛒 Orders today: <b>2</b>', '👥 Users with access: <b>4</b>',
      '📦 Active products: <b>2</b>', '↩️ Pending refunds: <b>0</b>', '',
      '🏆 <b>Top products (today):</b>', '  1. Running plan - $57.00', '  2. Warm-up - $9.00',
    ].join('\n'));
  });

  it('keeps two currencies of one day apart', () => {
    const text = report(PL, [product('Plan', { PLN: 14700, EUR: 4000 }), product('Rozgrzewka', { PLN: 2900 })]);
    expect(text).toContain('Przychód dziś: <b>176,00 zł + 40,00 €</b>');
    expect(text).toContain('1. Plan - 147,00 zł + 40,00 €');
  });

  it('says that a day had no sales', () => {
    expect(report(PL, [])).toMatch(/Przychód dziś: <b>0<\/b>[\s\S]*Brak sprzedaży$/);
    expect(report(EN, [])).toMatch(/Revenue today: <b>0<\/b>[\s\S]*No sales yet$/);
  });

  it('counts revenue from every product and lists five', () => {
    const text = report(EN, Array.from({ length: 7 }, (_, i) => product(`P${i + 1}`, { USD: 1000 })));
    expect(text).toContain('Revenue today: <b>$70.00</b>');
    expect(text).toContain('5. P5');
    expect(text).not.toContain('P6');
    for (const file of [EN, PL]) expect(node(load(file), 'Get Top Products').parameters.url).toContain('limit=50');
  });

  it('reads minor units the way Sellf stores them', () => {
    expect(report(EN, [product('Plan', { JPY: 1200 })])).toContain('Revenue today: <b>¥1,200</b>');
    const code = node(load(EN), 'Format Report').parameters.jsCode as string;
    const listed = /ZERO_DECIMAL = '([A-Z ]+)'/.exec(code)?.[1].split(' ') ?? [];
    expect(listed).toEqual(Intl.supportedValuesOf('currency').filter((c) => currencyExponent(c) === 0));
  });
});

describe.each(FILES.filter((f) => has(load(f), 'Format Alert')))('%s: refund request list', (file) => {
  const t = load(file);
  const alert = (count: number, email = 'jan_kowalski@example.com', product = 'Course') => format(t, {
    data: Array.from({ length: count }, () => ({ customer_email: email, product_name: product, requested_amount: 100, currency: 'pln' } satisfies Partial<RefundRequestListItem>)),
  })[0].json.message as string;

  it('shows an address with an underscore in full', () => {
    expect(alert(1)).toContain('jan_kowalski@example.com');
  });

  it('writes in the language of the template and keeps whole amounts of currencies without minor units', () => {
    const message = format(t, { data: [{ customer_email: 'a@b.pl', product_name: 'Course', requested_amount: 1200, currency: 'jpy' } satisfies Partial<RefundRequestListItem>] })[0].json.message;
    expect(message).toContain('(1200 JPY)');
    expect(alert(1)).toContain('(1 PLN)');
    expect(message).toContain(file.endsWith('-PL.json') ? 'Oczekujące prośby o zwrot: 1' : 'Pending refund requests: 1');
    expect(message).toContain(file.endsWith('-PL.json') ? 'Obsłuż je w panelu Sellf' : 'Handle them in the Sellf admin panel');
  });

  it('lists at most 20 requests and counts the rest', () => {
    const message = alert(25);
    expect(message.match(/jan_kowalski/g)).toHaveLength(20);
    expect(message).toContain('+5');
    expect(message).toContain('25');
  });

  it('stays under the Telegram limit of 4096 characters with long values', () => {
    const message = alert(30, `${'a'.repeat(64)}@${'b'.repeat(180)}.pl`, 'n'.repeat(250));
    expect(message.length).toBeLessThan(4000);
    expect(message).toMatch(/\+\d+/);
  });
});

describe.each(FILES.filter((f) => has(load(f), 'Create Win-back Coupon')))('%s: the win-back coupon is personal', (file) => {
  const t = load(file);
  const settings = config(t);
  const expired = () => runCode(t, 'Extract Expiry Data', {}, [{ json: { body: { data: { customer: { email: ' Ala@Example.com ' }, product: { id: '0b7a2c54-5f7e-4f0a-9d55-6a2b1b0f3c11', name: 'Course' } } } } }])[0].json;
  const request = (data: object) => JSON.parse(evaluate(node(t, 'Create Win-back Coupon').parameters.jsonBody, {
    'Extract Expiry Data': data, 'Configuration (EDIT ME)': settings,
  }));

  it('works for the buyer address only, once, for couponValidDays days (14 by default)', () => {
    expect(settings.couponValidDays).toBe(14);
    const body = request(expired());
    expect(body).toMatchObject({ allowed_emails: ['ala@example.com'], usage_limit_global: 1 });
    const days = (Date.parse(body.expires_at) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(13.99);
    expect(days).toBeLessThanOrEqual(14);
  });

  it('creates the code once per delivery, so retrying a step cannot mint a second coupon', () => {
    const data = expired();
    expect(data.couponCode).toMatch(/^BACK-[0-9A-F]{10}$/);
    expect(request(data).code).toBe(data.couponCode);
    expect(request(data).code).toBe(data.couponCode);
    expect(expired().couponCode).not.toBe(data.couponCode);
  });

  it('tells the buyer the last day', () => {
    const text = evaluate(node(t, 'Send Win-back Email').parameters.text,
      { 'Extract Expiry Data': expired(), 'Configuration (EDIT ME)': settings },
      { success: true, data: { code: 'BACK-1', expires_at: '2027-01-06T12:00:00+00:00' } });
    expect(text).toContain('2027-01-06');
  });
});

const STORED_KEYS = /^(apiKey|wfirmaApiToken|fakturowniaApiToken|listmonkUser|listmonkToken)$/;
const HEADER_AUTH_APIS = /\/api\/v1\/|\/api\/(subscribers|lists)|wfirma\.pl|_url/;

describe.each(FILES)('%s: keys stay out of the workflow data', (file) => {
  const t = load(file);

  it('keeps no API key in Configuration or in any expression', () => {
    expect(Object.keys(config(t)).filter((k) => STORED_KEYS.test(k))).toEqual([]);
    expect(readFileSync(path.join(DIR, file), 'utf8')).not.toMatch(/item\.json\.(apiKey|wfirmaApiToken|fakturowniaApiToken|listmonkUser|listmonkToken)|config\.(apiKey|fakturowniaApiToken)/);
  });

  it('sends API keys through a Header Auth credential', () => {
    const calls = t.nodes.filter((n) => n.type === 'n8n-nodes-base.httpRequest' && n.name !== 'Send to iFirma' && HEADER_AUTH_APIS.test(n.parameters.url));
    for (const call of calls) {
      expect(call.parameters, call.name).toMatchObject({ authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth' });
      expect(call.parameters.headerParameters?.parameters.map((h: any) => h.name) ?? []).not.toContain('Authorization');
    }
  });

  it('saves failed runs only, when Configuration or a Code node holds a secret', () => {
    if (!Object.keys(config(t)).some((k) => k === 'webhookSecret' || k === 'ifirmaApiKey')) return;
    expect(t.settings).toMatchObject({ saveDataSuccessExecution: 'none', saveDataErrorExecution: 'all' });
  });
});

describe.each(FILES.filter((f) => has(load(f), 'Log Error')))('%s: a rejected invoice stays visible', (file) => {
  it('ends the run as failed after logging the error', () => {
    const t = load(file);
    const [stop] = next(t, 'Log Error');
    expect(node(t, stop).type).toBe('n8n-nodes-base.stopAndError');
  });
});

describe.each(FILES.filter((f) => f.startsWith('sellf-purchase-invoice-delivery')))('%s: Retry sends what failed, and only that', (file) => {
  const t = load(file);

  it('sends the thank-you email first and the invoice on its own branch', () => {
    expect(next(t, 'Extract Purchase Data')).toEqual(['Send Thank-you Email', 'Needs Invoice?']);
    // n8n runs branches from the top of the canvas down.
    const y = (name: string) => (node(t, name).position as number[])[1];
    expect(y('Send Thank-you Email')).toBeLessThan(y('Needs Invoice?'));
    expect(next(t, 'Send Thank-you Email')).toEqual([]);
    expect(next(t, 'Needs Invoice?', 1)).toEqual([]);
    expect(next(t, 'Create Fakturownia Invoice')).toEqual(['Fail Rejected Invoice']);
  });

  it('fails the run on an accepted answer without an invoice', () => {
    const check = (invoice: object) => runCode(t, 'Fail Rejected Invoice', {}, [{ json: invoice }]);
    expect(() => check({ code: 'error', message: 'no number' })).toThrow(/no number/);
    expect(() => check({ id: 7 })).not.toThrow();
  });
});

const SENDS = ['Create Fakturownia Invoice', 'Send to wFirma', 'Send to iFirma'];
describe.each(FILES.filter((f) => SENDS.some((name) => has(load(f), name))))('%s: a refused invoice request', (file) => {
  it('fails at the node that sends it, so Retry sends it again', () => {
    const send = load(file).nodes.find((n) => SENDS.includes(n.name))!;
    expect(send.parameters.options.response?.response?.neverError ?? false).toBe(false);
    expect(send.onError).toBeUndefined();
  });
});

describe.each([['sellf-waitlist-collection', 'Extract Signup'], ['sellf-lead-nurture', 'Extract Lead']]
  .flatMap(([base, source]) => [[`${base}.json`, source], [`${base}-PL.json`, source]]))('%s: a signup Listmonk refused stays visible', (file, source) => {
  const t = load(file);
  const check = (statusCode: number) => runCode(t, 'Check Listmonk Response', {
    'Add to Listmonk': { statusCode, body: { message: 'permission denied' } },
    [source]: { email: 'ala@example.com' },
  });

  it('fails the run with the address to add', () => {
    expect(() => check(403)).toThrow(/ala@example\.com.*403.*permission denied/s);
    expect(() => check(500)).toThrow(/ala@example\.com/);
  });

  it('passes an added address and one already on the list', () => {
    expect(() => check(200)).not.toThrow();
    expect(() => check(409)).not.toThrow();
  });

  it('checks after the last step, so the follow-up email still goes out', () => {
    const last = has(t, 'Send Follow-up Email') ? 'Send Follow-up Email' : 'Add to Listmonk';
    expect(next(t, last)).toEqual(['Check Listmonk Response']);
  });
});

describe.each(FILES.filter((f) => f.startsWith('sellf-waitlist-collection')))('%s: the list confirms every address', (file) => {
  const t = load(file);
  const gate = (optin: string | undefined, allowSingleOptIn = false) => runCode(t, 'Require Double Opt-in', {
    'Get Listmonk List': { data: { optin } },
    'Configuration (EDIT ME)': { allowSingleOptIn, listmonkListId: 3 },
    'Extract Signup': { email: 'ala@example.com' },
  });

  it('reads the list with the subscriber credential before adding the signup', () => {
    expect(next(t, 'Extract Signup')).toEqual(['Get Listmonk List']);
    expect(next(t, 'Get Listmonk List')).toEqual(['Require Double Opt-in']);
    expect(next(t, 'Require Double Opt-in')).toEqual(['Add to Listmonk']);
    const list = node(t, 'Get Listmonk List').parameters;
    expect(list).toMatchObject({ method: 'GET', genericAuthType: 'httpHeaderAuth' });
    expect(evaluate(list.url, { 'Configuration (EDIT ME)': { listmonkUrl: 'https://l.example', listmonkListId: 3 } })).toContain('/api/lists/3');
    expect(config(t).allowSingleOptIn).toBe(false);
  });

  it.each(['single', undefined])('stops on a list with optin %s and says what to change', (optin) => {
    expect(() => gate(optin)).toThrow(/list 3.*double opt-in/i);
  });

  it('passes the signup on for a double opt-in list, or when the seller allows single opt-in', () => {
    expect(gate('double')[0].json.email).toBe('ala@example.com');
    expect(gate('single', true)[0].json.email).toBe('ala@example.com');
  });
});

describe.each(FILES.filter((f) => f.startsWith('sellf-failed-webhooks-monitor')))('%s: alerts on deliveries that failed for good', (file) => {
  const t = load(file);

  it('asks for permanently failed deliveries and leaves replaying to the panel', () => {
    expect(node(t, 'Get Failed Logs').parameters.url).toContain('status=permanently_failed');
    expect(t.nodes.filter((n) => n.type === 'n8n-nodes-base.httpRequest')).toHaveLength(1);
    expect(has(t, 'Split Log IDs') || has(t, 'Retry Failed Delivery')).toBe(false);
  });

  it('reports each delivery once, by log id, before grouping', () => {
    expect(next(t, 'Get Failed Logs')).toEqual(['Split Out Logs']);
    expect(node(t, 'Split Out Logs').parameters.fieldToSplitOut).toBe('data');
    expect(next(t, 'Split Out Logs')).toEqual(['Skip Reported Deliveries']);
    expect(node(t, 'Skip Reported Deliveries').parameters).toMatchObject({
      operation: 'removeItemsSeenInPreviousExecutions', dedupeValue: '={{ $json.id }}',
    });
    expect(next(t, 'Skip Reported Deliveries')).toEqual(['Check for Failures']);
    expect(next(t, 'Check for Failures')).toEqual(['Alert on Telegram']);
  });

  it('groups by endpoint and shows where to press Replay', () => {
    const out = runCode(t, 'Check for Failures', { 'Configuration (EDIT ME)': { sellfUrl: 'https://shop.example/' } },
      ['a', 'a', 'b'].map((endpoint_id, i) => ({ json: { id: `l-${i}`, endpoint_id, event_type: 'purchase.completed' } })));
    expect(out.map((o) => o.json.failedCount)).toEqual([2, 1]);
    expect(out[0].json.alertMessage).toContain('https://shop.example/dashboard/webhooks/deliveries');
    expect(out[0].json.alertMessage).toContain(file.endsWith('-PL.json') ? 'Powtórz: ' : 'Replay: ');
    expect(out[0].json.alertMessage).toContain(file.endsWith('-PL.json') ? 'Nieudane dostawy webhooka: 2' : 'Failed webhook deliveries: 2');
  });
});

describe.each(FILES.filter((f) => load(f).nodes.some((n) => n.type === 'n8n-nodes-base.emailSend')))('%s: emails have a body', (file) => {
  it('sends the field the node is told to read', () => {
    for (const mail of load(file).nodes.filter((n) => n.type === 'n8n-nodes-base.emailSend')) {
      // Without emailFormat the node sends HTML and ignores `text`.
      const format = mail.parameters.emailFormat ?? 'html';
      expect(mail.parameters[format], mail.name).toBeTruthy();
    }
  });
});
