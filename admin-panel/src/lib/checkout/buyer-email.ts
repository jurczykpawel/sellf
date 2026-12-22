import { DisposableEmailService } from '@/lib/services/disposable-email';
import { emailFormatProblem } from '@/lib/validations/email-format';

export type BuyerEmailProblem = {
  detail: 'EMAIL_TOO_LONG' | 'INVALID_EMAIL_FORMAT' | 'DISPOSABLE_EMAIL';
  message: string;
};

/**
 * Whether checkout accepts this buyer address. The server that saves the order
 * details decides it, so nothing sent to a public endpoint can stop a payment.
 * No address yet means nothing to check (Stripe collects it later).
 */
export async function buyerEmailProblem(value: unknown): Promise<BuyerEmailProblem | null> {
  if (value === undefined || value === null || value === '') return null;
  const email = typeof value === 'string' ? value.trim() : '';
  const format = emailFormatProblem(email);
  if (format) return { detail: format, message: 'Invalid email format' };
  if (await DisposableEmailService.isDisposableEmail(email)) {
    return { detail: 'DISPOSABLE_EMAIL', message: 'Disposable email addresses are not allowed' };
  }
  return null;
}
