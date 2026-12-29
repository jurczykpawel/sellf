---
title: "Zwrot płatności przelewem: jak go rozliczyć"
keyword: "zwrot płatności przelewem"
description: "Zwrot płatności przelewem w Sellfie: najpierw odsyłasz pieniądze ze swojego banku, potem zapisujesz zwrot. Cała kwota kończy dostęp, część go zostawia."
date: 2026-12-29
topic: payments
cover:
  product: "Kurs arkuszy"
  price: "480 zł"
  button: "Zapisz zwrot"
  result: "częściowy zwrot"
draft: true
---

Zwrot płatności przelewem rozliczasz w dwóch krokach: najpierw odsyłasz pieniądze ze swojego banku, a potem zapisujesz to w sklepie, w **Płatnościach**. Kolejność jest ważna, bo pełny zwrot zapisany w panelu od razu kończy dostęp klienta.

<figure class="film">
<player-stack src="/assets/blog/zwrot-przy-przelewie/film-pl.mp4" poster="/assets/blog/zwrot-przy-przelewie/film-pl.webp" title="Częściowy zwrot przelewem krok po kroku"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/zwrot-przy-przelewie/film-pl.webp" src="/assets/blog/zwrot-przy-przelewie/film-pl.mp4"></video></noscript>
<figcaption>Od przelewu do częściowego zwrotu, na wymyślonych danych.</figcaption>
</figure>

## Klient chce pieniądze z powrotem: jak zrobić zwrot płatności przelewem?

Przykład: Marta sprzedaje kurs obsługi arkuszy za 480 zł. Firma Kasi opłaciła go przelewem, a Marta obiecała wcześniej rabat 100 zł, którego firma nie dostała. Marta odsyła więc 100 zł.

1. Zrób przelew ze swojego banku. Sklep nie zbiera numerów kont klientów, więc sprawdź, z jakiego rachunku przyszła wpłata, w historii swojego banku. Możesz też o numer po prostu zapytać.
2. Otwórz **Płatności** i przy zamówieniu kliknij **Zwrot**.
3. W polu **Powód zwrotu** wybierz **Prośba klienta**.
4. Wpisz kwotę 100. Puste pole oznacza zwrot całej kwoty, która została.
5. Zaznacz **Kwota 100,00 zł została odesłana kupującemu przelewem** i kliknij **Zapisz zwrot**.

W tym oknie wybierasz powód, wpisujesz kwotę i potwierdzasz przelew:

<figure><img src="/assets/blog/zwrot-przy-przelewie/pl/krok-1-zwrot.webp" alt="Okno zwrotu z kwotą 100 zł i zaznaczonym potwierdzeniem przelewu" width="926" height="1478" loading="lazy" class="phone"></figure>

Zamówienie ma teraz status **Częściowo zwrócona**, a w nim zostaje 380 zł. Kasia dalej ogląda kurs.

Tak wygląda to zamówienie na liście płatności:

<figure><img src="/assets/blog/zwrot-przy-przelewie/pl/krok-2-status.webp" alt="Płatności z zamówieniem częściowo zwróconym" width="950" height="636" loading="lazy"></figure>

## Co widzi klient

W **Moich zakupach** przy kursie pojawia się **Częściowo zwrócono** albo, po zwrocie całej kwoty, **Zwrócono**. O zwrocie napisz klientowi od siebie: Sellf nie wysyła o nim maila, choć [możesz podłączyć automatyzację](https://docs.sellf.app/pl/buyer-emails/).

Kasia widzi przy kursie zwróconą kwotę:

<figure><img src="/assets/blog/zwrot-przy-przelewie/pl/krok-3-kupujacy.webp" alt="Moje zakupy klientki z kursem częściowo zwróconym" width="1056" height="1214" loading="lazy" class="phone"></figure>

Jeśli produkt ma włączone zwroty, klient może sam kliknąć **Poproś o zwrot** w **Moich zakupach**, także po przelewie. Po przelewie bankowym zatwierdzasz prośbę tak: **Zatwierdź**, potwierdzenie przelewu, **Zatwierdź i zapisz zwrot**. Ustawienie próśb opisujemy w [przewodniku o zwrocie kursu online](/blog/przyjmowanie-zwrotow/).

## Co zrobić w której sytuacji?

| Sytuacja | Co robisz | Dostęp |
|---|---|---|
| Klient rezygnuje | odsyłasz całość i zapisujesz pełny zwrot | kończy się |
| Miał dostać rabat | odsyłasz różnicę i zapisujesz częściowy zwrot | zostaje |
| Zapłacił dwa razy | odsyłasz nadwyżkę z banku i nic nie klikasz w sklepie | zostaje |
| Jeszcze nie zapłacił | klikasz **Anuluj zamówienie**, zwrotu nie ma | kończy się, jeśli dostęp był przyznany przed wpłatą |

Sellf przyjmuje przy zamówieniu tylko jego kwotę, więc nadpłata nie jest w nim zapisana. Gdy anulujesz zamówienie, wpisujesz powód, a klient go zobaczy.

## Ile zostaje i ile przepada

Kurs za 480 zł, odsyłasz 100 zł, w zamówieniu zostaje 380 zł.

Przy karcie z Europejskiego Obszaru Gospodarczego zwrot miałby jeszcze koszt: opłata Stripe 1,5% i 1 zł od 480 zł, czyli 8,20 zł, nie wraca ([cennik Stripe](https://stripe.com/en-pl/pricing), stan na 29 grudnia 2026). Przy zwykłym przelewie takiej opłaty od Stripe nie było.

## O czym pamiętać

- Kolejność: najpierw bank, potem panel. Jeśli zapiszesz pełny zwrot przed przelewem, klient straci dostęp, zanim dostanie pieniądze.
- Zamówienie na przelew opłacone później online, z linku, zwracasz przyciskiem **Zwrot** bez przelewu: pieniądze wracają przez Stripe na kartę albo konto, z którego klient płacił.
- Po pełnym zwrocie wystaw korektę w Fakturowni i kliknij **Oznacz jako skorygowaną** w szczegółach płatności. Przy częściowym zapytaj księgową, co z fakturą.

Zobacz też [przelew i płatność online](/blog/przelew-zaplac-online/) oraz [przelew i fakturę dla firmy](/blog/przelew-i-faktura-dla-firmy/). Sprawdź [funkcje Sellfa](/#features).
