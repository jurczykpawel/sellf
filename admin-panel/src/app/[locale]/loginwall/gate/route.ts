import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { loadAllowedOriginsForProduct } from '@/lib/embed/checkout-embed';
import {
  appendTokenToFragment,
  parseCustomerRedirect,
  rateLimitGuard,
  validateRedirectAgainstAllowlist,
} from '@/lib/loginwall/request';
import { invalidRedirectPage } from '@/lib/loginwall/error-page';
import { signGateToken } from '@/lib/loginwall/token';
import { servesBuyerContent } from '@/lib/payment/product-access-decision';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { getCanonicalOriginOrNull } from '@/lib/utils/canonical-url';

const slugSchema = z.string().regex(/^[a-z0-9-]{1,96}$/);

const querySchema = z.object({
  products: z
    .string()
    .min(1)
    .transform((raw) => raw.split(','))
    .pipe(z.array(slugSchema).min(1).max(20)),
  redirect: z.string().min(1).max(2048),
});

interface ProductRow {
  is_active: boolean;
  archived_at: string | null;
  id: string;
  slug: string;
  seller_id: string | null;
}

interface AccessRow {
  product_id: string;
  access_expires_at: string | null;
}

function jsonError(message: string, status: number): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const parsed = querySchema.safeParse({
    products: request.nextUrl.searchParams.get('products'),
    redirect: request.nextUrl.searchParams.get('redirect'),
  });
  if (!parsed.success) {
    return jsonError('Bad request', 400);
  }

  const limited = await rateLimitGuard('loginwall_gate', 60, 1);
  if (limited) return limited;

  const requested = Array.from(new Set(parsed.data.products));

  const redirectTarget = parseCustomerRedirect(parsed.data.redirect);
  if (!redirectTarget) {
    return invalidRedirectPage(request.nextUrl.pathname);
  }

  const origin = getCanonicalOriginOrNull();
  if (!origin) {
    return jsonError('Server misconfigured', 500);
  }

  const supabase = await createClient();

  const productsResult = await supabase
    .from('products')
    .select('id, slug, seller_id, is_active, archived_at')
    .in('slug', requested);
  const products = (productsResult.data ?? []) as ProductRow[];

  if (products.length === 0) {
    return invalidRedirectPage(request.nextUrl.pathname);
  }

  const sellerIds = new Set(products.map((p) => p.seller_id));
  if (sellerIds.size !== 1) {
    return jsonError('Products span multiple sellers', 400);
  }
  const sellerId = products[0].seller_id;

  const allowedOrigins = await loadAllowedOriginsForProduct(createAdminClient(), sellerId);
  if (!validateRedirectAgainstAllowlist(redirectTarget.origin, allowedOrigins)) {
    return invalidRedirectPage(request.nextUrl.pathname);
  }

  const secret = process.env.LOGINWALL_SECRET;
  if (!secret) {
    return jsonError('Server misconfigured', 500);
  }

  const { data: userData } = await supabase.auth.getUser();
  const user = userData.user;

  let owned: string[] = [];
  if (user) {
    const productIds = products.map((p) => p.id);
    const accessResult = await supabase
      .from('user_product_access')
      .select('product_id, access_expires_at')
      .eq('user_id', user.id)
      .in('product_id', productIds);
    const access = (accessResult.data ?? []) as AccessRow[];
    const now = Date.now();
    const ownedIds = new Set(
      access
        .filter((a) => !a.access_expires_at || new Date(a.access_expires_at).getTime() > now)
        .map((a) => a.product_id),
    );
    owned = products.filter((p) => ownedIds.has(p.id) && servesBuyerContent(p)).map((p) => p.slug);
  }

  const { token } = signGateToken({
    userId: user?.id ?? '',
    authenticated: !!user,
    requested,
    owned,
    audience: redirectTarget.origin,
    secret,
  });

  return NextResponse.redirect(appendTokenToFragment(new URL(redirectTarget.toString()), token), 307);
}
