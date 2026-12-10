import { describe, expect, it } from 'vitest';
import {
  buildRefundApprovalLog,
  canProcessRefundRequest,
  getAdminRefundActions,
  getCustomerRefundAction,
  remainingRefundableAmount,
} from '@/lib/refunds/flow';
import { getLineItemRefundState } from '@/lib/purchases/line-items';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

describe('refund flow rules', () => {
  it('hides the customer refund request button after a rejection', () => {
    expect(getCustomerRefundAction({
      status: 'completed',
      refund_request_status: 'rejected',
      is_refundable: true,
      refund_eligible: true,
    })).toEqual({ type: 'rejected_contact' });
  });

  // QA4 AF-S1: a disputed payment is settled through the card issuer; a refund request is not offered.
  it('offers no refund request for a disputed payment', () => {
    expect(getCustomerRefundAction({ status: 'disputed', refund_request_status: null, is_refundable: true, refund_eligible: true })).toEqual({ type: 'none' });
  });

  it.each([en, pl])('names the disputed status in both languages', messages => {
    expect(messages.myPurchases.statusDisputed).toBeTruthy();
  });

  it('keeps the customer refund request button for refundable purchases without a request', () => {
    expect(getCustomerRefundAction({
      status: 'completed',
      refund_request_status: null,
      is_refundable: true,
      refund_eligible: true,
    })).toEqual({ type: 'request' });
  });

  it.each(['awaiting_payment', 'pending', 'cancelled', 'disputed', 'processing'])(
    'offers no refund for an order that is not paid: %s', status => {
      for (const refund_eligible of [true, false]) {
        expect(getCustomerRefundAction({ status, refund_request_status: null, is_refundable: true, refund_eligible }))
          .toEqual({ type: 'none' });
      }
      expect(getLineItemRefundState({ product: { is_refundable: true, refund_period_days: 14 } }, new Date().toISOString(), status))
        .toBe('payment_not_refundable');
    });

  it.each(['completed', 'partially_refunded'])('treats an approved request as final on a %s order', status => {
    // A transfer order is paid back outside Sellf, so its approved request may show no refunded amount.
    expect(getCustomerRefundAction({ status, refund_request_status: 'approved', is_refundable: true, refund_eligible: true }))
      .toEqual({ type: 'approved' });
  });

  it('keeps the refund request button for a partially refunded order', () => {
    expect(getCustomerRefundAction({
      status: 'partially_refunded', refund_request_status: null, is_refundable: true, refund_eligible: true,
    })).toEqual({ type: 'request' });
  });

  it('still shows a pending request on an unpaid order', () => {
    expect(getCustomerRefundAction({
      status: 'awaiting_payment', refund_request_status: 'pending', is_refundable: true, refund_eligible: false,
    })).toEqual({ type: 'pending' });
  });

  it('allows admins to approve a rejected refund request', () => {
    expect(getAdminRefundActions('rejected')).toEqual(['approve']);
    expect(canProcessRefundRequest('rejected', 'approve')).toBe(true);
  });

  it('does not allow admins to reject an already rejected refund request again', () => {
    expect(canProcessRefundRequest('rejected', 'reject')).toBe(false);
  });

  it('allows both actions for pending requests and none for approved requests', () => {
    expect(getAdminRefundActions('pending')).toEqual(['approve', 'reject']);
    expect(getAdminRefundActions('approved')).toEqual([]);
  });

  it('builds a financial audit log for approved refunds', () => {
    expect(buildRefundApprovalLog({
      refundRequestId: 'refund-1',
      transactionId: 'tx-1',
      paymentIntentId: 'pi_123',
      productId: 'product-1',
      userId: 'user-1',
      sessionId: 'pi_123',
      adminId: 'admin-1',
      currency: 'PLN',
      requestedAmount: 1500,
      transactionAmount: 1500,
      refundedBefore: 0,
      refundedAfter: 1500,
      isFullRefund: true,
      stripeRefundId: 'pyr_123',
      stripeRefundStatus: 'succeeded',
      revocation: {
        mainProductRevoked: true,
        mainGuestPurchaseRevoked: true,
        bumpProductsRevoked: 0,
        warnings: [],
      },
    })).toEqual({
      event: 'refund_request_approved',
      refund_request_id: 'refund-1',
      transaction_id: 'tx-1',
      payment_intent_id: 'pi_123',
      product_id: 'product-1',
      user_id: 'user-1',
      session_id: 'pi_123',
      admin_id: 'admin-1',
      currency: 'PLN',
      requested_amount: 1500,
      transaction_amount: 1500,
      refunded_amount_before: 0,
      refunded_amount_after: 1500,
      is_full_refund: true,
      stripe_refund_id: 'pyr_123',
      stripe_refund_status: 'succeeded',
      revocation: {
        mainProductRevoked: true,
        mainGuestPurchaseRevoked: true,
        bumpProductsRevoked: 0,
        warnings: [],
      },
    });
  });
});

describe('remainingRefundableAmount', () => {
  it('is the charged amount minus what was already refunded', () => {
    expect(remainingRefundableAmount({ amount: 10000, refunded_amount: 2500 })).toBe(7500);
  });

  it('treats a missing refunded amount as nothing refunded', () => {
    expect(remainingRefundableAmount({ amount: 4999, refunded_amount: null })).toBe(4999);
  });

  it('never goes below zero', () => {
    expect(remainingRefundableAmount({ amount: 1000, refunded_amount: 1500 })).toBe(0);
  });
});
