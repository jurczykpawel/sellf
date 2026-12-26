/**
 * API Keys Unit Tests
 *
 * Tests for API key generation, hashing, verification, and scope management.
 */

import { describe, it, expect } from 'vitest';
import {
  generateApiKey,
  hashApiKey,
  verifyApiKey,
  isValidScope,
  hasScope,
  hasAllScopes,
  hasAnyScope,
  parseApiKeyFromHeader,
  maskApiKey,
  validateScopes,
  getScopeDescription,
  enforceApiKeyScopeGate,
  expandScopes,
  scopeToI18nKey,
  API_SCOPES,
  ALL_SCOPES,
  WILDCARD_SCOPE,
  SCOPE_PRESETS,
  type ApiScope,
} from '@/lib/api/api-keys';

describe('API Keys', () => {
  describe('generateApiKey', () => {
    it('should generate live key with correct prefix', () => {
      const key = generateApiKey(false);
      expect(key.plaintext).toMatch(/^sf_live_[a-f0-9]{64}$/);
      expect(key.prefix).toBe(key.plaintext.substring(0, 16));
    });

    it('should generate test key with correct prefix', () => {
      const key = generateApiKey(true);
      expect(key.plaintext).toMatch(/^sf_test_[a-f0-9]{64}$/);
      expect(key.prefix).toBe(key.plaintext.substring(0, 16));
    });

    it('should generate unique keys each time', () => {
      const key1 = generateApiKey();
      const key2 = generateApiKey();
      expect(key1.plaintext).not.toBe(key2.plaintext);
      expect(key1.hash).not.toBe(key2.hash);
    });

    it('should have correct key length (prefix 8 + random 64)', () => {
      const key = generateApiKey();
      expect(key.plaintext.length).toBe(8 + 64);
    });

    it('should return hash that matches plaintext', () => {
      const key = generateApiKey();
      expect(verifyApiKey(key.plaintext, key.hash)).toBe(true);
    });

    it('should generate prefix of exactly 16 characters', () => {
      const key = generateApiKey();
      expect(key.prefix.length).toBe(16);
    });
  });

  describe('hashApiKey', () => {
    it('should return SHA-256 hash (64 hex chars)', () => {
      const hash = hashApiKey('test-key');
      expect(hash).toMatch(/^[a-f0-9]{64}$/);
    });

    it('should return consistent hash for same input', () => {
      const hash1 = hashApiKey('my-secret-key');
      const hash2 = hashApiKey('my-secret-key');
      expect(hash1).toBe(hash2);
    });

    it('should return different hash for different input', () => {
      const hash1 = hashApiKey('key1');
      const hash2 = hashApiKey('key2');
      expect(hash1).not.toBe(hash2);
    });

    it('should handle empty string', () => {
      const hash = hashApiKey('');
      expect(hash).toMatch(/^[a-f0-9]{64}$/);
    });

    it('should handle unicode characters', () => {
      const hash = hashApiKey('кириллица-키-日本語');
      expect(hash).toMatch(/^[a-f0-9]{64}$/);
    });
  });

  describe('verifyApiKey', () => {
    it('should return true for matching key and hash', () => {
      const key = generateApiKey();
      expect(verifyApiKey(key.plaintext, key.hash)).toBe(true);
    });

    it('should return false for non-matching key', () => {
      const key = generateApiKey();
      const wrongKey = 'sf_live_' + 'a'.repeat(64);
      expect(verifyApiKey(wrongKey, key.hash)).toBe(false);
    });

    it('should return false for invalid hash format', () => {
      const key = generateApiKey();
      expect(verifyApiKey(key.plaintext, 'invalid-hash')).toBe(false);
    });

    it('should return false for empty hash', () => {
      const key = generateApiKey();
      expect(verifyApiKey(key.plaintext, '')).toBe(false);
    });

    it('should be timing-safe (return false for slightly different hash)', () => {
      const key = generateApiKey();
      const wrongHash = key.hash.replace(/[0-9]/, 'a');
      expect(verifyApiKey(key.plaintext, wrongHash)).toBe(false);
    });
  });

  describe('isValidScope', () => {
    it('should return true for valid scopes', () => {
      expect(isValidScope('products:read')).toBe(true);
      expect(isValidScope('products:write')).toBe(true);
      expect(isValidScope('users:read')).toBe(true);
    });

    it('should return false for invalid scopes', () => {
      expect(isValidScope('invalid:scope')).toBe(false);
      expect(isValidScope('products')).toBe(false);
      expect(isValidScope('')).toBe(false);
      expect(isValidScope('PRODUCTS:READ')).toBe(false);
    });

    it('should reject wildcard marker (not a stored scope)', () => {
      expect(isValidScope(WILDCARD_SCOPE)).toBe(false);
    });

    it('should validate all defined API_SCOPES', () => {
      for (const scope of Object.values(API_SCOPES)) {
        expect(isValidScope(scope)).toBe(true);
      }
    });
  });

  describe('hasScope', () => {
    it('keeps template scopes independent', () => {
      for (const granted of [API_SCOPES.TEMPLATES_READ, API_SCOPES.TEMPLATES_WRITE, API_SCOPES.TEMPLATES_ACTIVATE]) {
        for (const required of [API_SCOPES.TEMPLATES_READ, API_SCOPES.TEMPLATES_WRITE, API_SCOPES.TEMPLATES_ACTIVATE]) {
          expect(hasScope([granted], required)).toBe(granted === required);
        }
      }
    });
    it('should NOT treat "*" as wildcard in stored scopes', () => {
      // Storage invariant: '*' must never be a stored scope after refactor.
      // Backend expands '*' to ALL_SCOPES at create-time; hasScope is consulted
      // against the stored snapshot. A bare '*' in storage must not grant access.
      expect(hasScope([WILDCARD_SCOPE], API_SCOPES.PRODUCTS_READ)).toBe(false);
      expect(hasScope([WILDCARD_SCOPE], API_SCOPES.USERS_WRITE)).toBe(false);
    });

    it('should grant every scope when given the full snapshot (ALL_SCOPES)', () => {
      for (const scope of ALL_SCOPES) {
        expect(hasScope([...ALL_SCOPES], scope)).toBe(true);
      }
    });

    it('should return true for exact scope match', () => {
      expect(hasScope(['products:read'], API_SCOPES.PRODUCTS_READ)).toBe(true);
    });

    it('should return false for missing scope', () => {
      expect(hasScope(['products:read'], API_SCOPES.USERS_READ)).toBe(false);
    });

    it('should allow write scope to grant read access', () => {
      expect(hasScope(['products:write'], API_SCOPES.PRODUCTS_READ)).toBe(true);
      expect(hasScope(['users:write'], API_SCOPES.USERS_READ)).toBe(true);
    });

    it('should not allow read scope to grant write access', () => {
      expect(hasScope(['products:read'], API_SCOPES.PRODUCTS_WRITE)).toBe(false);
    });

    it('should handle empty scopes array', () => {
      expect(hasScope([], API_SCOPES.PRODUCTS_READ)).toBe(false);
    });

    it('should work with multiple scopes', () => {
      const scopes = ['products:read', 'users:write'];
      expect(hasScope(scopes, API_SCOPES.PRODUCTS_READ)).toBe(true);
      expect(hasScope(scopes, API_SCOPES.USERS_READ)).toBe(true);
      expect(hasScope(scopes, API_SCOPES.USERS_WRITE)).toBe(true);
      expect(hasScope(scopes, API_SCOPES.COUPONS_READ)).toBe(false);
    });
  });

  describe('hasAllScopes', () => {
    it('should return true when all scopes are present', () => {
      const keyScopes = ['products:read', 'users:read'];
      expect(hasAllScopes(keyScopes, [API_SCOPES.PRODUCTS_READ, API_SCOPES.USERS_READ])).toBe(true);
    });

    it('should return false when some scopes are missing', () => {
      const keyScopes = ['products:read'];
      expect(hasAllScopes(keyScopes, [API_SCOPES.PRODUCTS_READ, API_SCOPES.USERS_READ])).toBe(false);
    });

    it('should return true for empty required scopes', () => {
      expect(hasAllScopes(['products:read'], [])).toBe(true);
    });

    it('should work with the expanded full snapshot', () => {
      expect(hasAllScopes([...ALL_SCOPES], [API_SCOPES.PRODUCTS_READ, API_SCOPES.USERS_WRITE])).toBe(true);
    });
  });

  describe('hasAnyScope', () => {
    it('should return true when at least one scope matches', () => {
      const keyScopes = ['products:read'];
      expect(hasAnyScope(keyScopes, [API_SCOPES.PRODUCTS_READ, API_SCOPES.USERS_READ])).toBe(true);
    });

    it('should return false when no scopes match', () => {
      const keyScopes = ['coupons:read'];
      expect(hasAnyScope(keyScopes, [API_SCOPES.PRODUCTS_READ, API_SCOPES.USERS_READ])).toBe(false);
    });

    it('should return false for empty required scopes', () => {
      expect(hasAnyScope(['products:read'], [])).toBe(false);
    });
  });

  describe('parseApiKeyFromHeader', () => {
    const validLiveKey = 'sf_live_' + 'a'.repeat(64);
    const validTestKey = 'sf_test_' + 'b'.repeat(64);

    it('should parse Bearer token format', () => {
      expect(parseApiKeyFromHeader(`Bearer ${validLiveKey}`)).toBe(validLiveKey);
    });

    it('should parse raw key format', () => {
      expect(parseApiKeyFromHeader(validLiveKey)).toBe(validLiveKey);
    });

    it('should accept test keys', () => {
      expect(parseApiKeyFromHeader(validTestKey)).toBe(validTestKey);
    });

    it('should return null for invalid prefix', () => {
      expect(parseApiKeyFromHeader('sf_invalid_' + 'a'.repeat(64))).toBe(null);
      expect(parseApiKeyFromHeader('invalid_key')).toBe(null);
    });

    it('should return null for wrong length', () => {
      expect(parseApiKeyFromHeader('sf_live_short')).toBe(null);
      expect(parseApiKeyFromHeader('sf_live_' + 'a'.repeat(100))).toBe(null);
    });

    it('should return null for null/empty input', () => {
      expect(parseApiKeyFromHeader(null)).toBe(null);
      expect(parseApiKeyFromHeader('')).toBe(null);
    });
  });

  describe('maskApiKey', () => {
    it('should mask long keys correctly', () => {
      const key = 'sf_live_' + 'a'.repeat(64);
      const masked = maskApiKey(key);
      expect(masked).toBe('sf_live_aaaa...aaaa');
    });

    it('should handle short keys', () => {
      const masked = maskApiKey('short');
      expect(masked).toBe('shor...');
    });

    it('should show first 12 and last 4 characters', () => {
      const key = 'sf_live_1234567890abcdef';
      const masked = maskApiKey(key);
      expect(masked.startsWith('sf_live_1234')).toBe(true);
      expect(masked.endsWith('...cdef')).toBe(true);
    });
  });

  describe('validateScopes', () => {
    it('should validate array of valid scopes', () => {
      const result = validateScopes(['products:read', 'users:write']);
      expect(result.isValid).toBe(true);
      expect(result.invalidScopes).toHaveLength(0);
    });

    it('should detect invalid scopes', () => {
      const result = validateScopes(['products:read', 'invalid:scope']);
      expect(result.isValid).toBe(false);
      expect(result.invalidScopes).toContain('invalid:scope');
    });

    it('should reject non-array input', () => {
      expect(validateScopes('products:read').isValid).toBe(false);
      expect(validateScopes(null).isValid).toBe(false);
      expect(validateScopes(123).isValid).toBe(false);
    });

    it('should validate empty array as valid', () => {
      const result = validateScopes([]);
      expect(result.isValid).toBe(true);
    });

    it('should reject non-string elements', () => {
      const result = validateScopes(['products:read', 123, null]);
      expect(result.isValid).toBe(false);
      expect(result.invalidScopes.length).toBe(2);
    });

    it('should reject the wildcard marker as a stored scope', () => {
      const result = validateScopes([WILDCARD_SCOPE]);
      expect(result.isValid).toBe(false);
      expect(result.invalidScopes).toContain(WILDCARD_SCOPE);
    });
  });

  describe('getScopeDescription', () => {
    it('should return description for known scopes', () => {
      expect(getScopeDescription(API_SCOPES.PRODUCTS_READ)).toBe('View products');
    });

    it('should return scope itself for unknown scope', () => {
      // @ts-expect-error Testing with invalid scope
      expect(getScopeDescription('unknown:scope')).toBe('unknown:scope');
    });
  });

  describe('SCOPE_PRESETS', () => {
    it('should expand full preset to explicit scope list (no wildcard)', () => {
      expect(SCOPE_PRESETS.full).not.toContain(WILDCARD_SCOPE);
      expect(SCOPE_PRESETS.full).toEqual(expect.arrayContaining([...ALL_SCOPES]));
    });

    it('should have readOnly preset without write scopes', () => {
      const readOnly = SCOPE_PRESETS.readOnly;
      expect(readOnly.every(s => s.includes('read'))).toBe(true);
    });

    it('should expand mcp preset to explicit scope list (no wildcard)', () => {
      expect(SCOPE_PRESETS.mcp).not.toContain(WILDCARD_SCOPE);
      expect(SCOPE_PRESETS.mcp).toEqual(expect.arrayContaining([...ALL_SCOPES]));
    });

    it('should have support preset with limited scopes', () => {
      const support = SCOPE_PRESETS.support;
      expect(support).toContain(API_SCOPES.PRODUCTS_READ);
      expect(support).toContain(API_SCOPES.USERS_READ);
      expect(support).not.toContain(API_SCOPES.PRODUCTS_WRITE);
    });

    it('should have readOnly preset with payments:read', () => {
      expect(SCOPE_PRESETS.readOnly).toContain(API_SCOPES.PAYMENTS_READ);
      expect(SCOPE_PRESETS.readOnly).not.toContain(API_SCOPES.PAYMENTS_WRITE);
    });

  });

  // ===== PAYMENTS SCOPES =====

  describe('payments scopes', () => {
    it('should define PAYMENTS_READ and PAYMENTS_WRITE', () => {
      expect(API_SCOPES.PAYMENTS_READ).toBe('payments:read');
      expect(API_SCOPES.PAYMENTS_WRITE).toBe('payments:write');
    });

    it('hasScope should grant payments:write via the expanded full snapshot', () => {
      expect(hasScope([...ALL_SCOPES], API_SCOPES.PAYMENTS_WRITE)).toBe(true);
    });

    it('hasScope should grant payments:write with explicit scope', () => {
      expect(hasScope(['payments:write'], API_SCOPES.PAYMENTS_WRITE)).toBe(true);
    });

    it('hasScope should NOT grant payments:write with only payments:read', () => {
      expect(hasScope(['payments:read'], API_SCOPES.PAYMENTS_WRITE)).toBe(false);
    });

    it('hasScope should NOT grant payments:write with only analytics:read', () => {
      expect(hasScope(['analytics:read'], API_SCOPES.PAYMENTS_WRITE)).toBe(false);
    });

    it('getScopeDescription should return descriptions for payment scopes', () => {
      expect(getScopeDescription(API_SCOPES.PAYMENTS_READ)).toBe('View payment transactions');
      expect(getScopeDescription(API_SCOPES.PAYMENTS_WRITE)).toBe('Add order notes, book and cancel bank transfers, set co-creator shares');
    });
  });

  // ===== API KEY SCOPE GATING (LICENSE TIER) =====

  describe('enforceApiKeyScopeGate', () => {
    it('should honor a narrower request from free tier (least privilege)', () => {
      // Free tier UI locks scope selection, but if a free-tier admin bypasses
      // the form and asks for fewer scopes explicitly, the backend must
      // honor that. Forcing the request wider violates least-privilege.
      const result = enforceApiKeyScopeGate('free', ['products:read']);
      expect(result).toEqual(['products:read']);
    });

    it('should snapshot full access for free tier when no scopes requested', () => {
      const result = enforceApiKeyScopeGate('free', undefined);
      expect(result).not.toContain(WILDCARD_SCOPE);
      expect(result).toEqual(expect.arrayContaining([...ALL_SCOPES]));
    });

    it('should allow custom scopes for pro tier', () => {
      const result = enforceApiKeyScopeGate('pro', ['products:read', 'analytics:read']);
      expect(result).toEqual(['products:read', 'analytics:read']);
    });

    it('should allow custom scopes for business tier', () => {
      const result = enforceApiKeyScopeGate('business', ['users:write']);
      expect(result).toEqual(['users:write']);
    });

    it('should snapshot full access for pro tier when no scopes provided', () => {
      const result = enforceApiKeyScopeGate('pro', undefined);
      expect(result).not.toContain(WILDCARD_SCOPE);
      expect(result).toEqual(expect.arrayContaining([...ALL_SCOPES]));
    });

    it('should snapshot full access for pro tier with empty array', () => {
      const result = enforceApiKeyScopeGate('pro', []);
      expect(result).not.toContain(WILDCARD_SCOPE);
      expect(result).toEqual(expect.arrayContaining([...ALL_SCOPES]));
    });

    it('should expand wildcard input to snapshot for pro tier (defense in depth)', () => {
      const result = enforceApiKeyScopeGate('pro', [WILDCARD_SCOPE]);
      expect(result).not.toContain(WILDCARD_SCOPE);
      expect(result).toEqual(expect.arrayContaining([...ALL_SCOPES]));
    });

    it('should expand wildcard input to snapshot for free tier', () => {
      const result = enforceApiKeyScopeGate('free', [WILDCARD_SCOPE]);
      expect(result).not.toContain(WILDCARD_SCOPE);
      expect(result).toEqual(expect.arrayContaining([...ALL_SCOPES]));
    });
  });

  // ===== EXPAND SCOPES (snapshot expansion at create-time) =====

  describe('expandScopes', () => {
    it('should expand wildcard to the full concrete scope list', () => {
      const result = expandScopes([WILDCARD_SCOPE]);
      expect(result).not.toContain(WILDCARD_SCOPE);
      expect(result).toEqual(expect.arrayContaining([...ALL_SCOPES]));
      expect(result.length).toBe(ALL_SCOPES.length);
    });

    it('should expand wildcard mixed with explicit scopes without duplicates', () => {
      const result = expandScopes([API_SCOPES.PRODUCTS_READ, WILDCARD_SCOPE]);
      expect(result).not.toContain(WILDCARD_SCOPE);
      expect(new Set(result).size).toBe(result.length);
      expect(result).toEqual(expect.arrayContaining([...ALL_SCOPES]));
    });

    it('should pass through explicit scopes unchanged', () => {
      expect(expandScopes(['products:read', 'users:write'])).toEqual([
        'products:read',
        'users:write',
      ]);
    });

    it('should pass through empty array unchanged', () => {
      expect(expandScopes([])).toEqual([]);
    });

    it('should return a new array (no mutation of input)', () => {
      const input = ['products:read'];
      const result = expandScopes(input);
      expect(result).not.toBe(input);
    });

    it('should reject unknown scope strings at the boundary', () => {
      // The signature claims ApiScope[]; back the claim at runtime instead
      // of trusting upstream validation. Garbage must never reach storage.
      expect(() => expandScopes(['products:read', 'admin:everything']))
        .toThrow(/Invalid scope/);
    });

    it('should reject unknown scope strings even when wildcard expands the rest', () => {
      expect(() => expandScopes([WILDCARD_SCOPE, 'admin:everything']))
        .toThrow(/Invalid scope/);
    });
  });

  // ===== ALL_SCOPES (versioned snapshot of every defined scope) =====

  describe('ALL_SCOPES', () => {
    it('should be a non-empty array', () => {
      expect(Array.isArray(ALL_SCOPES)).toBe(true);
      expect(ALL_SCOPES.length).toBeGreaterThan(0);
    });

    it('should never contain the wildcard marker', () => {
      expect(ALL_SCOPES).not.toContain(WILDCARD_SCOPE);
    });

    it('should contain every value defined in API_SCOPES', () => {
      for (const scope of Object.values(API_SCOPES)) {
        expect(ALL_SCOPES).toContain(scope as ApiScope);
      }
    });

    // The DB migration `20261016000000_release_2026_10_6.sql`
    // defines the default for newly created keys; existing keys keep their snapshot.
    it('matches the current default scope snapshot', () => {
      const migrationSnapshot = [
        'products:read',
        'products:write',
        'users:read',
        'users:write',
        'coupons:read',
        'coupons:write',
        'analytics:read',
        'payments:read',
        'payments:write',
        'payments:refund',
        'webhooks:read',
        'webhooks:write',
        'integrations:read',
        'integrations:write',
        'refund-requests:read',
        'refund-requests:write',
        'templates:read',
        'templates:write',
        'templates:activate',
        'system:read',
        'system:write',
        'licenses:read',
        'licenses:write',
        'imports:read',
        'imports:write',
      ];
      expect([...ALL_SCOPES].sort()).toEqual([...migrationSnapshot].sort());
    });
  });

  // ===== scopeToI18nKey =====

  describe('scopeToI18nKey', () => {
    it('should convert simple read/write scopes to camelCase', () => {
      expect(scopeToI18nKey('products:read')).toBe('productsRead');
      expect(scopeToI18nKey('users:write')).toBe('usersWrite');
    });

    it('should handle scopes with multiple word parts (kebab-case)', () => {
      expect(scopeToI18nKey('refund-requests:read')).toBe('refundRequestsRead');
      expect(scopeToI18nKey('refund-requests:write')).toBe('refundRequestsWrite');
    });

    it('should handle non-read/write action names', () => {
      expect(scopeToI18nKey('payments:refund')).toBe('paymentsRefund');
    });

    it('should produce a unique i18n key for every concrete scope', () => {
      const keys = ALL_SCOPES.map(scopeToI18nKey);
      expect(new Set(keys).size).toBe(keys.length);
    });
  });

  // ===== WILDCARD_SCOPE (input-only marker) =====

  describe('WILDCARD_SCOPE', () => {
    it('should equal "*"', () => {
      expect(WILDCARD_SCOPE).toBe('*');
    });

    it('should not be a member of ApiScope (never stored)', () => {
      // ApiScope union excludes WILDCARD_SCOPE. This test is a runtime guard
      // that the marker is not accidentally present in the storage scope set.
      const stored: ApiScope[] = [...ALL_SCOPES];
      expect(stored as unknown as string[]).not.toContain(WILDCARD_SCOPE);
    });
  });
});
