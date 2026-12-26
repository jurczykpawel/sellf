---
title: "Wyzwanie 30 dni: jak sprzedać dostęp na miesiąc"
keyword: "wyzwanie 30 dni"
description: "Wyzwanie 30 dni w Sellfie: wpisujesz 30 dni w produkcie, każdy kupujący dostaje własny termin, a po nim dostęp zamyka się sam i można kupić ponownie."
date: 2026-12-24
topic: products
cover:
  product: "30 dni bez mięsa"
  price: "80 zł"
  field: "dostęp na 30 dni"
  button: "Dołącz"
  result: "30 dni"
draft: true
---

Wyzwanie 30 dni sprzedasz tak: w produkcie wpisujesz 30 dni dostępu. Każdy kupujący dostaje własny termin, liczony od zakupu. Po nim materiały zamykają się same, a kupujący może kupić je ponownie.

<figure class="film">
<player-stack src="/assets/blog/dostep-na-czas/film-pl.mp4" poster="/assets/blog/dostep-na-czas/film-pl.webp" title="Dostęp na 30 dni w Sellfie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/dostep-na-czas/film-pl.webp" src="/assets/blog/dostep-na-czas/film-pl.mp4"></video></noscript>
<figcaption>Od pola z liczbą dni po ekran po terminie, na wymyślonych danych.</figcaption>
</figure>

## Jak sprzedać wyzwanie 30 dni z dostępem na miesiąc?

Marta otwiera wyzwanie „30 dni gotowania bez mięsa” za 80 zł. Chce, żeby każdy miał przepisy przez 30 dni od zakupu.

1. Dodaje produkt i w sekcji **Co dostaje klient** wpisuje przepisy.
2. W polu **Domyślny czas dostępu (dni)** wpisuje 30. Puste pole oznacza dostęp bez końca.
3. Zapisuje produkt i wysyła czytelnikom link.

<figure><img src="/assets/blog/dostep-na-czas/pl/krok-1-pole.webp" alt="Pole Domyślny czas dostępu z wpisaną liczbą 30" width="802" height="365" loading="lazy" class="phone"></figure>

Na stronie sklepu przy produkcie widać znaczek z liczbą dni, więc kupujący wie przed zapłatą, na jak długo dostaje dostęp.

## Co widzi kupująca

Po zakupie Ania otwiera **Moje produkty** i widzi napis „Wygasa” z datą i godziną. Tę samą datę ma na stronie z przepisami.

<figure><img src="/assets/blog/dostep-na-czas/pl/krok-2-data.webp" alt="Lista Moje produkty z datą wygaśnięcia dostępu" width="821" height="1022" loading="lazy" class="phone"></figure>

Gdy termin minie, zamiast przepisów pojawia się „Dostęp wygasł” i przycisk „Kup ponownie” z ceną. Ania klika, płaci i dostaje kolejne 30 dni. Przed końcem terminu nie kupi drugi raz tego samego, więc przedłuża dopiero po nim. Ty możesz też sam ustawić jej inną datę w panelu **Użytkownicy**.

<figure><img src="/assets/blog/dostep-na-czas/pl/krok-3-wygasl.webp" alt="Ekran Dostęp wygasł z przyciskiem Kup ponownie" width="936" height="1699" loading="lazy" class="phone"></figure>

Sellf nie wysyła przypomnienia przed końcem dostępu, dlatego napisz o terminie już w mailu z zaproszeniem. Gdy dostęp się skończy, Sellf może dać znać Twojemu programowi do maili przez [webhook](https://docs.sellf.app/pl/webhooks/) (potrzebna darmowa rejestracja licencji).

## Gdy wszyscy zaczynają tego samego dnia

Marta rusza z gotowaniem 8 stycznia. W sekcji **Sprzedaż i rozliczenia** ustawia **Dostępny od** na 1 stycznia, 0:00 i **Dostępny do** na 7 stycznia, 23:59, a w czasie dostępu wpisuje 37 dni. Dzięki temu także osoba, która kupiła pierwszego dnia, ma przepisy do końca wyzwania. Kto kupił później, ma je odrobinę dłużej. Po zamknięciu sprzedaży kupujący nadal widzą materiały do swojego terminu.

## Drugi przykład: jadłospis na miesiąc

Dietetyczka sprzedaje jadłospis na styczeń jako osobny produkt z 30 dniami dostępu. W lutym dodaje nowy jadłospis. Klientka, która chce dalej, kupuje kolejny.

## Ile zostaje z 40 sprzedaży

To przykład, a nie wynik klientki. Stripe za standardową kartę z Europejskiego Obszaru Gospodarczego bierze 1,5% i 1 zł ([cennik Stripe](https://stripe.com/en-pl/pricing), sprawdzony 24.12.2026).

| | 40 sprzedaży po 80 zł |
|---|---|
| Przychód | 3200 zł |
| Opłata Stripe | 88 zł |
| **Zostaje** | **3112 zł** |

Sellf nie bierze prowizji. Rachunek nie obejmuje VAT ani kosztu serwera, na którym działa Twój sklep.

## Kiedy lepszy jest abonament

Jeśli co miesiąc dokładasz nowe przepisy i chcesz, żeby klientka płaciła sama, bez klikania, wybierz [sprzedaż abonamentu](/blog/sprzedaz-abonamentu/). Dostęp na 30 dni pasuje, gdy wyzwanie ma początek i koniec, a kupujący płaci raz. Zobacz też, [co Sellf daje za darmo i w Pro](/#pricing).
