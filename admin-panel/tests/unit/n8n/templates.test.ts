/**
 * The n8n templates sellers import (`n8n/*.json`), checked as data and by running their Code nodes
 * and expressions. The KSeF mirror is maintained and tested in the ksef-gateway repository.
 */
import { createHmac } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
    return { first: () => item, item, isExecuted: refs[name] !== undefined };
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
  return value.replace(/^=/, '').replace(/\{\{([\s\S]*)\}\}/, (_, code) =>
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
  it.each(FILES.filter((f) => !f.endsWith('-PL.json')))('%s: the Polish copy differs only in the notes', (file) => {
    const logic = (name: string) => {
      const t = load(name);
      return { ...t, name: '', nodes: t.nodes.filter((n) => !n.type.endsWith('.stickyNote')).map(({ notes: _notes, ...n }) => n) };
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
