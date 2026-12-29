---
title: "Sprzedaż usług cyfrowych do firmy z UE: VAT"
keyword: "sprzedaż usług cyfrowych do firmy z UE VAT"
description: "Sprzedaż usług cyfrowych do firmy z UE: kto płaci VAT, co wpisuje kupujący w kasie i jak ustawić Stripe Tax w sklepie. Z przykładem i tabelą kwot."
date: 2026-12-29
topic: payments
cover:
  product: "Szablony umów"
  price: "200 zł netto"
  field: "DE123456789"
  button: "Zapłać"
  result: "Bez VAT"
draft: true
---

Sprzedaż usług cyfrowych do firmy z UE to zwykle cena bez VAT: podatek rozlicza kupujący, to odwrotne obciążenie. Potrzebujesz jego numeru VAT UE. Sklep zbiera go w kasie, a w trybie Stripe Tax Stripe sam zdejmuje VAT, gdy warunki są spełnione.

<figure class="film">
<player-stack src="/assets/blog/sklep-z-ofertami-dla-zagranicy/film-pl.mp4" poster="/assets/blog/sklep-z-ofertami-dla-zagranicy/film-pl.webp" title="VAT dla firmy z Niemiec w sklepie Sellf"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/sklep-z-ofertami-dla-zagranicy/film-pl.webp" src="/assets/blog/sklep-z-ofertami-dla-zagranicy/film-pl.mp4"></video></noscript>
<figcaption>Autorka szablonów włącza Stripe Tax, a agencja z Berlina kupuje bez VAT. Na wymyślonych danych.</figcaption>
</figure>

## Sprzedaż usług cyfrowych do firmy z UE: co z VAT?

Przykład: Ola sprzedaje szablony umów po angielsku za 200 zł netto. Kupuje je agencja z Berlina. Agencja zaznacza **Chcę fakturę na firmę** i wpisuje numer w polu **NIP lub numer VAT UE**. Sklep sprawdza numer w unijnej bazie VIES.

| Kto kupuje | Ile płaci |
|---|---|
| Firma z Polski | 200 zł i 46 zł VAT, razem 246 zł |
| Firma z Niemiec z dobrym numerem | 200 zł, bez VAT |
| Firma z Niemiec z błędnym numerem | 200 zł i 38 zł VAT, razem 238 zł |
| Osoba prywatna z Niemiec | 200 zł i 38 zł VAT, razem 238 zł |

Osobie prywatnej z zagranicy po przekroczeniu unijnego progu liczy się VAT jej kraju, więc Stripe potrzebuje Twojej rejestracji do tego podatku.

Numeru, którego baza nie zna, sklep nie przekazuje do Stripe, więc VAT zostaje. Gdy baza akurat nie odpowiada, zakup idzie dalej, a przy zamówieniu zostaje informacja.

Przed pierwszą sprzedażą za granicę zrób dwa próbne zakupy w trybie testowym: jeden jako firma z Polski, drugi jako firma z innego kraju UE. Sprawdź, jaką kwotę widzi kupujący i jaką zapisuje zamówienie. Jeśli coś się nie zgadza, popraw ustawienia w Stripe, zanim ktoś zapłaci naprawdę.

Numer VAT w Niemczech zaczyna się od DE, we Francji od FR, w Grecji od EL. Gdy kupujący pominie litery, kasa dopisze je sama. Krajowy numer bez prefiksu innego kraju nie zdejmuje VAT, więc polska firma płaci jak zwykle.

## Jak to ustawić w Stripe i w sklepie?

1. W Stripe wpisz adres swojej firmy.
2. Dodaj kraje, w których masz rejestrację podatkową.
3. W [ustawieniach podatków](https://dashboard.stripe.com/settings/tax) ustaw domyślny kod podatkowy (**Preset product tax code**), czyli to, co zwykle sprzedajesz. Zrób to przed włączeniem Stripe Tax w sklepie, bo bez kodu kasa nie przyjmie płatności.
4. W sklepie otwórz **Ustawienia → Płatności**, a w części **Podatki i Checkout** wybierz **Stripe Tax**.

<figure><img src="/assets/blog/sklep-z-ofertami-dla-zagranicy/pl/krok-1-tryb.webp" alt="Ustawienia sklepu z wybranym trybem Stripe Tax" width="800" height="800" loading="lazy" class="phone"></figure>

Od tej chwili stawka wpisana przy produkcie nie liczy się, a o podatku decyduje Stripe. Przy **Stałej stawce** sklep dolicza tę samą stawkę także firmie z zagranicy, a numer VAT tylko zapisuje.

<figure><img src="/assets/blog/sklep-z-ofertami-dla-zagranicy/pl/krok-2-kasa.webp" alt="Kasa agencji z Berlina z numerem VAT i danymi firmy" width="800" height="800" loading="lazy" class="phone"></figure>

Agencja płaci, a po zakupie Ola widzi numer w **Płatnościach**, przy zamówieniu.

<figure><img src="/assets/blog/sklep-z-ofertami-dla-zagranicy/pl/krok-3-zamowienie.webp" alt="Szczegóły płatności z nazwą agencji i numerem VAT" width="800" height="800" loading="lazy" class="phone"></figure>

Stripe Tax kosztuje od 0,5% płatności w krajach, w których masz rejestrację ([cennik Stripe](https://stripe.com/en-pl/tax/pricing), sprawdzony 29 grudnia 2026). Sklep zbiera numer i go sprawdza, a Stripe liczy podatek. Deklarację składasz Ty.

Co wpisać na fakturze przy takiej sprzedaży, potwierdź z księgową. Zasady odwrotnego obciążenia opisuje [Komisja Europejska](https://europa.eu/youreurope/business/finance-and-tax/vat/cross-border-vat/index_pl.htm).

Sprzedajesz polskim firmom? Zobacz [dane firmy po NIP](/blog/faktura-po-nipie/). Działasz bez VAT? Jest wpis o [fakturze ze zwolnieniem](/blog/faktura-ze-zwolnieniem-z-vat/), a o płatności przelewem [przelew i faktura dla firmy](/blog/przelew-i-faktura-dla-firmy/). Zobacz też, [co Sellf daje za darmo i w Pro](/#pricing).
