import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, it, expect } from 'vitest';

/**
 * ============================================================================
 * SECURITY TEST: Partial vs Full Refund — Access Revocation Logic
 * ============================================================================
 *
 * Verifies that partial refunds preserve product access while full refunds
 * correctly revoke it. Tests all refund code paths (webhook, server action,
 * API route) via static analysis of production source.
 * ============================================================================
 */

// ===== LOAD REAL PRODUCTION SOURCE CODE =====

const webhookPath = join(__dirname, '../../../src/app/api/webhooks/stripe/route.ts');
const webhookSource = readFileSync(webhookPath, 'utf-8');

// Panel action, admin route, API v1 and request approval share one refund operation.
const refundOperationSource = readFileSync(join(__dirname, '../../../src/lib/refunds/issue.ts'), 'utf-8');
const entryPoints = [
  'src/lib/actions/payment.ts',
  'src/app/api/admin/payments/refund/route.ts',
  'src/app/api/v1/payments/[id]/refund/route.ts',
  'src/app/api/v1/refund-requests/[id]/route.ts',
].map(path => readFileSync(join(__dirname, '../../../', path), 'utf-8'));

describe('Partial vs Full Refund Security', () => {
  describe('Webhook handler (charge.refunded)', () => {
    it('determines full vs partial refund from charge amounts', () => {
      expect(webhookSource).toContain('charge.amount_refunded >= charge.amount');
    });

    it('sets status to refunded only on full refund', () => {
      expect(webhookSource).toContain('getOrderStatusAfterRefund(');
    });

    it('skips access revocation on partial refund', () => {
      expect(webhookSource).toContain('if (!isFullRefund)');
      expect(webhookSource).toMatch(/if \(!isFullRefund\)\s*\{[\s\S]*?return/);
    });

    it('delegates access revocation to shared revokeTransactionAccess()', () => {
      expect(webhookSource).toContain('revokeTransactionAccess');
      expect(webhookSource).toContain("from '@/lib/services/access-revocation'");
    });
  });

  describe('Shared refund operation (panel, admin route, API v1, request approval)', () => {
    it('every entry point delegates to the shared operation', () => {
      for (const source of entryPoints) expect(source).toContain('issueRefund(');
    });

    it('does NOT multiply amount by 100 (DB already stores cents)', () => {
      expect(refundOperationSource).not.toContain('* 100');
    });

    it('passes amount directly to Stripe (already in cents)', () => {
      expect(refundOperationSource).toContain('amount: refundAmount');
    });

    it('determines full vs partial refund', () => {
      expect(refundOperationSource).toContain('totalRefunded >= transaction.amount');
      expect(refundOperationSource).toContain('getPaymentRefundStatus(');
    });

    it('keeps remaining refunds available after a partial refund', () => {
      expect(refundOperationSource).toContain('isRefundablePaymentStatus(transaction.status)');
    });

    it('only revokes access on full refund via shared function', () => {
      expect(refundOperationSource).toMatch(/const accessRevocationFailed = isFullRefund && !await revokeRefundedAccess\(input, transaction\)/);
      expect(refundOperationSource).toMatch(/if \(!isFullRefund\) return \{ accessRevocationFailed: false/);
    });
  });
});
