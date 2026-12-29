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

## Klient chce pieniądze z powrotem: jak zrobić zwrot płatności przelewem?

Przykład: Marta sprzedaje kurs obsługi arkuszy za 480 zł. Firma Kasi opłaciła go przelewem, a Marta obiecała wcześniej rabat 100 zł, którego firma nie dostała. Marta odsyła więc 100 zł.

1. Zrób przelew ze swojego banku. Sklep nie zbiera numerów kont klientów, więc sprawdź, z jakiego rachunku przyszła wpłata, w historii swojego banku. Możesz też o numer po prostu zapytać.
2. Otwórz **Płatności** i przy zamówieniu kliknij **Zwrot**.
3. W polu **Powód zwrotu** wybierz **Prośba klienta**.
4. Wpisz kwotę 100. Puste pole oznacza zwrot całej kwoty, która została.
5. Zaznacz **Kwota 100,00 zł została odesłana kupującemu przelewem** i kliknij **Zapisz zwrot**.

Zamówienie ma teraz status **Częściowo zwrócona**, a w nim zostaje 380 zł. Kasia dalej ogląda kurs.

## Co widzi klient

W **Moich zakupach** przy kursie pojawia się **Częściowo zwrócono** albo, po zwrocie całej kwoty, **Zwrócono**. O zwrocie napisz klientowi od siebie: Sellf nie wysyła o nim maila, choć [możesz podłączyć automatyzację](https://docs.sellf.app/pl/buyer-emails/).

Jeśli przy produkcie włączyłaś zwroty, klient może sam kliknąć **Poproś o zwrot** w **Moich zakupach**, także po przelewie. Po przelewie bankowym zatwierdzasz prośbę tak: **Zatwierdź**, potwierdzenie przelewu, **Zatwierdź i zapisz zwrot**. Ustawienie próśb opisujemy w [przewodniku o zwrocie kursu online](/blog/przyjmowanie-zwrotow/).

## Co zrobić w której sytuacji?

| Sytuacja | Co robisz | Dostęp |
|---|---|---|
| Klient rezygnuje | odsyłasz całość i zapisujesz pełny zwrot | kończy się |
| Miał dostać rabat | odsyłasz różnicę i zapisujesz częściowy zwrot | zostaje |
| Zapłacił dwa razy | odsyłasz nadwyżkę z banku i nic nie klikasz w sklepie | zostaje |
| Jeszcze nie zapłacił | klikasz **Anuluj zamówienie**, zwrotu nie ma | kończy się, jeśli przyznałaś go przed wpłatą |

Sellf przyjmuje przy zamówieniu tylko jego kwotę, więc nadpłata nie jest w nim zapisana. Gdy anulujesz zamówienie, wpisujesz powód, a klient go zobaczy.

## Ile zostaje i ile przepada

Kurs za 480 zł, odsyłasz 100 zł, w zamówieniu zostaje 380 zł.

Przy karcie z Europejskiego Obszaru Gospodarczego zwrot miałby jeszcze koszt: opłata Stripe 1,5% i 1 zł od 480 zł, czyli 8,20 zł, nie wraca ([cennik Stripe](https://stripe.com/en-pl/pricing), stan na 29 grudnia 2026). Przy zwykłym przelewie takiej opłaty od Stripe nie było.

## O czym pamiętać

- Kolejność: najpierw bank, potem panel. Jeśli zapiszesz pełny zwrot przed przelewem, klient straci dostęp, zanim dostanie pieniądze.

- Zamówienie na przelew opłacone później online, z linku, zwracasz przyciskiem **Zwrot** bez przelewu: pieniądze wracają przez Stripe na kartę albo konto, z którego klient płacił.
- Po pełnym zwrocie wystaw korektę w Fakturowni i kliknij **Oznacz jako skorygowaną** w szczegółach płatności. Przy częściowym zapytaj księgową, co z fakturą.

Zobacz też [przelew i płatność online](/blog/przelew-zaplac-online/) oraz [przelew i fakturę dla firmy](/blog/przelew-i-faktura-dla-firmy/). Sprawdź [funkcje Sellfa](/#features).
