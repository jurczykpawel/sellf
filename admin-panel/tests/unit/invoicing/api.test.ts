import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { ApiAuthError } from '@/lib/api';
import { POST } from '@/app/api/v1/payments/[id]/invoice/route';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), config: vi.fn(), issue: vi.fn(), audit: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), authenticate: mocks.auth }));
vi.mock('@/lib/invoicing/config', () => ({ readInvoiceConfig: mocks.config,
  configuredProvider: () => ({ findByExternalKey: async () => null, issue: mocks.issue }) }));
vi.mock('@/lib/invoicing/input', () => ({ buildInvoiceInput: () => ({}) }));
vi.mock('@/lib/audit/audit-entry', () => ({ recordAuditEntry: mocks.audit }));

function setup(status?: string, scope = 'payments:write') {
  vi.clearAllMocks();
  const id = randomUUID(), key = randomUUID(), actor = randomUUID(), auditId = randomUUID();
  const invoice = { number: randomUUID(), viewUrl: 'https://invoice.invalid/view' };
  const tx = status === 'missing' ? null : { status: 'completed', payment_provider: 'bank_transfer', order_number: id };
  let saved: object | null = status ? { status, updated_at: new Date().toISOString() } : null;
  const supabase = { from: (table: string) => ({
    select() { return this; }, eq() { return this; }, single: () => ({ data: tx }),
    maybeSingle: () => ({ data: table === 'invoices' ? saved : table === 'payment_transactions' ? tx : {} }), data: [{}],
    insert: () => ({}), update(row: object) { saved = row; return this; },
  }) };
  mocks.auth.mockImplementation((_: NextRequest, scopes: string[]) => {
    if (!scopes.every(s => s === scope)) throw new ApiAuthError('FORBIDDEN', 'Missing scope');
    return { supabase, admin: { userId: actor }, method: 'api_key', apiKey: { id: key } };
  });
  mocks.audit.mockResolvedValue({ ok: true, id: auditId });
  mocks.config.mockResolvedValue({ provider: 'fakturownia' });
  mocks.issue.mockResolvedValue({ success: true, ...invoice });
  const call = (payment = id) => POST(new NextRequest('http://localhost/api/v1/payments/' + payment + '/invoice', { method: 'POST' }), { params: Promise.resolve({ id: payment }) });
  return { call, invoice, key, actor, id, auditId };
}

it('issues once for a paid transfer and returns the saved document on retry', async () => {
  const { call, invoice, actor, key, id } = setup();
  for (const response of [await call(), await call()]) {
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { number: invoice.number, view_url: invoice.viewUrl } });
  }
  expect(mocks.issue).toHaveBeenCalledTimes(1);
  expect(mocks.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ performed_by: actor,
    new_values: { transaction_id: id, api_key_id: key, action: 'issue_requested' } }));
});
it('rejects a read key before audit', async () => {
  expect((await setup(undefined, 'payments:read').call()).status).toBe(403);
  expect(mocks.audit).not.toHaveBeenCalled();
  expect(mocks.issue).not.toHaveBeenCalled();
});
it('requires a valid existing payment', async () => {
  const { call } = setup('missing');
  expect((await call('bad')).status).toBe(400);
  expect((await call()).status).toBe(404);
});
it('stops on refused audit', async () => {
  const { call } = setup();
  mocks.audit.mockResolvedValueOnce({ ok: false });
  expect((await call()).status).toBe(500);
  expect(mocks.issue).not.toHaveBeenCalled();
});
it('reports a missing provider and links the failed request', async () => {
  const { call, key, auditId, id } = setup();
  mocks.config.mockResolvedValue({ provider: 'none' });
  expect((await call()).status).toBe(503);
  expect(mocks.audit).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
    new_values: { transaction_id: id, api_key_id: key, action: 'issue_failed', request_audit_id: auditId } }));
  expect(mocks.issue).not.toHaveBeenCalled();
});
it('reports an active claim', async () => {
  expect((await setup('issuing').call()).status).toBe(409);
  expect(mocks.issue).not.toHaveBeenCalled();
});
