---
title: "Sprzedaż w kilku walutach w złotówkach i w euro"
keyword: "sprzedaż w kilku walutach"
description: "Jeden kurs za 120 zł, a klientka z Niemiec widzi i płaci 28 €. Zobacz, jak włączyć ceny w euro, kto płaci za przewalutowanie i co z BLIK-iem."
date: 2026-12-26
topic: products
cover:
  product: "Kurs akwareli"
  price: "120 zł, 28 €"
  button: "Zapłać w euro"
  result: "Jeden link dla wszystkich"
draft: true
---

Sprzedaż w kilku walutach w jednym sklepie nie wymaga osobnych produktów. W Sellfie wpisujesz jedną cenę, na przykład 120 zł, i włączasz sprzedaż za granicę. Klientka z Niemiec otwiera ten sam link, widzi 28 € i dokładnie tyle płaci.

<figure class="film">
<player-stack src="/assets/blog/sprzedaz-w-kilku-walutach/film-pl.mp4" poster="/assets/blog/sprzedaz-w-kilku-walutach/film-pl.webp" title="Kurs akwareli w złotówkach i w euro"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/sprzedaz-w-kilku-walutach/film-pl.webp" src="/assets/blog/sprzedaz-w-kilku-walutach/film-pl.mp4"></video></noscript>
<figcaption>Włączenie euro i strona kursu na telefonie klientki z Niemiec, na przykładowych danych.</figcaption>
</figure>

## Jak działa sprzedaż w kilku walutach?

Załóżmy, że tak jak Lena uczysz malowania akwarelą. W niedzielę wysyłasz czytelnikom szkic do wydruku i link do płatnego kursu w PDF. Czytelnicy z Polski widzą 120 zł. Czytelniczka z Niemiec widzi 28 €, więc nie musi niczego przeliczać.

Obok ceny ma listę **Waluta**. Jeśli woli zapłacić w złotówkach, zmienia ją jednym ruchem.

Kraj klienta sklep rozpoznaje sam, gdy Twoja strona działa za Cloudflare albo na Vercelu. W innym przypadku klient zaczyna od ceny w złotówkach i sam wybiera euro z listy.

## Jak włączyć ceny w euro?

1. Otwórz **Ustawienia**, potem **Płatności** i znajdź **Sprzedaż za granicę**.
2. Wybierz **Nasze przeliczanie**. Euro, dolar i funt są już zaznaczone. Możesz dodać inne waluty albo którąś wyłączyć.
3. Kliknij **Zapisz**. Potem otwórz stronę produktu i wybierz euro z listy przy cenie.

<figure><img src="/assets/blog/sprzedaz-w-kilku-walutach/pl/krok-1-ustawienia.webp" alt="Sprzedaż za granicę z wybranym przeliczaniem i zaznaczonym euro" width="926" height="1447" loading="lazy" class="phone"></figure>

## Skąd bierze się 28 €?

Sellf bierze aktualny kurs i dolicza 2% na koszt przewalutowania. Przy kursie 1 zł = 0,2253 € ze 120 zł wychodzi 27,57 €. Pełna kwota w złotówkach zostaje pełną kwotą w euro, więc cena rośnie do 28 €. Cena 99,99 zł zmieni się tak samo w cenę z końcówką ,99.

Marżę zmienisz od 0 do 10%, a zaokrąglanie możesz wyłączyć. Kurs zmienia się z czasem, więc za miesiąc klientka może zobaczyć 29 €. Kwota w otwartym już zamówieniu się nie zmieni.

<figure><img src="/assets/blog/sprzedaz-w-kilku-walutach/pl/krok-2-waluta.webp" alt="Strona kursu na telefonie z ceną 28 € i listą Waluta" width="893" height="859" loading="lazy" class="phone"></figure>

## A jeśli chcesz stałą cenę 29 €?

Zrób drugi produkt. Przy kursie wybierz **Duplikuj**, wpisz 29 i wybierz **EUR**. Obie kopie mają ten sam [link do pliku](/blog/sprzedaz-plikow-i-ebookow/), a Ty wysyłasz każdej grupie jej adres. Ta droga sprawdza się też przy abonamentach i wydarzeniach, bo ich cena zostaje w walucie produktu.

## Kto płaci za przewalutowanie?

Jeśli rozliczasz się w złotówkach, [Stripe domyślnie przelicza wpływy](https://docs.stripe.com/payouts/multicurrency-settlement) z euro na złotówki i pobiera za to opłatę. Dlatego Sellf dolicza do ceny 2%. Sprawdź swoją stawkę w [cenniku Stripe](https://stripe.com/en-pl/pricing). Konta w euro nie potrzebujesz.

Przed sprzedażą za granicę ustal z księgową, jak rozliczysz VAT. Możesz go też [oddać Stripe](/blog/stripe-czy-paddle/). Wtedy to Stripe dobiera walutę klienta.

## Czy klient zapłaci BLIK-iem?

Tak, w złotówkach. [Stripe przyjmuje BLIK tylko w tej walucie](https://docs.stripe.com/payments/blik), więc przy cenie w euro klient płaci kartą. Zobacz, [jak włączyć BLIK i Przelewy24](/blog/blik-i-przelewy24-w-sklepie/).

## Jak zobaczyć sprzedaż w obu walutach?

W szczegółach zamówienia widzisz obie kwoty: ile klientka zapłaciła w euro i ile to złotych po kursie z tego zamówienia. Przychód na pulpicie liczy się w złotówkach, więc nie musisz niczego dodawać na kalkulatorze.

[Sprawdź, co zawiera darmowa wersja Sellfa](/#pricing).
