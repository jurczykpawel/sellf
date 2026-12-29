---
title: "Rozliczanie prowizji partnerów na koniec miesiąca"
keyword: "rozliczanie prowizji partnerów"
description: "Rozliczanie prowizji partnerów w Sellfie: sprawdzasz kwotę, rezerwujesz ją, robisz przelew ze swojego banku i zapisujesz go. Przykład dla dwóch osób."
date: 2026-12-29
topic: funnels
draft: true
cover:
  product: "Kurs fotografii"
  price: "252 zł"
  button: "Zarezerwuj do wypłaty"
  result: "Prowizja wypłacona"
---

Rozliczanie prowizji partnerów w Sellfie wygląda tak: w **Wypłatach** sprawdzasz, ile się należy, rezerwujesz tę kwotę, robisz przelew w swoim banku i zapisujesz go w sklepie. Sklep liczy, a pieniądze wysyłasz Ty.

<figure class="film">
<player-stack src="/assets/blog/wyplaty-prowizji-partnerom/film-pl.mp4" poster="/assets/blog/wyplaty-prowizji-partnerom/film-pl.webp" title="Wypłata prowizji partnerom w Sellfie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/wyplaty-prowizji-partnerom/film-pl.webp" src="/assets/blog/wyplaty-prowizji-partnerom/film-pl.mp4"></video></noscript>
<figcaption>Rezerwacja kwoty, zapis przelewu i wypłacona prowizja na koncie partnerki, na wymyślonych danych.</figcaption>
</figure>

## Jak przebiega rozliczanie prowizji partnerów na koniec miesiąca?

Ola prowadzi kurs fotografii i ma już włączony [program partnerski](/blog/program-partnerski/) z dwiema partnerkami, Kasią i Moniką. Na koniec listopada rozlicza sprzedaż z października.

1. **Wybierz osobę.** Otwórz **Program partnerski**, zakładkę **Wypłaty**, i wskaż **Partnera** oraz **Walutę**. Zobaczysz **Dostępne prowizje**, **Potrącenie długu**, **Jeszcze wstrzymane** i **Do wypłaty**.
2. **Zarezerwuj kwotę.** Kliknij **Zarezerwuj do wypłaty**. Ta kwota już się nie zmienia, gdy idziesz do banku. Prowizja, która dojdzie później, trafi do następnej wypłaty.
3. **Pobierz zestawienie** przyciskiem **CSV**. To plik z kwotami w groszach. Niczego nie wysyła.
4. **Zrób przelew**, a potem wpisz **Referencję przelewu bankowego**, **Numer faktury lub zatwierdzonego dokumentu**, **Rzeczywistą kwotę przelewu** i **Datę przelewu**. Zaznacz, że przelew rozlicza całą rezerwację, i kliknij **Zapisz wykonany przelew**.

<figure><img src="/assets/blog/wyplaty-prowizji-partnerom/pl/krok-1-kwota.webp" alt="Wypłaty: dostępne prowizje, potrącenie i kwota do wypłaty dla Kasi" width="900" height="900" loading="lazy" class="phone"></figure>

Tu widać, skąd bierze się kwota. Po rezerwacji zostaje sam przelew.

<figure><img src="/assets/blog/wyplaty-prowizji-partnerom/pl/krok-2-przelew.webp" alt="Formularz zapisu przelewu z referencją i numerem dokumentu" width="900" height="900" loading="lazy" class="phone"></figure>

## Ile wychodzi w przykładzie?

Kurs kosztuje 200 zł, z kodem partnerki 180 zł, a prowizja to 20%, czyli 36 zł. Sprzedajesz bez VAT.

| Partnerka | Sprzedaże | Prowizje | Zwroty | Do wypłaty |
|---|---|---|---|---|
| Kasia | 8 | 288 zł | 36 zł | 252 zł |
| Monika | 2 | 72 zł | 0 zł | czeka |

Jeden kupujący z linku Kasi oddał kurs, więc od jej wypłaty odejmuje się 36 zł. Monika ma 72 zł, czyli mniej niż próg 100 zł. Przycisk rezerwacji jest dla niej nieaktywny, a kwota czeka na kolejny miesiąc.

## Skąd się biorą 30 dni i 100 zł?

To ustawienia startowe programu, które zmienisz w **Ustawieniach programu**. **Okres wstrzymania** to 30 dni od płatności. Gdy produkt ma dłuższy termin zwrotu, prowizja czeka do jego końca i jeszcze 2 dni (**Bufor zwrotów**). Próg to **Minimalna wypłata**, osobna dla każdej waluty.

Przed pierwszą wypłatą włącz w sklepie zadanie naliczające prowizje, według [gotowej instrukcji](https://docs.sellf.app/pl/configuration/#worker-prowizji-partnerskich).

## Co, gdy coś pójdzie inaczej?

- **Przelew nie wyszedł.** Rozwiń **Anuluj rezerwację**, wpisz **Powód**, zaznacz **Sprawdziłem bank: przelew nie został wysłany** i kliknij **Anuluj rezerwację**. Kwota wraca do dostępnych.
- **Zwrot przed przelewem.** Sklep oznacza rezerwację jako zmienioną. Sprawdź bank i anuluj ją, jeśli pieniądze jeszcze nie wyszły.
- **Zwrot po wypłacie.** Sklep nie cofa przelewu. Przy następnej wypłacie pokaże to jako **Potrącenie długu**.

## Co widzi partnerka?

Kasia otwiera **Moje prowizje**. Przy swojej walucie widzi **Wypłacone** z kwotą 252 zł, a przy zakupach status **Wypłacona**. Nie widzi, kto kupował.

<figure><img src="/assets/blog/wyplaty-prowizji-partnerom/pl/krok-3-partnerka.webp" alt="Prowizje partnera z kwotą wypłaconą" width="900" height="900" loading="lazy" class="phone"></figure>

Umowę, fakturę od partnerki i podatek ustalasz z księgową. Do przekazania jej sprzedaży z miesiąca przyda się [zestawienie dla księgowej](/blog/zestawienie-dla-ksiegowej/). Program partnerski jest w cenie, zobacz [cennik](/#pricing).
