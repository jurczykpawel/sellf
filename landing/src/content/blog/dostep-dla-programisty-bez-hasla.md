---
title: "Klucz API do sklepu internetowego bez hasła"
keyword: "klucz API do sklepu internetowego"
description: "Klucz API do sklepu internetowego daje programiście dostęp bez Twojego hasła. Zobacz, jak go utworzyć z datą końca, przekazać i później unieważnić."
date: 2026-12-30
topic: integrations
draft: true
cover:
  product: "Kurs chleba na zakwasie"
  price: "129 zł"
  button: "Kup kurs"
  result: "Hasło zostaje u Ciebie"
---

Klucz API do sklepu internetowego to osobne wejście dla programisty, więc hasło do panelu zostaje u Ciebie. W **Klucze API** tworzysz klucz dla tej osoby, z nazwą i datą końca. Po skończonej pracy klikasz unieważnienie i ten klucz przestaje działać.

<figure class="film">
<player-stack src="/assets/blog/dostep-dla-programisty-bez-hasla/film-pl.mp4" poster="/assets/blog/dostep-dla-programisty-bez-hasla/film-pl.webp" title="Klucz dla programisty"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/dostep-dla-programisty-bez-hasla/film-pl.webp" src="/assets/blog/dostep-dla-programisty-bez-hasla/film-pl.mp4"></video></noscript>
<figcaption>Przykład na wymyślonych danych. Strona programisty jest narysowana na potrzeby filmu, ale kursy pobiera ze sklepu.</figcaption>
</figure>

## Jak dać programiście klucz API do sklepu internetowego?

To przykład: Magda sprzedaje kursy pieczenia chleba. Kuba ma wstawić listę jej kursów na swoją stronę. Magda nie daje mu hasła, tylko klucz, czyli długi ciąg znaków, z którym program Kuby może pytać sklep.

1. Otwórz **Klucze API** i kliknij **Utwórz klucz API**.
2. W polu **Nazwa klucza** wpisz, dla kogo i do czego jest, na przykład „Kuba, lista kursów”.
3. W **Uprawnienia** odznacz **Pełny dostęp** i zaznacz tylko **Produkty (odczyt)**. Kuba zobaczy produkty, ale niczego nie zmieni. Zobaczy też linki do materiałów, które kupujący dostaje po zapłacie, więc dawaj klucz osobie, której ufasz.
4. Kliknij **Pokaż opcje zaawansowane** i ustaw **Data wygaśnięcia**. Po tym dniu klucz sam przestaje działać.

   <figure><img src="/assets/blog/dostep-dla-programisty-bez-hasla/pl/klucz.webp" alt="Nowy klucz Kuba, lista kursów z jednym uprawnieniem Produkty (odczyt)" width="931" height="907" loading="lazy" class="phone"></figure>

   <figure><img src="/assets/blog/dostep-dla-programisty-bez-hasla/pl/data.webp" alt="Ustawiona data wygaśnięcia klucza w opcjach zaawansowanych" width="845" height="278" loading="lazy" class="phone"></figure>

5. Kliknij **Utwórz klucz API** i od razu skopiuj klucz. Zobaczysz go tylko raz.

Klucz utworzysz po [darmowej rejestracji sklepu](/#pricing). Wybór uprawnień wymaga **Pro**. Darmowe klucze mają pełny dostęp, także do zwrotów pieniędzy, więc bez Pro dawaj klucz tylko komuś, komu ufasz, i na krótko.

W **Szybkie ustawienia** jest też **Tylko odczyt**. To szerszy zestaw: pokazuje także dane klientów, na przykład adresy e-mail i płatności.

## Jaki klucz do czego i na jak długo?

| Co robi ta osoba | Jaki klucz | Do kiedy |
|---|---|---|
| Wstawia listę kursów na stronę | **Produkty (odczyt)** | do dnia oddania strony |
| Robi raport sprzedaży | **Tylko odczyt** (widać też dane klientów) | do końca pracy nad raportem |
| Dodaje produkty | **Tylko produkty** (może też je zmieniać, publikować i usuwać) | na czas dodawania |
| Łączy sklep na stałe z narzędziem | osobny klucz dla każdego narzędzia | rok, potem sprawdź, czy nadal jest potrzebny |

## Co zobaczy strona programisty?

Program Kuby pyta sklep z serwera jego strony i pokazuje nazwy i ceny kursów. Klucz nie może siedzieć w kodzie strony, bo wtedy widziałby go każdy, kto ją otworzy.

<figure><img src="/assets/blog/dostep-dla-programisty-bez-hasla/pl/strona.webp" alt="Strona Kuby z listą kursów Magdy i cenami" width="936" height="763" loading="lazy" class="phone"></figure>

W tabeli kluczy **Ostatnio użyty** pokazuje, kiedy ktoś ostatnio z klucza skorzystał.

## Jak wyłączyć klucz po pracy?

Przy kluczu kliknij ikonę kosza, a w okienku **Unieważnij klucz**. Działa od razu i nie da się tego cofnąć.

<figure><img class="phone" src="/assets/blog/dostep-dla-programisty-bez-hasla/pl/uniewazniony.webp" alt="Klucz Kuba, lista kursów ze statusem Unieważniony" width="821" height="278" loading="lazy"></figure>

Potrzebujesz nowego klucza w miejsce starego? **Rotuj klucz** daje nowy, a stary działa jeszcze dobę, żeby strona nie stanęła. Gdy klucz wyciekł, wybierz unieważnienie, a nie rotację.

Na co uważać:

- Klucz widać tylko raz. Przekaż go przez menedżer haseł, a nie w zwykłej wiadomości.
- Po utworzeniu zmienisz tylko nazwę klucza. Inne uprawnienia oznaczają nowy klucz.

## Co napisać do programisty?

Gotowa wiadomość:

> Kuba, wstaw proszę na moją stronę listę kursów ze sklepu, z nazwami i cenami. Klucz wysyłam Ci w menedżerze haseł, działa do 13 stycznia i ma tylko odczyt produktów. Trzymaj go na serwerze, nie w kodzie strony. Instrukcja jest tu: https://docs.sellf.app/pl/api/

Klucz do sklepu to co innego niż [klucz Stripe z ograniczeniami](/blog/klucz-stripe-z-ograniczeniami/), który dotyczy płatności. Gdy klucz ma dostać program, a nie człowiek, zajrzyj do wpisu o [agencie AI w sklepie](/blog/agent-ai-w-sklepie/). A jeśli sklep ma sam dawać znać o zakupach, czytaj [skąd wiedzieć, że informacja o zakupie jest prawdziwa](/blog/czy-webhook-o-zakupie-jest-prawdziwy/).
