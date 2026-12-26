/**
 * Public Order Bumps API
 *
 * GET /api/order-bumps?productId={uuid}
 * Fetch active order bumps for a product (public, used by checkout page)
 */

import { NextRequest, NextResponse } from 'next/server';
import { BUMP_OFFER_COOKIE_MAX_AGE, bumpOfferCookie, isTimedOffer, readBumpOffer, signBumpOffer } from '@/lib/orders/bump-offer';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import type { OrderBumpWithProduct } from '@/types/order-bump';
import { checkRateLimit } from '@/lib/rate-limiting';

export async function GET(request: NextRequest) {
  try {
    // Rate limiting: 60 requests per minute (prevents scraping)
    const rateLimitOk = await checkRateLimit('order_bumps', 60, 60);
    if (!rateLimitOk) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again later.' },
        { status: 429 }
      );
    }

    const { searchParams } = new URL(request.url);
    const productId = searchParams.get('productId');

    if (!productId) {
      return NextResponse.json(
        { error: 'productId query parameter is required' },
        { status: 400 }
      );
    }

    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(productId)) {
      return NextResponse.json(
        { error: 'Invalid productId format' },
        { status: 400 }
      );
    }

    const supabase = await createClient();

    // Call database function to get active order bumps
    const { data, error } = await supabase.rpc('get_product_order_bumps', {
      product_id_param: productId,
    });

    if (error) {
      console.error('Error fetching order bumps:', error);
      return NextResponse.json(
        { error: 'Failed to fetch order bumps' },
        { status: 500 }
      );
    }

    // The RPC includes each bump product's VAT settings, so the checkout total uses the same per-line rules as
    // the charge. A counted special price starts at this first showing and ends at the signed deadline.
    const started: { bumpId: string; deadline: number }[] = [];
    const now = Date.now();
    const rows = (data ?? []) as OrderBumpWithProduct[];
    // The checkout shows the consent field of an add-on as soon as it is picked. Visitors have no right to these
    // columns; only the add-ons the RPC has just shown are read.
    const { data: consents, error: consentError } = rows.length
      ? await createAdminClient().from('products').select('id, delivery_consent_required, delivery_consent_text_pl, delivery_consent_text_en').in('id', rows.map(row => row.bump_product_id))
      : { data: [], error: null };
    if (consentError) return NextResponse.json({ error: 'Failed to fetch order bumps' }, { status: 500 });
    const consentOf = new Map((consents ?? []).map(({ id, ...fields }) => [id, fields]));
    const offers = rows.map(row => ({ ...row, ...consentOf.get(row.bump_product_id) })).map(offer => {
      if (!isTimedOffer(offer)) return { ...offer, urgency_duration_minutes: null };
      let deadline = readBumpOffer(offer.bump_id, request.cookies.get(bumpOfferCookie(offer.bump_id))?.value);
      if (deadline === null) {
        deadline = now + offer.urgency_duration_minutes! * 60_000;
        started.push({ bumpId: offer.bump_id, deadline });
      }
      return deadline > now
        ? { ...offer, offer_seconds_left: Math.ceil((deadline - now) / 1000) }
        : { ...offer, bump_price: offer.original_price, urgency_duration_minutes: null };
    });
    const response = NextResponse.json(offers, { headers: { 'Cache-Control': 'no-store' } });
    // `none` also reaches a checkout shown in a frame on the seller's page.
    const secure = request.nextUrl.protocol === 'https:';
    for (const { bumpId, deadline } of started) {
      response.cookies.set(bumpOfferCookie(bumpId), signBumpOffer(bumpId, deadline), {
        httpOnly: true, secure, sameSite: secure ? 'none' : 'lax', path: '/', maxAge: BUMP_OFFER_COOKIE_MAX_AGE,
      });
    }
    return response;
  } catch (error) {
    console.error('Order bumps API error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
