/**
 * Access validation utilities with strict security checks
 * SECURITY: All input data MUST be validated before database operations
 * Pure TypeScript validation
 */

import { maxLengthMessage } from '@/lib/validations/messages';

// Validation result type
export interface ValidationResult {
  isValid: boolean;
  errors: string[];
}

// Access input types
export interface GrantAccessInput {
  product_id: string;
  access_duration_days?: number;
  access_expires_at?: string;
}

export interface UserActionInput {
  userId: string;
  productId: string;
  action: 'grant' | 'revoke';
}

export interface AccessCheckInput {
  productSlug?: string;
  productSlugs?: string[];
}

// Validation functions
function validateUUID(uuid: string): ValidationResult {
  const errors: string[] = [];
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  
  if (!uuid || typeof uuid !== 'string') {
    errors.push('UUID is required');
  } else if (!uuidRegex.test(uuid)) {
    errors.push('Invalid UUID format');
  }
  
  return { isValid: errors.length === 0, errors };
}

function validateSlug(slug: string): ValidationResult {
  const errors: string[] = [];
  
  if (!slug || typeof slug !== 'string') {
    errors.push('Slug is required');
  } else {
    const trimmedSlug = slug.trim();
    
    if (trimmedSlug.length === 0) {
      errors.push('Slug cannot be empty');
    } else if (trimmedSlug.length > 100) {
      errors.push(maxLengthMessage('Slug', 100));
    } else if (!/^[a-z0-9-]+$/.test(trimmedSlug)) {
      errors.push('Slug can only contain lowercase letters, numbers, and hyphens');
    } else if (trimmedSlug.startsWith('-') || trimmedSlug.endsWith('-')) {
      errors.push('Slug cannot start or end with hyphens');
    } else if (trimmedSlug.includes('--')) {
      errors.push('Slug cannot contain consecutive hyphens');
    }
  }
  
  return { isValid: errors.length === 0, errors };
}

const MAX_TERM_DAYS = 3650;
const DAY_MS = 86_400_000;

export type AccessTermInput = { grantedAt?: string | null; now?: Date } & (
  | { end: string }
  | { durationDays: number }
  | { extendDays: number; currentEnd?: string | null }
);
export type AccessTerm = { ok: true; expires: string; duration: number | null } | { ok: false; error: string };

/**
 * The one definition of an access term, for granting and changing access. `expires` is the end
 * (at most ten years ahead); `duration` is the stored access_duration_days: the requested days when
 * given, otherwise whole days from the grant to the end, or null when that exceeds the 3650-day
 * column limit (an end set by hand can lie further from the grant than any duration can say).
 */
export function accessTerm(input: AccessTermInput): AccessTerm {
  const now = input.now ?? new Date();
  let end: Date;
  let requested: number | null = null;
  if ('durationDays' in input) {
    const days = input.durationDays;
    if (!Number.isInteger(days) || days < 1 || days > MAX_TERM_DAYS) return { ok: false, error: `Duration must be a whole number of days between 1 and ${MAX_TERM_DAYS}` };
    end = new Date(now.getTime());
    end.setDate(end.getDate() + days);
    requested = days;
  } else if ('extendDays' in input) {
    const days = input.extendDays;
    if (!Number.isInteger(days) || days < 1 || days > MAX_TERM_DAYS) return { ok: false, error: `Days to add must be a whole number between 1 and ${MAX_TERM_DAYS}` };
    const current = input.currentEnd ? new Date(input.currentEnd) : now;
    end = new Date(current > now ? current.getTime() : now.getTime());
    end.setDate(end.getDate() + days);
  } else {
    end = new Date(input.end);
  }
  if (Number.isNaN(end.getTime())) return { ok: false, error: 'Invalid date format' };
  const expires = end.toISOString();
  const checked = validateDate(expires, now);
  if (!checked.isValid) return { ok: false, error: checked.errors[0] };
  if (requested !== null) return { ok: true, expires, duration: requested };
  const from = Date.parse(input.grantedAt ?? '') || now.getTime();
  const days = Math.max(1, Math.round((end.getTime() - from) / DAY_MS));
  return { ok: true, expires, duration: days > MAX_TERM_DAYS ? null : days };
}

function validateDate(date: string, now: Date = new Date()): ValidationResult {
  const errors: string[] = [];
  
  if (!date || typeof date !== 'string') {
    errors.push('Date is required');
  } else if (isNaN(Date.parse(date))) {
    errors.push('Invalid date format');
  } else {
    const parsedDate = new Date(date);
    const maxFutureDate = new Date(now.getFullYear() + 10, now.getMonth(), now.getDate());
    
    if (parsedDate <= now) {
      errors.push('Date must be in the future');
    } else if (parsedDate > maxFutureDate) {
      errors.push('Date cannot be more than 10 years in the future');
    }
  }
  
  return { isValid: errors.length === 0, errors };
}

function validateDuration(duration: number): ValidationResult {
  const errors: string[] = [];
  
  if (typeof duration !== 'number') {
    errors.push('Duration must be a number');
  } else if (!Number.isInteger(duration)) {
    errors.push('Duration must be an integer');
  } else if (duration < 1) {
    errors.push('Duration must be at least 1 day');
  } else if (duration > 3650) {
    errors.push('Duration cannot exceed 10 years');
  }
  
  return { isValid: errors.length === 0, errors };
}

function validateAction(action: string): ValidationResult {
  const errors: string[] = [];
  const validActions = ['grant', 'revoke'];
  
  if (!action || typeof action !== 'string') {
    errors.push('Action is required');
  } else if (!validActions.includes(action)) {
    errors.push('Action must be either "grant" or "revoke"');
  }
  
  return { isValid: errors.length === 0, errors };
}

// Main validation functions
export function validateGrantAccess(data: unknown): ValidationResult {
  const errors: string[] = [];
  const input = data as Partial<GrantAccessInput>;

  // Validate required fields
  const productIdResult = validateUUID(input.product_id as string);
  errors.push(...productIdResult.errors);

  // Validate optional fields ONLY if they are provided
  if (input.access_duration_days !== undefined && input.access_duration_days !== null) {
    const durationResult = validateDuration(input.access_duration_days);
    errors.push(...durationResult.errors);
  }

  if (input.access_expires_at !== undefined && input.access_expires_at !== null && input.access_expires_at !== '') {
    const dateResult = validateDate(input.access_expires_at);
    errors.push(...dateResult.errors);
  }
  
  // Note: Either duration or expiration can be provided, but both are optional
  // If neither is provided, access will be permanent (handled by database logic)
  
  return { isValid: errors.length === 0, errors };
}

export function validateUserAction(data: unknown): ValidationResult {
  const errors: string[] = [];
  const input = data as Partial<UserActionInput>;

  // Validate required fields
  const userIdResult = validateUUID(input.userId as string);
  const productIdResult = validateUUID(input.productId as string);
  const actionResult = validateAction(input.action as string);
  
  errors.push(...userIdResult.errors, ...productIdResult.errors, ...actionResult.errors);
  
  return { isValid: errors.length === 0, errors };
}

export function validateAccessCheck(data: unknown): ValidationResult {
  const errors: string[] = [];
  const input = data as Partial<AccessCheckInput>;
  
  // Validate that either productSlug or productSlugs is provided
  if (!input.productSlug && !input.productSlugs) {
    errors.push('Either productSlug or productSlugs must be provided');
  }
  
  // Validate productSlug if provided
  if (input.productSlug) {
    const slugResult = validateSlug(input.productSlug);
    errors.push(...slugResult.errors);
  }
  
  // Validate productSlugs if provided
  if (input.productSlugs) {
    if (!Array.isArray(input.productSlugs)) {
      errors.push('productSlugs must be an array');
    } else if (input.productSlugs.length === 0) {
      errors.push('productSlugs cannot be empty');
    } else if (input.productSlugs.length > 50) {
      errors.push('productSlugs cannot contain more than 50 items');
    } else {
      // Validate each slug in the array
      input.productSlugs.forEach((slug: unknown, index: number) => {
        const slugResult = validateSlug(slug as string);
        if (!slugResult.isValid) {
          errors.push(`productSlugs[${index}]: ${slugResult.errors.join(', ')}`);
        }
      });
    }
  }
  
  return { isValid: errors.length === 0, errors };
}

// Data sanitization functions
export function sanitizeGrantAccessData(data: Record<string, unknown>): Record<string, unknown> {
  const sanitizedData = { ...data };
  
  // Remove dangerous fields
  delete sanitizedData.id;
  delete sanitizedData.user_id;
  delete sanitizedData.created_at;
  delete sanitizedData.updated_at;
  
  // Sanitize product_id
  if (sanitizedData.product_id && typeof sanitizedData.product_id === 'string') {
    sanitizedData.product_id = sanitizedData.product_id.trim().toLowerCase();
  }
  
  // Convert empty strings to null
  if (sanitizedData.access_expires_at === '') {
    sanitizedData.access_expires_at = null;
  }
  
  return sanitizedData;
}

export function sanitizeUserActionData(data: Record<string, unknown>): Record<string, unknown> {
  const sanitizedData = { ...data };
  
  // Sanitize UUIDs
  if (sanitizedData.userId && typeof sanitizedData.userId === 'string') {
    sanitizedData.userId = sanitizedData.userId.trim().toLowerCase();
  }
  
  if (sanitizedData.productId && typeof sanitizedData.productId === 'string') {
    sanitizedData.productId = sanitizedData.productId.trim().toLowerCase();
  }
  
  // Sanitize action
  if (sanitizedData.action && typeof sanitizedData.action === 'string') {
    sanitizedData.action = sanitizedData.action.trim().toLowerCase();
  }
  
  return sanitizedData;
}

export function sanitizeAccessCheckData(data: Record<string, unknown>): Record<string, unknown> {
  const sanitizedData = { ...data };
  
  // Sanitize productSlug
  if (sanitizedData.productSlug && typeof sanitizedData.productSlug === 'string') {
    sanitizedData.productSlug = sanitizedData.productSlug.trim().toLowerCase();
  }
  
  // Sanitize productSlugs array
  if (sanitizedData.productSlugs && Array.isArray(sanitizedData.productSlugs)) {
    sanitizedData.productSlugs = sanitizedData.productSlugs
      .filter(slug => slug && typeof slug === 'string')
      .map(slug => (slug as string).trim().toLowerCase());
  }
  
  return sanitizedData;
}
