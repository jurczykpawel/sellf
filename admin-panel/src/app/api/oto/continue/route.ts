import { NextRequest, NextResponse } from 'next/server';
import { getPublicBaseUrl } from '@/lib/utils/canonical-url';
import { offerCookieName, offerCookieValue, openOfferTicket } from '@/lib/payment/offer-prefill';

/** From the page after payment to the offer: sets the offer cookies of the sealed ticket and redirects. */
export async function GET(request: NextRequest) {
  const base = getPublicBaseUrl();
  const ticket = openOfferTicket(request.nextUrl.searchParams.get('t') ?? '');
  const response = NextResponse.redirect(new URL(ticket?.to ?? '/', base), 303);
  response.headers.set('Cache-Control', 'no-store');
  for (const offer of ticket?.offers ?? []) {
    response.cookies.set({
      name: offerCookieName(offer.slug), value: offerCookieValue(ticket!.buyer), maxAge: offer.maxAge,
      httpOnly: true, secure: base.startsWith('https:'), sameSite: 'lax', path: '/',
    });
  }
  return response;
}
