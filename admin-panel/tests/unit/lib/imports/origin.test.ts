/** How the panel names an imported order's origin. @see src/lib/imports/origin.ts */
import { describe, expect, it } from 'vitest';
import { formatImportOrigin, importOrigin } from '@/lib/imports/origin';

describe('import origin', () => {
  it('reads the source columns of an imported order', () => {
    expect(importOrigin({ source_system: 'woocommerce', source_gateway: 'przelewy24', source_ref: '4512' }))
      .toEqual({ system: 'woocommerce', gateway: 'przelewy24', ref: '4512' });
    expect(importOrigin({ source_system: 'csv', source_gateway: null, source_ref: 'A-1' })).toEqual({ system: 'csv', gateway: null, ref: 'A-1' });
  });

  it('has no origin for an order placed in Sellf', () => {
    expect(importOrigin({ source_system: null, source_ref: null })).toBeNull();
    expect(importOrigin({})).toBeNull();
  });

  it('names source, gateway and the number in the previous shop, leaving out a missing gateway', () => {
    expect(formatImportOrigin({ system: 'woocommerce', gateway: 'przelewy24', ref: '4512' }, 'Import')).toBe('Import · woocommerce · przelewy24 · #4512');
    expect(formatImportOrigin({ system: 'csv', gateway: null, ref: 'A-1' }, 'Import')).toBe('Import · csv · #A-1');
  });
});
