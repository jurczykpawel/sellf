'use server';

import { DisposableEmailService } from '@/lib/services/disposable-email';
import { checkRateLimit } from '@/lib/rate-limiting';

export async function validateEmailAction(email: string): Promise<{
  isValid: boolean;
  isDisposable: boolean;
  error?: string;
}> {
  // Shared with /api/validate-email. Server code calls the service directly.
  if (!await checkRateLimit('validate_email', 30, 1)) {
    return { isValid: false, isDisposable: false, error: 'Too many attempts. Please try again in a minute.' };
  }
  try {
    return await DisposableEmailService.validateEmail(email);
  } catch (error) {
    console.error('Email validation action error:', error);
    return {
      isValid: false,
      isDisposable: false,
      error: 'Failed to validate email'
    };
  }
}
