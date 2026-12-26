import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { POST as markPaid } from '@/app/api/v1/payments/[id]/mark-paid/route';
import { POST as cancel } from '@/app/api/v1/payments/[id]/cancel/route';
import { POST as invoiceIssued } from '@/app/api/v1/payments/[id]/invoice-issued/route';

vi.mock('@/lib/api', async original => ({
  ...await original<typeof import('@/lib/api')>(),
  authenticate: async () => ({ supabase: {}, admin: { userId: crypto.randomUUID() } }),
}));

const paidAt = '2026-01-01T00:00:00Z';
it.each([
  [markPaid, { amount: 10 }, 'paidAt'],
  [markPaid, { amount: '10', paidAt }, 'amount'],
  [markPaid, { amount: 10, paidAt, acceptCancelled: true }, 'reason'],
  [cancel, {}, 'reason'],
  [cancel, { reason: 'Test', extra: true }, 'extra'],
  [invoiceIssued, {}, 'id'],
] as const)('reports invalid transfer fields (%#)', async (handler, body, field) => {
  const id = field === 'id' ? 'invalid' : crypto.randomUUID();
  const request = new NextRequest('http://localhost/api/v1/payments/' + id, { method: 'POST', body: JSON.stringify(body) });
  const response = await handler(request, { params: Promise.resolve({ id }) });
  expect(response.status).toBe(400);
  expect((await response.json()).error).toMatchObject({
    code: 'VALIDATION_ERROR', message: 'Invalid transfer operation', details: { [field]: [expect.stringMatching(/./)] },
  });
});

it('ignores the request body when an invoice is marked as issued', async () => {
  const request = new NextRequest('http://localhost/api/v1/payments/invalid', { method: 'POST', body: JSON.stringify({ extra: true }) });
  const response = await invoiceIssued(request, { params: Promise.resolve({ id: 'invalid' }) });
  expect(Object.keys((await response.json()).error.details)).toEqual(['id']);
});
