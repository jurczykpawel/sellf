---
title: "Prowizja Gumroad a Sellf: co wychodzi taniej?"
keyword: "prowizja Gumroad"
description: "Prowizja Gumroad i opłata za kartę przy 50 sprzedażach po 79 zł w porównaniu z Sellfem: Stripe, serwer, VAT i próg, od którego Sellf się opłaca."
date: 2026-12-23
topic: comparisons
cover:
  product: "50 e-booków po 79 zł"
  price: "3950 zł"
  button: "Policz prowizje"
  result: "Gumroad czy własny sklep"
draft: true
---

Prowizja Gumroad przy sprzedaży z Twojego linku to 10% i 0,50 $, a osobno płacisz za obsługę karty. Przy 50 sprzedażach po 79 zł to około 676 zł miesięcznie. Sellf ze Stripe i serwerem kosztuje w tym samym przykładzie około 134 zł.

<figure class="film">
<player-stack src="/assets/blog/alternatywa-dla-gumroad/film-pl.mp4" poster="/assets/blog/alternatywa-dla-gumroad/film-pl.webp" title="Sprzedaż za 79 zł w Sellfie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/alternatywa-dla-gumroad/film-pl.webp" src="/assets/blog/alternatywa-dla-gumroad/film-pl.mp4"></video></noscript>
<figcaption>Zakup za 79 zł i zamówienie z pełną kwotą w panelu Sellfa, na wymyślonych danych.</figcaption>
</figure>

## Prowizja Gumroad a Sellf: co wychodzi taniej przy 50 sprzedażach?

Przykład: Ola sprzedaje e-book z szablonami za 79 zł, 50 razy w miesiącu, przez własne linki. To 3950 zł przychodu. Cenniki sprawdzone 23.12.2026: [Gumroad](https://gumroad.com/pricing), [opłaty Gumroad w pomocy](https://gumroad.com/help/article/66-gumroads-fees), [Stripe](https://stripe.com/en-pl/pricing) i [serwer DigitalOcean](https://www.digitalocean.com/pricing/droplets).

| Koszt miesiąca | Gumroad | Sellf |
|---|---|---|
| Prowizja platformy | 498,86 zł | 0 zł |
| Obsługa karty | 176,86 zł | 109,25 zł |
| Serwer | 0 zł | 24,93 zł |
| Razem | 675,72 zł | 134,18 zł |
| Zostaje Oli | 3274,28 zł | 3815,82 zł |

Skąd te liczby:

- Gumroad: 10% to 395 zł, a 50 razy 0,50 $ to 103,86 zł. Karta: 2,9% i 0,30 $ od sprzedaży.
- Sellf: Stripe bierze 1,5% i 1 zł od standardowej karty z Europejskiego Obszaru Gospodarczego.
- Serwer: 6 $ miesięcznie za mały serwer z 1 GB pamięci, baza w darmowym planie Supabase.
- Założenie: 1 $ to 4,1542 zł (kurs NBP z 23.12.2026).

Jeśli karty Twoich klientów są spoza Europy albo płacą przez PayPal, stawki będą inne, więc podstaw swoje. Przy tych stawkach Sellf oszczędza na każdej sprzedaży około 11,33 zł. Serwer zwraca się więc **od 3 sprzedaży w miesiącu**. Przy 50 sprzedażach zostaje Ci o 541,54 zł więcej. Rachunek nie obejmuje VAT ani Twojego czasu.

## W czym Gumroad jest lepszy

- **Rozlicza VAT za Ciebie.** Jest sprzedawcą wobec klienta i sam pobiera oraz odprowadza podatki od sprzedaży. W Sellfie robisz to Ty, czasem z księgową, albo Stripe za 3,5% ([Managed Payments](/blog/stripe-czy-paddle/)).
- **Nie potrzebujesz serwera.** Zakładasz konto i dodajesz produkt.
- **Discover przyprowadza klientów.** To katalog produktów Gumroad. Sprzedaż z niego kosztuje 30% z obsługą płatności, czyli 23,70 zł z 79 zł.

Jeśli liczysz na ruch z katalogu, nie chcesz zajmować się podatkami albo sprzedajesz sporadycznie, Gumroad ma sens. Jeśli kupujący przychodzą z Twojego newslettera, profilu albo strony, płacisz prowizję za ludzi, których sam sprowadzasz.

## Jak to wygląda w Sellfie

Dodajesz produkt, wpisujesz cenę i wklejasz link do pliku. Klient płaci kartą, a w panelu widzisz zamówienie z pełną kwotą.

<figure><img src="/assets/blog/alternatywa-dla-gumroad/pl/krok-1-zamowienie.webp" alt="Zamówienie w panelu Sellfa z kwotą 79 zł" width="670" height="144" loading="lazy" class="phone"></figure>

Sellfa instalujesz u siebie i sam go aktualizujesz, więc dolicz na to czas albo osobę, która to zrobi. Klientów i zamówienia z Gumroad można przenieść do Sellfa agentem AI, co wymaga darmowej licencji Registered. Subskrypcji import nie przenosi, więc te zakłada się od nowa.

Jak dodać plik, opisuje [sprzedaż e-booków na własnej stronie](/blog/sprzedaz-plikow-i-ebookow/). Przenosisz się z innej platformy, która kończy działalność? Zobacz [Lemon Squeezy vs Stripe](/blog/alternatywa-dla-lemon-squeezy/).

Sprawdź, [co Sellf daje za darmo i w Pro](/#pricing).
