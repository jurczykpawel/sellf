import { z } from 'zod';

const product = z.looseObject({
  id: z.string(), name: z.string(), slug: z.string(), currency: z.string(),
});
const price = z.number().describe('Price in major currency units.');
const pricedProduct = product.extend({ price });
const group = z.looseObject({
  id: z.string(), name: z.string().nullable(), slug: z.string().nullable(),
  created_at: z.string(), updated_at: z.string(),
});

export const createdGroupResponse = group.extend({ products_count: z.number() });
export const groupResponse = group.extend({
  is_active: z.boolean(),
  products: z.array(z.looseObject({
    id: z.string(), product_id: z.string(), group_id: z.string(), variant_name: z.string().nullable(),
    display_order: z.number(), is_featured: z.boolean(), created_at: z.string(),
    product: pricedProduct.extend({ icon: z.string().nullable(), is_active: z.boolean() }),
  })),
});

export const bumpResponse = z.looseObject({
  id: z.string(), main_product_id: z.string(), bump_product_id: z.string(),
  bump_price: price.nullable(), bump_title: z.string(), bump_description: z.string().nullable(),
  is_active: z.boolean(), display_order: z.number(), access_duration_days: z.number().nullable(),
  urgency_duration_minutes: z.number().nullable(), created_at: z.string(), updated_at: z.string(),
  main_product: product, bump_product: pricedProduct,
});

const kind = z.enum(['percentage', 'fixed']);
const value = z.number().describe('Percent for percentage, major currency units for fixed.');
export const savedOfferResponse = z.looseObject({
  has_oto: z.literal(true), oto_product_id: z.string(), discount_type: kind,
  discount_value: value, duration_minutes: z.number(), downsell_product_id: z.string().nullable(),
  downsell_discount_type: kind.nullable(), downsell_discount_value: value.nullable(),
  downsell_duration_minutes: z.number().nullable(),
});

const activeOffer = savedOfferResponse.extend({
  oto_product: pricedProduct, downsell_product: pricedProduct.nullable(),
});

export const offerResponse = activeOffer.partial().extend({
  has_oto: z.boolean().describe('When false, only has_oto is returned. When true, all offer fields are present.'),
}).meta({
  if: { properties: { has_oto: { const: true } } },
  then: { required: Object.keys(activeOffer.shape) },
});
