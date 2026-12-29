---
title: "Płatne funkcje w narzędziu online na stronie"
keyword: "płatne funkcje w narzędziu online"
description: "Płatne funkcje w narzędziu online na Twojej stronie: wklejasz kod z Sellfa, oznaczasz przycisk i kto kupił, ma go włączony. Reszta działa za darmo."
date: 2026-12-29
topic: integrations
cover:
  product: "Kalkulator Pro"
  price: "49 zł"
  button: "Pobierz ofertę"
  result: "Oferta dla kupujących"
draft: true
---

Płatne funkcje w narzędziu online dodasz kodem z Sellfa: wklejasz go na stronę i oznaczasz płatny przycisk. Kto kupił, ma go włączony. Pozostali korzystają z darmowej części i widzą, gdzie dokupić resztę.

<figure class="film">
<player-stack src="/assets/blog/kalkulator-z-platnymi-funkcjami/film-pl.mp4" poster="/assets/blog/kalkulator-z-platnymi-funkcjami/film-pl.webp" title="Darmowy kalkulator z płatnym przyciskiem"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/kalkulator-z-platnymi-funkcjami/film-pl.webp" src="/assets/blog/kalkulator-z-platnymi-funkcjami/film-pl.mp4"></video></noscript>
<figcaption>Kalkulator wyceny na przykładowej stronie, na wymyślonych danych.</figcaption>
</figure>

## Jak dodać płatne funkcje w narzędziu online?

Przykład. Marek jest stolarzem i ma na stronie kalkulator wyceny mebli, z którego korzystają inni stolarze. Liczenie jest darmowe. Gotową ofertę dla klienta pobierają ci, którzy kupili „Kalkulator Pro” za 49 zł.

1. Dodaje w Sellfie produkt „Kalkulator Pro” z ceną 49 zł i wpisuje w jego treści link do kalkulatora.
2. Dopisuje początek adresu swojej strony, na przykład `https://mareksmeble.pl`, do dozwolonych adresów sklepu (`SELLF_EMBED_ALLOWED_ORIGINS`). Przy instalacji sklepu ustawia też `LOGINWALL_SECRET`, jak w [instrukcji](https://docs.sellf.app/pl/deployment-vercel-netlify/).
3. W menu przy produkcie wybiera **Generuj kod blokowania elementów**, klika **Kopiuj kod** i wkleja go w sekcji `<head>` strony z kalkulatorem.

<figure><img src="/assets/blog/kalkulator-z-platnymi-funkcjami/pl/krok-1-kod.webp" alt="Okno z kodem do wklejenia w head strony z kalkulatorem" width="931" height="806" loading="lazy" class="phone"></figure>

4. Oznacza płatny przycisk. Zamiast `kalkulator-pro` wpisuje końcówkę adresu swojego produktu:

```html
<div data-sellf-product="kalkulator-pro">
  <div data-no-session><a href="https://twojsklep.pl/pl/p/kalkulator-pro">Dokup Pro</a></div>
  <div data-no-access><a href="https://twojsklep.pl/pl/p/kalkulator-pro">Dokup Pro</a></div>
</div>
<button data-sellf-feature="kalkulator-pro">Pobierz ofertę</button>
```

## Co widzi stolarz, który trafia na stronę?

Gość liczy wycenę bez logowania. W przykładzie materiał kosztuje 800 zł, a praca to 12 godzin po 90 zł. Razem 1880 zł. Przycisk **Pobierz ofertę** jest zamknięty, a nad nim stoi link do zakupu.

<figure><img src="/assets/blog/kalkulator-z-platnymi-funkcjami/pl/krok-2-gosc.webp" alt="Kalkulator u gościa: wynik 1880 zł, przycisk Pobierz ofertę zamknięty" width="936" height="821" loading="lazy" class="phone"></figure>

Ewa, też stolarka, płaci kartą i potwierdza adres linkiem z maila. Po powrocie na stronę przycisk działa.

<figure><img src="/assets/blog/kalkulator-z-platnymi-funkcjami/pl/krok-3-oferta.webp" alt="Oferta dla klienta na 1880 zł po kliknięciu Pobierz ofertę" width="926" height="439" loading="lazy" class="phone"></figure>

## Co dzieje się na stronie przed zakupem i po nim?

Przy pierwszym wejściu strona na chwilę się pokazuje, przechodzi przez sklep i wraca. Gość nie musi się logować.

Po płatności samo odświeżenie nie wystarczy. Przycisk włącza się, gdy Ewa kliknie link z maila i wróci na kalkulator.

Kalkulator otwiera się razem ze sklepem. Gdy sklep nie działa, strona z kalkulatorem też się nie otworzy, także darmowa część. Wybierz więc dla sklepu pewny serwer.

## Co warto wiedzieć, zanim to wystawisz?

Blokada działa w przeglądarce, więc ktoś techniczny może ją obejść. To, co ma dostać wyłącznie kupujący, na przykład gotowy arkusz albo plik, dodaj jako materiał w produkcie. Gdy płatna funkcja działa na Twoim serwerze, programista sprawdzi dostęp po stronie serwera, a gotowe przykłady znajdzie w tym samym oknie pod **Zaawansowane: weryfikacja po stronie serwera**.

## Co zostawić za darmo, a co sprzedać?

Darmowa część rozwiązuje jeden mały problem do końca. Stolarz, który nic nie kupił, nadal zna cenę i może ją podać klientowi po swojemu. Trzy przykłady:

- kalkulator wyceny: liczenie za darmo, gotowa oferta płatna,
- generator jadłospisu: jeden dzień za darmo, cały tydzień płatny,
- test poziomu z języka: wynik za darmo, plan nauki płatny.

Rachunek na przykładzie: 40 osób kupuje po 49 zł, to 1960 zł przed opłatami Stripe.

Jeśli chcesz zamknąć całą stronę, a nie jeden przycisk, zobacz [stronę tylko dla kupujących](/blog/blokada-tresci-na-stronie/). Jeśli sprzedajesz program na komputer z kluczem, zobacz [sprzedaż licencji do aplikacji](/blog/sprzedaz-licencji-do-aplikacji/). Sprawdź też, [co Sellf daje za darmo i w Pro](/#pricing).
