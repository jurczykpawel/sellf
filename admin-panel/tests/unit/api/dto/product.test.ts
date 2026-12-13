import { describe, it, expect } from 'vitest';
import {
  mapApiInputToProductRow,
  ProductCreateDTO,
  ProductUpdateDTO,
} from '@/lib/api/dto/product';

describe('mapApiInputToProductRow', () => {
  const validBase = {
    name: 'Sample',
    slug: 'sample',
    description: 'd',
    price: 10,
  };

  it('strips fields outside the create allowlist', () => {
    const result = mapApiInputToProductRow(
      {
        ...validBase,
        is_admin: true,
        sale_quantity_sold: 999,
        created_at: '2020-01-01',
        updated_at: '2020-01-01',
        id: 'injected-id',
        oto_enabled: true,
        oto_product_id: 'something',
        arbitrary_field: 'evil',
      },
      'create',
    );

    for (const key of [
      'is_admin',
      'sale_quantity_sold',
      'created_at',
      'updated_at',
      'id',
      'oto_enabled',
      'oto_product_id',
      'arbitrary_field',
    ]) {
      expect(result).not.toHaveProperty(key);
    }
    expect(result.name).toBe('Sample');
    expect(result.slug).toBe('sample');
  });

  it.each(['create', 'update'] as const)('ignores legacy fields without product columns on %s', (context) => {
    const unsupported = {
      custom_price_label: 'Support us',
      tip_icon: '☕',
      suggested_amounts: [5, 10],
      min_amount: 1,
      metadata: { source: 'legacy-client' },
    };
    const result = mapApiInputToProductRow({ ...validBase, ...unsupported }, context);
    for (const field of Object.keys(unsupported)) expect(result).not.toHaveProperty(field);
    expect(result.price).toBe(10);
  });

  it('keeps validating recognized legacy values', () => {
    expect(ProductUpdateDTO.safeParse({ custom_price_label: 'x'.repeat(81) }).success).toBe(false);
    expect(ProductCreateDTO.safeParse({ ...validBase, suggested_amounts: [-1] }).success).toBe(false);
  });

  it.each(['create', 'update'] as const)('preserves v1 major currency units on %s', (context) => {
    const money = { price: 49.99, sale_price: 29.99, recurring_price: 9.99, custom_price_min: 1.25, custom_price_presets: [5.5, 10] };
    expect(mapApiInputToProductRow({ ...validBase, ...money, product_type: 'subscription' }, context))
      .toMatchObject(money);
  });

  describe('subscription fields need product_type subscription (QA4 AO-S1)', () => {
    const recurring = { recurring_price: 19, billing_interval: 'month', billing_interval_count: 1 };

    it('rejects billing fields on create when product_type is omitted, instead of saving a one-time product', () => {
      expect(() => mapApiInputToProductRow({ ...validBase, ...recurring }, 'create'))
        .toThrow(/product_type 'subscription'/);
    });

    it.each(['create', 'update'] as const)('rejects billing fields with product_type one_time on %s', (context) => {
      expect(() => mapApiInputToProductRow({ ...validBase, ...recurring, product_type: 'one_time' }, context))
        .toThrow(/product_type 'subscription'/);
    });

    it('rejects a trial on a one-time product', () => {
      expect(() => mapApiInputToProductRow({ ...validBase, trial_days: 7 }, 'create'))
        .toThrow(/product_type 'subscription'/);
    });

    it('still accepts empty billing fields on a one-time product and clears them', () => {
      const row = mapApiInputToProductRow(
        { ...validBase, product_type: 'one_time', recurring_price: null, billing_interval: null, trial_days: null },
        'create',
      );
      expect(row).toMatchObject({ product_type: 'one_time', recurring_price: null, billing_interval: null });
    });

    it('accepts billing fields with product_type subscription', () => {
      expect(mapApiInputToProductRow({ ...validBase, ...recurring, product_type: 'subscription' }, 'create'))
        .toMatchObject({ product_type: 'subscription', ...recurring });
    });
  });

  it('lowercases slug and uppercases currency', () => {
    const result = mapApiInputToProductRow(
      { ...validBase, slug: 'AbC', currency: 'usd' },
      'create',
    );
    expect(result.slug).toBe('abc');
    expect(result.currency).toBe('USD');
  });

  it('coerces empty-string date fields to null', () => {
    const result = mapApiInputToProductRow(
      {
        ...validBase,
        available_from: '',
        available_until: '',
        sale_price_until: '',
      },
      'create',
    );
    expect(result.available_from).toBeNull();
    expect(result.available_until).toBeNull();
    expect(result.sale_price_until).toBeNull();
  });

  it('rejects payload missing required fields in create context', () => {
    expect(() =>
      mapApiInputToProductRow({ name: 'X' }, 'create'),
    ).toThrowError();
  });

  it('allows partial payload in update context and strips unknown', () => {
    const result = mapApiInputToProductRow(
      { name: 'Renamed', sale_quantity_sold: 9999 },
      'update',
    );
    expect(result).toEqual({ name: 'Renamed' });
  });

  it('rejects slug with disallowed characters', () => {
    expect(() =>
      mapApiInputToProductRow({ ...validBase, slug: 'Bad Slug!' }, 'create'),
    ).toThrowError();
  });

  it('rejects negative price', () => {
    expect(() =>
      mapApiInputToProductRow({ ...validBase, price: -1 }, 'create'),
    ).toThrowError();
  });

  it('preserves vat_exempt and vat_exempt_note on create', () => {
    const result = mapApiInputToProductRow(
      { ...validBase, vat_exempt: true, vat_exempt_note: 'art. 113(1)' },
      'create',
    );
    expect(result.vat_exempt).toBe(true);
    expect(result.vat_exempt_note).toBe('art. 113(1)');
  });

  it('preserves vat_exempt on update (regression: was silently stripped by the DTO)', () => {
    // Reproduces the reported bug: checking "VAT-exempt" and saving showed a
    // success toast, but reopening the product had it unchecked again — the
    // field was missing from baseShape, so z.object(...).strip() dropped it
    // before the value ever reached the Supabase .update() call.
    const result = mapApiInputToProductRow({ vat_exempt: true }, 'update');
    expect(result).toEqual({ vat_exempt: true });
  });

  it('preserves vat_exempt_note on update', () => {
    const result = mapApiInputToProductRow(
      { vat_exempt_note: 'zw. art. 113(1)' },
      'update',
    );
    expect(result).toEqual({ vat_exempt_note: 'zw. art. 113(1)' });
  });

  it('exports DTO schemas', () => {
    expect(ProductCreateDTO).toBeDefined();
    expect(ProductUpdateDTO).toBeDefined();
    expect(typeof ProductCreateDTO.parse).toBe('function');
    expect(typeof ProductUpdateDTO.parse).toBe('function');
  });

  describe('success_redirect_url', () => {
    it('accepts a relative path, an http(s) URL, or an empty string', () => {
      for (const url of ['/thank-you', 'https://example.com/thank-you', 'http://shop.example', '']) {
        const result = mapApiInputToProductRow({ ...validBase, success_redirect_url: url }, 'create');
        expect(result.success_redirect_url).toBe(url);
      }
    });

    it('rejects a dangerous scheme', () => {
      for (const url of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', '//evil.com']) {
        expect(() =>
          mapApiInputToProductRow({ ...validBase, success_redirect_url: url }, 'create'),
        ).toThrow();
      }
    });

    it('rejects a dangerous scheme on partial update too', () => {
      expect(() =>
        mapApiInputToProductRow({ success_redirect_url: 'javascript:alert(1)' }, 'update'),
      ).toThrow();
    });
  });
});

describe('features sections', () => {
  const validBase = {
    name: 'Sample',
    slug: 'sample',
    description: 'd',
    price: 10,
  };
  const sections = [
    { title: 'In the box', items: ['Workflow JSON', 'PDF guide'] },
    { title: 'Requirements', items: ['n8n instance'] },
  ];

  it('accepts feature sections shaped as { title, items } on create', () => {
    const result = mapApiInputToProductRow({ ...validBase, features: sections }, 'create');
    expect(result.features).toEqual(sections);
  });

  it('accepts feature sections on update', () => {
    const result = mapApiInputToProductRow({ features: sections }, 'update');
    expect(result.features).toEqual(sections);
  });

  it('accepts null and omitted features', () => {
    expect(mapApiInputToProductRow({ ...validBase, features: null }, 'create').features).toBeNull();
    expect(mapApiInputToProductRow({ ...validBase }, 'create').features).toBeUndefined();
  });

  it('rejects plain string features', () => {
    expect(() =>
      mapApiInputToProductRow({ ...validBase, features: ['plain string'] }, 'create'),
    ).toThrowError();
  });

  it('rejects sections without a title or with non-string items', () => {
    expect(() =>
      mapApiInputToProductRow({ ...validBase, features: [{ title: ' ', items: [] }] }, 'create'),
    ).toThrowError();
    expect(() =>
      mapApiInputToProductRow({ ...validBase, features: [{ title: 'Ok', items: [42] }] }, 'create'),
    ).toThrowError();
  });

  it('accepts a VAT rate between 0 and 100 and rejects one above 100', () => {
    expect(mapApiInputToProductRow({ ...validBase, vat_rate: 0 }, 'create').vat_rate).toBe(0);
    expect(mapApiInputToProductRow({ ...validBase, vat_rate: 100 }, 'create').vat_rate).toBe(100);
    expect(() => mapApiInputToProductRow({ ...validBase, vat_rate: 150 }, 'create')).toThrowError();
    expect(() => mapApiInputToProductRow({ vat_rate: 100.5 }, 'update')).toThrowError();
  });
});

describe('sale counter in product reads', () => {
  it('returns how many units sold at the sale price, read-only', async () => {
    const { PRODUCT_API_FIELDS } = await import('@/lib/validations/product');
    const { ProductResponseDTO } = await import('@/lib/api/dto/product');
    expect(PRODUCT_API_FIELDS.split(',').map(field => field.trim())).toContain('sale_quantity_sold');
    expect(ProductResponseDTO.shape).toHaveProperty('sale_quantity_sold');
    expect(mapApiInputToProductRow({ name: 'Sample', slug: 'sample', price: 10, sale_quantity_sold: 0 } as never, 'update')).not.toHaveProperty('sale_quantity_sold');
  });
});
