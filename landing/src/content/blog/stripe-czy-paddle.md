---
title: "Stripe czy Paddle: kto płaci VAT i ile to kosztuje"
keyword: "stripe czy paddle"
description: "Stripe czy Paddle przy sprzedaży programu: opłaty na przykładzie 100 zł, kto rozlicza VAT, co ze Stripe Managed Payments i BLIK-iem, i co wybrać."
date: 2026-12-25
topic: comparisons
cover:
  product: "Program do faktur"
  price: "100 zł"
  button: "Porównaj opłaty"
  result: "Stripe czy Paddle"
draft: true
---

Stripe czy Paddle? Jeśli sprzedajesz głównie w Polsce i masz księgową, wybierz własny Stripe: płacisz mniej, a VAT rozliczasz jak resztę firmy. Jeśli sprzedajesz program do wielu krajów i nie chcesz zajmować się VAT, wybierz Paddle albo Stripe Managed Payments: wtedy to oni są sprzedawcą na dokumencie.

<figure class="film">
<player-stack src="/assets/blog/stripe-czy-paddle/film-pl.mp4" poster="/assets/blog/stripe-czy-paddle/film-pl.webp" title="Sprzedaż programu w Sellfie na własnym Stripe"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/stripe-czy-paddle/film-pl.webp" src="/assets/blog/stripe-czy-paddle/film-pl.mp4"></video></noscript>
<figcaption>Zakup programu i płatność w panelu Sellfa, na wymyślonych danych.</figcaption>
</figure>

## Stripe czy Paddle: kto rozlicza VAT?

Stripe to bramka płatności: pieniądze są Twoje, a sprzedawcą jesteś Ty. Dodatek Stripe Tax policzy i pobierze podatek, ale deklarację składasz sam. Paddle działa jako „merchant of record”: na dokumencie sprzedawcą jest Paddle, więc to Paddle płaci VAT, obsługuje spory i pilnuje podatków w krajach kupujących. Jak to zaksięgować u Ciebie, zapytaj księgową.

## Ile zapłacisz od sprzedaży za 100 zł?

Marek sprzedaje program do faktur za 100 zł, klienci płacą kartą z EOG. Ceny z [cennika Stripe](https://stripe.com/en-pl/pricing), [cennika Stripe Tax](https://stripe.com/en-pl/tax/pricing), [Managed Payments](https://stripe.com/en-pl/managed-payments/pricing) i [cennika Paddle](https://www.paddle.com/pricing), sprawdzone 25.12.2026. Kurs dolara: 4,1542 zł (NBP, 23.12.2026).

| Droga | 1 sprzedaż | 10 | 50 | 200 |
|---|---|---|---|---|
| Własny Stripe (1,5% i 1 zł) | 2,50 zł | 25 zł | 125 zł | 500 zł |
| Stripe i Stripe Tax (dodatkowo 0,5%) | 3,00 zł | 30 zł | 150 zł | 600 zł |
| Stripe Managed Payments (dodatkowo 3,5%) | 6,00 zł | 60 zł | 300 zł | 1200 zł |
| Paddle (5% i 0,50 $) | 7,08 zł | 70,77 zł | 353,86 zł | 1415,42 zł |

W tabeli nie ma VAT, przewalutowania ani kosztu serwera. Paddle kosztuje o około 4,58 zł więcej od każdej sprzedaży niż własny Stripe. Policzmy to na przykładzie: jeśli rozliczanie zagranicznego VAT kosztuje Cię 200 zł miesięcznie (kwota przykładowa), Paddle wychodzi taniej do 43 sprzedaży, a od 44 taniej wychodzi własny Stripe.

## Komu pasuje własny Stripe

- Sprzedajesz głównie w Polsce i masz już księgową.
- Sprzedajesz również rzeczy inne niż program, na przykład konsultacje. Paddle ich nie przyjmuje, jeśli nie są częścią oprogramowania ([lista Paddle](https://www.paddle.com/help/start/intro-to-paddle/what-am-i-not-allowed-to-sell-on-paddle)).
- Chcesz płacić najmniej od sprzedaży i sam pilnować podatków.

## Komu pasuje Paddle

- Sprzedajesz program ludziom z wielu krajów i nie chcesz rejestrować się w nich do VAT.
- Chcesz, żeby spory i pytania o płatność brał na siebie ktoś inny.
- Sprzedajesz subskrypcję i nie chcesz budować kasy od zera: Paddle daje kasę osadzaną na Twojej stronie.

Paddle wypłaca pieniądze raz w miesiącu, od 100 $ na koncie, a w części krajów dolicza 15 $ za przelew SWIFT ([zasady wypłat](https://www.paddle.com/help/manage/get-paid/when-and-how-do-i-get-paid)). Paddle przyjmuje też BLIK przy jednorazowych płatnościach w złotówkach od klientów z Polski ([dokumentacja Paddle](https://developer.paddle.com/concepts/payment-methods/blik/)).

## Trzecia możliwość: Stripe Managed Payments

Możesz zostać przy Stripe i mimo to oddać VAT. W Managed Payments Stripe jest sprzedawcą na dokumencie, rozlicza podatek w obsługiwanych krajach i bierze spory. Płacisz 3,5% od transakcji obok zwykłej opłaty Stripe. Obejmuje firmy między innymi z Polski, po sprawdzeniu przez Stripe, oraz produkty cyfrowe: programy, e-booki, nagrania i kursy online. Nie obejmuje towarów, usług ani wydarzeń na żywo ([zasady](https://docs.stripe.com/payments/managed-payments/eligibility)). Ważne dla polskich sprzedawców: [BLIK nie działa z Managed Payments](https://docs.stripe.com/payments/blik).

## A Sellf?

Sellf to sklep na Twoim własnym Stripe. Daje stronę produktu, dostawę pliku po zapłacie, konto kupującego, kody rabatowe i raport, a od sprzedaży nie bierze prowizji. Klucze licencyjne do programów są w płatnej wersji Pro.

VAT rozliczasz sam albo oddajesz go Stripe. W Sellfie wybierasz to przy każdym produkcie: **Zwykła sprzedaż** albo **Managed Payments**. Ta druga działa przy jednorazowej sprzedaży produktów cyfrowych, a klient płaci wtedy kartą, bez BLIK-a ([jak ją włączyć](https://docs.sellf.app/pl/payment-mode/)). Sprzedajesz program w abonamencie i chcesz oddać VAT? Weź Paddle. Serwer dla Sellfa zapewniasz Ty. Tak wygląda sprzedaż Marka w panelu Sellfa:

<figure><img src="/assets/blog/stripe-czy-paddle/pl/krok-1-platnosci.webp" alt="Płatności w panelu z jednym zakupem i pełną kwotą 100 zł" width="907" height="787" loading="lazy" class="phone"></figure>

Wybierasz między platformami, które rozliczają podatek? Zobacz [alternatywę dla Lemon Squeezy](/blog/alternatywa-dla-lemon-squeezy/). Liczysz prowizje od plików? Pomogą [koszt sprzedaży produktów cyfrowych](/blog/ile-kosztuje-sprzedaz-produktow-cyfrowych/) i [Gumroad czy Payhip](/blog/gumroad-czy-payhip/). Zobacz też, [co Sellf daje za darmo i w Pro](/#pricing).
