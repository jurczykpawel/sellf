---
title: "Sprzedaż w kilku walutach w złotówkach i w euro"
keyword: "sprzedaż w kilku walutach"
description: "Jak sprzedawać ten sam kurs za 120 zł i 29 €? Ustaw dwie ceny w jednym sklepie, sprawdź, kiedy klient zapłaci BLIK-iem i kto płaci za przewalutowanie."
date: 2026-12-26
topic: products
cover:
  product: "Kurs akwareli"
  price: "120 zł, 29€"
  button: "Wybierz cenę"
  result: "Dwa linki do kursu"
draft: true
---

Sprzedaż w kilku walutach w jednym sklepie jest możliwa. W Sellfie dodajesz dwa produkty z tym samym plikiem, jeden za 120 zł, drugi za 29 €. Każdej grupie wysyłasz jej link, a obie ceny ustalasz Ty.

<figure class="film">
<player-stack src="/assets/blog/sprzedaz-w-kilku-walutach/film-pl.mp4" poster="/assets/blog/sprzedaz-w-kilku-walutach/film-pl.webp" title="Kurs akwareli za 120 zł i 29 €"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/sprzedaz-w-kilku-walutach/film-pl.webp" src="/assets/blog/sprzedaz-w-kilku-walutach/film-pl.mp4"></video></noscript>
<figcaption>Dwie ceny kursu i przychód w obu walutach na przykładowych danych.</figcaption>
</figure>

## Jak działa sprzedaż w kilku walutach?

Załóżmy, że tak jak Lena uczysz malowania akwarelą. W niedzielę wysyłasz czytelnikom szkic do wydruku. Pod szkicem dajesz link do płatnego kursu w PDF. Czytelnicy z Polski znają już cenę, bo tydzień temu w mailu padła kwota 120 zł.

A co wpisać w mailu do osób, które płacą w euro? Możesz spokojnie wpisać 29 €. Nawet jeśli ktoś otworzy wiadomość dopiero za miesiąc, zobaczy tę cenę, o ile sam jej nie zmienisz. Raz na kwartał sprawdź, czy obie kwoty nadal Ci odpowiadają.

## Jak ustawić cenę w dwóch walutach?

1. Dodaj kurs za 120 zł. Przy cenie wybierz **PLN**. W sekcji **Co dostaje klient** wklej [link do pobrania pliku](/blog/sprzedaz-plikow-i-ebookow/) i zapisz produkt.
2. Przy kursie wybierz **Duplikuj**. Nadaj kopii własny adres. Wpisz 29 i wybierz **EUR**. Sprawdź, czy link do pliku jest taki sam, i zapisz kopię.
3. Na polskiej stronie pod przyciskiem zakupu wstaw adres pierwszego produktu. Na stronie dla osób płacących w euro wstaw drugi. Tak samo rozdziel linki w mailach.

<figure><img src="/assets/blog/sprzedaz-w-kilku-walutach/pl/krok-1-cena.webp" alt="Cena 29 i wybrana waluta EUR w formularzu kursu" width="926" height="146" loading="lazy" class="phone"></figure>

Otwórz oba linki na telefonie. Sprawdź cenę tuż przed zapłatą. Jeśli proponujesz w koszyku dodatkowy zestaw szkiców, ustaw go w tej samej walucie co kurs.

Na premierę chcesz dać wszystkim 10% rabatu? Wybierz oba produkty przy jednym [kodzie rabatowym](/blog/kody-rabatowe-na-premiere/). Klient zapłaci 108 zł albo 26,10 €. Rabat kwotowy ma własną walutę, więc kod na 10 zł nie zadziała przy cenie w euro.

## Czy potrzebujesz konta w euro?

Nie. Jeśli rozliczasz się w złotówkach, [Stripe domyślnie przelicza wpływy](https://docs.stripe.com/payouts/multicurrency-settlement) z euro na złotówki. Jeśli chcesz też wydawać euro, sprawdź, czy możesz włączyć osobne saldo i wypłacać euro na konto w tej walucie. Sprawdź też koszt takiej wypłaty.

## Kto płaci za przewalutowanie?

Gdy Stripe przelicza wpływy na Twoją walutę, koszt ponosisz Ty. Sprawdź stawkę w [cenniku Stripe](https://stripe.com/en-pl/pricing). A jeśli klient wybierze 29 € i zapłaci kartą do konta w złotówkach? Wtedy jego bank też może pobrać opłatę. Dlatego obok przycisku napisz, w jakiej walucie klient zapłaci.

Przed sprzedażą za granicę ustal z księgową, jak rozliczysz VAT.

## Czy klient zapłaci BLIK-iem?

Tak, jeśli udostępnisz BLIK przy kursie za 120 zł. [Stripe przyjmuje BLIK tylko w złotówkach](https://docs.stripe.com/payments/blik). Jeśli ktoś pyta, gdzie wpisać kod, sprawdź najpierw, który link dostał. Zobacz, [jak włączyć BLIK i Przelewy24](/blog/blik-i-przelewy24-w-sklepie/).

## Jak zobaczyć sprzedaż w obu walutach?

Kiedy masz już opłacone zamówienia w obu walutach, otwórz pulpit i wybierz **Pogrupowane według waluty**. Załóżmy, że Lena sprzedaje na razie tylko ten kurs. Po pierwszym miesiącu widzi dwie kwoty.

- 30 osób po 120 zł daje 3600 zł.
- 20 osób po 29 € daje 580 €.

<figure><img src="/assets/blog/sprzedaz-w-kilku-walutach/pl/krok-2-pulpit.webp" alt="Przychód na pulpicie w złotówkach i euro" width="898" height="631" loading="lazy" class="phone"></figure>

Pulpit odejmuje zwroty. Jeśli chcesz poznać łączny przychód w złotówkach, wybierz **Przelicz na** i **PLN**. To szacunek. Stripe mógł przeliczyć każdą wpłatę po innym kursie.

## Kiedy to nie wystarczy?

Jeśli chcesz drukować na ulotkach jeden adres, pod którym cena sama zmienia walutę zależnie od kraju, poszukaj sklepu z taką funkcją. W Sellfie możesz na swojej stronie umieścić obok siebie dwa przyciski i zostawić wybór klientowi.

[Sprawdź, co zawiera darmowa wersja Sellfa](/#pricing).
