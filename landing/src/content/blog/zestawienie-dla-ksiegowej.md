---
title: "Zestawienie sprzedaży dla księgowej z Sellfa"
keyword: "zestawienie sprzedaży dla księgowej"
description: "Jak pobrać zestawienie sprzedaży dla księgowej z Sellfa, wybrać w arkuszu jeden miesiąc, policzyć zwroty i znaleźć opłaty za obsługę kart w Stripe."
date: 2026-12-26
topic: products
cover:
  product: "Presety do zdjęć"
  price: "49 zł"
  button: "Eksportuj CSV"
  result: "Grudzień w arkuszu"
draft: true
---

Żeby pobrać zestawienie sprzedaży dla księgowej, otwórz w Sellfie **Płatności**, wybierz zakres dat i kliknij **Eksportuj CSV**. W arkuszu zostaw zamówienia z danego miesiąca z nazwą produktu, kwotą, walutą i zwrotami. Do pobrania pliku potrzebujesz darmowej licencji Registered.

<figure class="film">
<player-stack src="/assets/blog/zestawienie-dla-ksiegowej/film-pl.mp4" poster="/assets/blog/zestawienie-dla-ksiegowej/film-pl.webp" title="Zestawienie sprzedaży dla księgowej z Sellfa"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/zestawienie-dla-ksiegowej/film-pl.webp" src="/assets/blog/zestawienie-dla-ksiegowej/film-pl.mp4"></video></noscript>
<figcaption>Na przykładzie presetów Tomka zobaczysz, gdzie w pobranym pliku szukać zwrotu.</figcaption>
</figure>

## Jak pobrać zestawienie sprzedaży dla księgowej?

Załóżmy, że jest 2 stycznia. Księgowa prosi Cię o grudzień. W panelu jest zakres **Ostatnie 30 dni**, ale 2 stycznia zabraknie w nim początku grudnia. Dlatego weź dłuższy.

1. Jeśli jeszcze nie masz klucza Registered, [zarejestruj się w Sellfie](/#pricing) i wklej klucz w zakładce **Licencja** w ustawieniach.
2. Otwórz **Płatności**. Wyczyść pole wyszukiwania i wybierz **Wszystkie statusy**. Jeśli wybierzesz tylko zakończone płatności, pominiesz zwroty.
3. Ustaw **Ostatnie 90 dni** i kliknij **Eksportuj CSV**. Możesz pobrać plik pięć razy na godzinę.

<figure><img src="/assets/blog/zestawienie-dla-ksiegowej/pl/filtry.webp" alt="Płatności w Sellfie z zakresem Ostatnie 90 dni i przyciskiem Eksportuj CSV" width="1279" height="384" loading="lazy"></figure>

## Jak wyciąć z pliku jeden miesiąc?

W Arkuszach Google wybierz [Plik → Importuj](https://support.google.com/docs/answer/12236443?hl=pl). W Excelu wejdź w **Dane → Z tekstu/pliku CSV**. Ustaw przecinek jako separator kolumn i kodowanie UTF-8. Sprawdź, czy arkusz rozpoznaje 49.00 jako liczbę. W pliku grosze oddziela kropka.

W kolumnie **Created At** znajdź grudzień. Godziny są w UTC, więc sprawdź oba końce miesiąca. Zamówienie z 1 stycznia z godziny 00.15 w Polsce zobaczysz w pliku pod datą 31 grudnia o 23.15.

Pomiń porzucone i oczekujące zamówienia. Sporne płatności omów osobno z księgową. Skopiuj widoczne wiersze z nagłówkami do nowego pliku. Jeśli wyślesz oryginał z filtrem, księgowa po zdjęciu filtra zobaczy też pozostałe miesiące.

## Co jest w której kolumnie?

Nagłówki są po angielsku nawet wtedy, gdy masz panel po polsku.

| Nagłówek | Co oznacza |
|---|---|
| Created At | Data i godzina utworzenia zamówienia |
| Product Name | Nazwa produktu |
| Amount (major units) | Pełna kwota, np. 49 zł |
| Currency | Waluta, np. PLN |
| Net Total (major units) | Kwota netto |
| Tax Total (major units) | Kwota podatku |
| Status | Co się stało z płatnością |
| Refunded Amount (major units) | Ile pieniędzy oddałeś klientowi |

Gdy Stripe podaje kwotę zakupu i podatek, Sellf odejmuje podatek od kwoty zakupu i wpisuje wynik do kolumny netto. Jeśli brakuje danych, pole może być puste. Puste pole podatku nie oznacza stawki 0%.

<figure><img src="/assets/blog/zestawienie-dla-ksiegowej/pl/tabela.webp" alt="Wybrane kolumny z pliku CSV Tomka z kwotami zakupów i jednym zwrotem" width="1440" height="738" loading="lazy"></figure>

## Co ze zwrotami?

Przykład. Tomek [sprzedaje pliki](/blog/sprzedaz-plikow-i-ebookow/) z ustawieniami do obróbki zdjęć. W grudniu sprzedał 24 zestawy po 49 zł. To 1176 zł. Jednej osobie oddał w grudniu 49 zł. Zostało mu 1127 zł przed opłatami.

Przy pełnym zwrocie zobaczysz **refunded**, przy częściowym **partially_refunded**. W obu przypadkach odejmij tylko kwotę zwrotu. Jeśli Tomek oddał w grudniu pieniądze za listopadowy zakup, zwrot znajdzie w listopadowym wierszu. Datę [zwrotu](/blog/przyjmowanie-zwrotow/) sprawdź osobno.

## Skąd wziąć prowizję Stripe?

W [raporcie salda Stripe](https://docs.stripe.com/reports/balance) wybierz ten sam miesiąc i sprawdź kolumnę **fee**. W pliku Sellfa nie ma tych opłat. Są za to również zamówienia opłacone zwykłym przelewem na Twoje konto. Policz każdą walutę osobno.

## Czy ten plik zastąpi faktury?

Nie. Brakuje w nim choćby NIP-u i danych firmy. Zapytaj księgową, które [faktury](/blog/faktura-po-nipie/) dołączyć i czy potrzebuje adresów e-mail klientów.

## Zestawienie przy działalności nierejestrowanej

Sprzedaż za dany dzień wpisujesz do [uproszczonej ewidencji sprzedaży](https://biznes.gov.pl/pl/portal/00115) najpóźniej przed pierwszą sprzedażą następnego dnia, więc miesięczny plik przyda Ci się do sprawdzenia, czy nic nie wypadło.
