---
title: "Przychód w wielu walutach jako jedna kwota"
keyword: "przychód w wielu walutach"
description: "Przychód w wielu walutach w jednym miejscu: na pulpicie widzisz złotówki i euro osobno albo jedną sumę. Przykład z kursem NBP i pełnym rachunkiem."
date: 2026-12-29
topic: payments
draft: true
cover:
  product: "Dwa kursy gitary"
  price: "199 zł i 49 €"
  button: "Przelicz na PLN"
  result: "6149 zł razem"
---

Przychód w wielu walutach Sellf domyślnie pokazuje na pulpicie jako jedną kwotę w walucie sklepu. Gdy widzisz złotówki i euro osobno, wybierz **Przelicz na** i złotówki. Ta suma pomaga Ci w decyzjach i jest liczona po bieżącym kursie.

<figure class="film">
<player-stack src="/assets/blog/przychod-w-jednej-walucie/film-pl.mp4" poster="/assets/blog/przychod-w-jednej-walucie/film-pl.webp" title="Przychód w złotówkach i euro na pulpicie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/przychod-w-jednej-walucie/film-pl.webp" src="/assets/blog/przychod-w-jednej-walucie/film-pl.mp4"></video></noscript>
<figcaption>Dwie kwoty na pulpicie, jedna suma i powrót do podziału, na wymyślonych danych.</figcaption>
</figure>

## Jak zobaczyć przychód w wielu walutach w złotówkach?

Marek uczy gry na gitarze. Jeden kurs sprzedaje po 199 zł, drugi, dla uczniów z zagranicy, po 49 €. Ma włączony podział na waluty, więc na pulpicie widzi dwie kwoty. Chce wiedzieć, ile to razem.

1. Otwórz **Pulpit**. Przełącznik waluty pojawia się, gdy masz płatności w co najmniej dwóch walutach.
2. Na start pokazuje **Przelicz na** i walutę sklepu. Kliknij go.
3. Wybierz **Pogrupowane według waluty**, gdy chcesz zobaczyć każdą walutę osobno.
4. Żeby wrócić do jednej sumy, pod **Przelicz na** wybierz **PLN**. Sumy, wykres i cel sprzedaży przeliczają się na złotówki.

Sklep pamięta wybór na Twoim koncie, więc po odświeżeniu strony widok zostaje. Ten sam przełącznik jest w **Płatnościach**.

<figure><img src="/assets/blog/przychod-w-jednej-walucie/pl/krok-1-osobno.webp" alt="Przychód w euro i złotówkach pokazany osobno" width="989" height="545" loading="lazy" class="phone"></figure>

## Ile to jest w złotówkach?

Przykład: 20 sprzedaży po 199 zł i 10 po 49 €, kurs średni NBP z 28.12.2026, czyli 1 € = 4,4261 zł ([tabela 250/A/NBP/2026](https://api.nbp.pl/api/exchangerates/rates/a/eur/2026-12-28/)).

| Pozycja | Rachunek | Kwota |
|---|---|---|
| Kurs po polsku | 20 razy 199 zł | 3980 zł |
| Kurs w euro | 10 razy 49 € | 490 € |
| Euro w złotówkach | 490 razy 4,4261 | 2168,79 zł |
| **Razem** | 3980 zł i 2168,79 zł | **6148,79 zł** |

Na pulpicie zobaczysz tę sumę zaokrągloną do złotówek, 6149 zł, gdy kurs jest taki jak w przykładzie. Panel domyślnie bierze kurs Europejskiego Banku Centralnego, więc Twoja suma może się trochę różnić. Inne źródło kursów wybierzesz w **Integracje**, na karcie **Waluty**.

<figure><img src="/assets/blog/przychod-w-jednej-walucie/pl/krok-2-razem.webp" alt="Jedna suma w złotówkach po przeliczeniu" width="989" height="420" loading="lazy" class="phone"></figure>

## Czy to kwota dla księgowej?

Nie. Przeliczenie bierze kurs z dzisiaj, także dla sprzedaży sprzed miesięcy, więc jutro ta sama sprzedaż może dać trochę inną sumę. Do księgowości idą kwoty w walucie, w której klient zapłacił: zobacz [zestawienie dla księgowej](/blog/zestawienie-dla-ksiegowej/).

Gdy sklep nie pobierze kursu, suma po przeliczeniu może pokazać 0. Wróć wtedy do podziału, kwoty w walutach są na miejscu.

## A jeśli sprzedajesz jeden kurs za granicę?

Gdy masz jeden produkt za 199 zł i chcesz, żeby klientka z Niemiec płaciła w euro, to inne ustawienie: [sprzedaż w kilku walutach](/blog/sprzedaz-w-kilku-walutach/). Tam sklep przelicza cenę dla kupującego i liczy przychód w walucie sklepu. Tutaj Marek ma dwie ceny w różnych walutach.

Dopiero stawiasz drugi kurs? Zobacz [sprzedaż kursu z filmami](/blog/sprzedaz-kursu-wideo/). Sumy w wielu walutach są w Sellfie bez dodatkowych opłat, zobacz [co jest w cenie](/#pricing).
