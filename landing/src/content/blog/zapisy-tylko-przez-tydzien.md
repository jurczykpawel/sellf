---
title: "Sprzedaż kursu w oknie czasowym bez pilnowania"
keyword: "sprzedaż kursu w oknie czasowym"
description: "Ustaw dzień otwarcia i zamknięcia, a sklep sam zacznie i skończy sprzedaż kursu. Poza terminem zbiera zapisy na listę, a kupujący zachowują dostęp."
date: 2026-12-29
topic: selling
cover:
  product: "Kurs fotografii"
  price: "390 zł"
  field: "twoj@email.com"
  button: "Powiadom mnie"
  result: "Zamknięte na czas"
draft: true
---

Sprzedaż kursu w oknie czasowym ustawisz dwiema datami: kiedy rusza i kiedy się kończy. Sklep sam ją otworzy i zamknie, a po terminie zamiast koszyka pokaże zapis na listę oczekujących. Kto kupił, dalej ma dostęp.

## Sprzedaż kursu w oknie czasowym: jak to ustawić?

Magda prowadzi kurs fotografii w grupie, dwie edycje w roku. Zapisy chce otworzyć na tydzień, a potem spokojnie uczyć.

1. Podłącza swój program do maili. W panelu **Webhooki** klika **Dodaj Endpoint**, wkleja adres z programu albo z n8n i zaznacza **Zapis na listę oczekujących**. Do tego potrzebna jest darmowa licencja Registered.
2. Dodaje produkt „Kurs fotografii w grupie” za 390 zł. W opisie wpisuje cenę i termin edycji, bo strona z zapisem na listę ceny nie pokazuje.
3. W sekcji **Sprzedaż i rozliczenia** wpisuje **Dostępny od** (poniedziałek, 8:00) i **Dostępny do** (niedziela, 23:59).
4. Włącza **Włącz zapis na listę oczekujących** i zapisuje produkt.
5. Wysyła swoim czytelnikom link do strony kursu.

W dniu startu i w dniu zamknięcia Magda nie klika niczego.

## Co widzi osoba, która otworzy stronę?

| Kiedy wchodzi | Co widzi |
|---|---|
| Przed otwarciem | Nazwę i opis kursu, napis „Ten produkt nie jest jeszcze dostępny” i zapis na listę |
| W czasie sprzedaży | Zwykłą stronę z ceną i płatnością |
| Po zamknięciu | Nazwę i opis, napis „Ten produkt nie jest już dostępny” i zapis na listę |

Na liście wpisuje e-mail, akceptuje regulamin i klika **Powiadom mnie**. Adres trafia od razu do programu do maili, a w **Webhookach** widać, że wysyłka się udała. Sellf sam nie trzyma tej listy, więc to z programu do maili Magda napisze przed kolejną edycją.

Poza terminem kurs znika ze sklepu i wyszukiwarki w sklepie. Do strony z zapisem prowadzi więc link, który sama rozsyłasz.

Jeśli nie włączysz zapisu na listę, nowa osoba po terminie nie zobaczy strony kursu wcale.

## A co z tymi, którzy już kupili?

Zamknięcie sprzedaży nie zabiera dostępu. Kupujący loguje się i ogląda lekcje tak jak wcześniej. Jeśli chcesz, żeby dostęp kończył się po czasie, ustawiasz to osobno, co opisuje wpis o [dostępie na czas](/blog/dostep-na-czas/). Tam wygasa dostęp kupującego, a tutaj tylko sprzedaż.

Przed drugą edycją Magda zmienia obie daty i pisze do listy. Jeśli nowa edycja ma mieć inne lekcje albo absolwenci mają móc kupić ją ponownie, zakłada osobny produkt.

Okno czasowe sprawdza się, gdy kurs już istnieje. Jeśli dopiero badasz, czy ktoś go chce, zacznij od [listy oczekujących przed kursem](/blog/lista-oczekujacych-przed-kursem/).

## Ile zostaje z jednej edycji?

To przykład, a nie wynik klientki. W jeden tydzień kupuje 20 osób po 390 zł. Stripe za standardową kartę z Europejskiego Obszaru Gospodarczego bierze 1,5% i 1 zł ([cennik Stripe](https://stripe.com/en-pl/pricing), sprawdzony 29.12.2026).

| | 20 osób po 390 zł |
|---|---|
| Przychód | 7800 zł |
| Opłata Stripe | 137 zł |
| **Zostaje** | **7663 zł** |

Sellf nie bierze prowizji. Rachunek nie obejmuje VAT ani kosztu serwera, na którym działa Twój sklep.

O czym pisać przed otwarciem, podpowiada wpis o [mailach przed premierą](/blog/maile-przed-premiera/). Zobacz też [listę oczekujących w Sellfie](/#feature-waitlist) i [co dostajesz za darmo](/#pricing).
