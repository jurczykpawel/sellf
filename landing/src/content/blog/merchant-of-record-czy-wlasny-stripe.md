---
title: "Merchant of record co to i kiedy się opłaca"
keyword: "merchant of record co to"
description: "Merchant of record to firma, która sprzedaje w Twoim imieniu i rozlicza podatek. Policz, ile to kosztuje przy kursie za 500 zł i kiedy warto."
date: 2026-12-29
topic: comparisons
cover:
  product: "Kurs wideo"
  price: "500 zł"
  button: "Porównaj"
  result: "Kto płaci podatek"
draft: true
---

Merchant of record co to jest? To firma, która sprzedaje klientowi zamiast Ciebie, wystawia dokument i rozlicza podatek od sprzedaży. Własny Stripe jest tańszy i daje BLIK, a oddanie podatku kosztuje dodatkowe 3,5% ceny i ma sens przy sprzedaży do wielu krajów.

<figure class="film">
<player-stack src="/assets/blog/merchant-of-record-czy-wlasny-stripe/film-pl.mp4" poster="/assets/blog/merchant-of-record-czy-wlasny-stripe/film-pl.webp" title="Włączenie Managed Payments dla kursu w Sellfie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/merchant-of-record-czy-wlasny-stripe/film-pl.webp" src="/assets/blog/merchant-of-record-czy-wlasny-stripe/film-pl.mp4"></video></noscript>
<figcaption>Ustawienie trybu płatności dla kursu i kasa klientki, na wymyślonych danych.</figcaption>
</figure>

W Sellfie wybierasz to osobno przy każdym produkcie. Jeden kurs możesz sprzedawać sam, a drugi oddać Stripe.

## Merchant of record: co to znaczy w praktyce?

Przy zwykłej sprzedaży sprzedawcą jesteś Ty. Ty wystawiasz fakturę i Ty rozliczasz podatek. W trybie Managed Payments Stripe sprzedaje kurs pod marką Link: wystawia dokument i płaci podatek w krajach ze [swojej listy](https://docs.stripe.com/payments/managed-payments/tax-compliance). Kurs nadal dostarczasz Ty i to do Ciebie klientka pisze w sprawie lekcji. W krajach spoza listy obowiązki mogą zostać po Twojej stronie, więc szczegóły zostaw księgowej.

## Ile kosztuje oddanie podatku przy kursie za 500 zł?

Przykład: Agnieszka sprzedaje kurs akwareli za 500 zł, a część klientek mieszka za granicą. Liczymy standardową kartę z Europy, według [cennika Stripe](https://stripe.com/en-pl/managed-payments/pricing) z 29.12.2026.

| Od jednej sprzedaży | Zwykła sprzedaż | Managed Payments |
|---|---:|---:|
| Obsługa karty (1,5% i 1 zł) | 8,50 zł | 8,50 zł |
| Managed Payments (3,5%) | 0 zł | 17,50 zł |
| Razem | 8,50 zł | 26,00 zł |

Przy 20 sprzedażach w miesiącu płacisz 170 zł albo 520 zł, czyli o 350 zł więcej. Twoje konto może mieć inne stawki, a inne karty kosztują więcej. Podatku w tym rachunku nie ma.

## Kiedy własny Stripe, a kiedy oddać podatek?

- **Wszyscy kupujący są z Polski.** Zostań przy własnym Stripe. Płacisz mniej, a klientki mogą wybrać BLIK.
- **Kurs kupują w ośmiu krajach.** Oddanie podatku oszczędza Ci pilnowania zagranicznych przepisów.
- **Masz oba typy produktów.** Każdy dostaje swój tryb, na przykład kurs dla zagranicy w Managed Payments, a konsultacje w zwykłej sprzedaży.

## Jak włączyć to w Sellfie?

Najpierw włącz usługę na swoim koncie Stripe. Stripe sam decyduje, czy konto się kwalifikuje. Potem w panelu sklepu:

1. Wejdź w **Ustawienia**, **Płatności**, sekcja **Tryb płatności**.
2. Zaznacz **Udostępnij Managed Payments w tym sklepie** i kliknij **Zapisz**.

<figure><img src="/assets/blog/merchant-of-record-czy-wlasny-stripe/pl/krok-1-ustawienie.webp" alt="Sekcja Tryb płatności z zaznaczonym udostępnieniem Managed Payments" width="1440" height="969" loading="lazy"></figure>

3. Otwórz produkt i pod ceną wybierz **Managed Payments**.
4. W polu **Co kupujący dostaje?** wybierz **Kurs wideo do oglądania online** i kliknij **Aktualizuj produkt**.

<figure><img src="/assets/blog/merchant-of-record-czy-wlasny-stripe/pl/krok-2-tryb.webp" alt="Kurs z wybranym Managed Payments, kategorią kursu wideo i wyliczeniem opłat przy 500 zł" width="1440" height="834" loading="lazy"></figure>

Pod wyborem widać wyliczenie opłat przy Twojej cenie. Ten tryb działa przy jednorazowej sprzedaży produktów cyfrowych z ceną brutto. Abonamenty, wydarzenia, „zapłać, ile chcesz”, przelew, BLIK i Przelewy24 zostają przy zwykłej sprzedaży.

## Co widzi klientka?

Przed płatnością dowiaduje się, że płatność i dokument obsługuje Link. Płaci kartą, dokument dostaje od Link, a dostęp do kursu od Twojego sklepu. Na wyciągu zobaczy nazwę zaczynającą się od `LINK.COM*`.

<figure><img src="/assets/blog/merchant-of-record-czy-wlasny-stripe/pl/krok-3-kasa.webp" alt="Kasa kursu z informacją, że płatność i dokument obsługuje Link" width="974" height="1200" loading="lazy" class="phone"></figure>

Wybierasz dopiero dostawcę? Porównaj [Stripe i Paddle](/blog/stripe-czy-paddle/) i zobacz, [ile kosztuje sprzedaż produktów cyfrowych](/blog/ile-kosztuje-sprzedaz-produktow-cyfrowych/). Sellf nie bierze prowizji od sprzedaży, a [plany znajdziesz tutaj](/#pricing). Dokładne zasady trybu opisuje [dokumentacja](https://docs.sellf.app/pl/payment-mode/).
