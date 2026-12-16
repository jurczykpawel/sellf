import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, it, expect } from 'vitest';

/**
 * ============================================================================
 * SECURITY TEST: Refund Access Revocation
 * ============================================================================
 *
 * Verifies that refund processing correctly revokes product access for
 * all purchase types (authenticated users and guest purchases).
 * Tests real production source code via static analysis.
 * ============================================================================
 */

// ===== LOAD REAL PRODUCTION SOURCE CODE =====

const refundRoutePath = join(__dirname, '../../../src/app/api/admin/payments/refund/route.ts');
const refundRouteSource = readFileSync(refundRoutePath, 'utf-8');
// The route delegates the refund itself to the shared operation.
const refundOperationSource = readFileSync(join(__dirname, '../../../src/lib/refunds/issue.ts'), 'utf-8');

const accessRevocationPath = join(__dirname, '../../../src/lib/services/access-revocation.ts');
const accessRevocationSource = readFileSync(accessRevocationPath, 'utf-8');

// SOURCE_TEXT_VERIFY: The refund route delegates access revocation to the shared
// revokeTransactionAccess() function. We verify:
// 1. The route imports and calls the shared function
// 2. The shared function performs dual-path revocation (user_product_access + guest_purchases)
// Refund amount validation tests live in parameter-tampering.test.ts.

describe('Refund Access Revocation Security', () => {
  describe('Production Code Verification (refund route → shared revocation)', () => {
    it('delegates the refund to the shared operation, which revokes through revokeTransactionAccess()', () => {
      expect(refundRouteSource).toContain('issueRefund(');
      expect(refundOperationSource).toContain('revokeTransactionAccess');
      expect(refundOperationSource).toContain("from '@/lib/services/access-revocation'");
    });

    it('passes transaction context to revocation function', () => {
      expect(refundOperationSource).toContain('transactionId: transaction.id');
      expect(refundOperationSource).toContain('userId: transaction.user_id');
      expect(refundOperationSource).toContain('productId: transaction.product_id');
      expect(refundOperationSource).toContain('sessionId: transaction.session_id');
    });

    it('requires admin authentication', () => {
      expect(refundRouteSource).toContain("'Unauthorized'");
      expect(refundRouteSource).toContain("'Forbidden'");
      expect(refundRouteSource).toMatch(/require(?:Admin|AdminOrSeller)Api/);
    });

    it('enforces rate limiting and validates transaction status', () => {
      expect(refundRouteSource).toContain('limitNewRefunds: RATE_LIMITS.PANEL_REFUND');
      expect(refundOperationSource).toContain('takeRateLimitSlot(actionType, maxRequests, windowMinutes, input.adminId)');
      expect(refundOperationSource).toContain('isRefundablePaymentStatus(transaction.status)');
      expect(refundRouteSource).toContain("'Only completed or partially refunded transactions can be refunded'");
    });
  });

  describe('Atomicity: access revocation runs even when DB update fails', () => {
    it('revocation does not depend on the order update having been recorded', () => {
      const recordedIndex = refundOperationSource.indexOf('const recorded =');
      const revocationIndex = refundOperationSource.indexOf('isFullRefund && !await revokeRefundedAccess(input, transaction)');
      expect(recordedIndex).toBeGreaterThan(-1);
      expect(revocationIndex).toBeGreaterThan(recordedIndex);
      const between = refundOperationSource.slice(recordedIndex, revocationIndex);
      expect(between).not.toMatch(/if\s*\(\s*recorded\s*\)/);
    });

    it('revokes access before telling receivers the refund is issued', () => {
      const revocationIndex = refundOperationSource.indexOf('isFullRefund && !await revokeRefundedAccess(input, transaction)');
      const notifyIndex = refundOperationSource.indexOf('await emitRefundIssuedWebhook(');
      expect(revocationIndex).toBeGreaterThan(-1);
      expect(revocationIndex).toBeLessThan(notifyIndex);
      // The shared helper ends access through the shared revocation service.
      expect(refundOperationSource).toMatch(/async function revokeRefundedAccess[\s\S]*?revokeTransactionAccess\(input\.db/);
    });

    it('returns 409 with warning when DB update fails but refund succeeds', () => {
      expect(refundRouteSource).toContain('if (!result.recorded)');
      expect(refundRouteSource).toContain('status: 409');
      expect(refundRouteSource).toContain('database update failed');
    });

    it('tracks access revocation failure separately from DB failure', () => {
      expect(refundOperationSource).toContain('accessRevocationFailed');
      expect(refundRouteSource).toContain('access revocation failed');
    });
  });

  describe('Shared Revocation Service (access-revocation.ts)', () => {
    it('scopes the product operation to its order and buyer', () => {
      expect(accessRevocationSource).toContain(".rpc('revoke_order_product_access'");
      expect(accessRevocationSource).toContain('p_transaction_id: target.transactionId');
      expect(accessRevocationSource).toContain('p_user_id: target.userId');
      expect(accessRevocationSource).toContain('p_product_id: target.productId');
    });

    it('revokes guest_purchases using session_id', () => {
      expect(accessRevocationSource).toMatch(/\.from\(\s*['"]guest_purchases['"]\s*\)[\s\S]*?\.delete\(\)/);
      expect(accessRevocationSource).toContain('.eq(\'session_id\', target.sessionId)');
    });

    it('guest purchase cleanup path is separate from user access revocation', () => {
      expect(accessRevocationSource).toContain('target.sessionId && target.productId');
    });

    it('revokes bump product access (user_product_access + guest_purchases)', () => {
      expect(accessRevocationSource).toContain('payment_line_items');
      expect(accessRevocationSource).toContain('order_bump');
      expect(accessRevocationSource).toContain('bumpProductIds');
    });
  });
});
