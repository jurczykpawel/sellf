---
title: "Link do płatności Stripe czy własny sklep z PDF?"
keyword: "link do płatności"
description: "Czy wystarczy link do płatności Stripe, żeby sprzedać PDF za 49 zł? Porównaj koszty przy 20 zakupach, wysyłkę pliku i rozliczanie VAT w obu opcjach."
date: 2026-12-26
topic: comparisons
cover:
  product: "Ćwiczenia na plecy"
  price: "49 zł"
  button: "Kopiuj link"
  result: "Pobierz PDF"
draft: true
---

Link do płatności Stripe wystarczy, jeśli sprzedajesz jedną rzecz i możesz sam wysłać ją po zapłacie. Sam link Stripe jest tańszy, bo prowizja za kartę jest taka sama jak w Sellfie, a odpada serwer. Sklep przyda Ci się, gdy klient ma od razu dostać plik i móc po niego wrócić za miesiąc.

<figure class="film">
<player-stack src="/assets/blog/link-do-platnosci-czy-sklep/film-pl.mp4" poster="/assets/blog/link-do-platnosci-czy-sklep/film-pl.webp" title="Kuba kopiuje link w Sellfie, a Anna kupuje ćwiczenia na telefonie."></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/link-do-platnosci-czy-sklep/film-pl.webp" src="/assets/blog/link-do-platnosci-czy-sklep/film-pl.mp4"></video></noscript>
<figcaption>Kuba kopiuje link w Sellfie, a Anna kupuje ćwiczenia na telefonie. Dane przykładowe.</figcaption>
</figure>

## Co to jest link do płatności?

To adres strony, na której klient może Ci zapłacić. Załóżmy, że Kuba przygotował zestaw ćwiczeń na plecy w PDF. Anna pyta na czacie, gdzie może go kupić. Kuba [tworzy link w panelu Stripe](https://docs.stripe.com/payment-links/create) i wkleja go w odpowiedzi. Nie musi mieć własnej strony.

Ten sam adres może wysłać kolejnej osobie albo [wydrukować jako kod QR](https://docs.stripe.com/payment-links/share) i powiesić w sali ćwiczeń. Może też [ograniczyć liczbę płatności](https://docs.stripe.com/payment-links/customize), jeśli zamiast pliku sprzedaje miejsca na zajęcia.

## Ile kosztuje link do płatności Stripe?

Przy jednorazowym zakupie płacisz zwykłą prowizję za kartę. Według [cennika Stripe](https://stripe.com/en-pl/pricing) z 26 grudnia 2026 r. dla standardowej karty z Unii to 1,5% i 1 zł. Przy cenie 49 zł wychodzi około 1,74 zł za płatność.

## Co klient dostaje po zapłaceniu?

Anna widzi [potwierdzenie albo stronę, którą wskaże Kuba](https://docs.stripe.com/payment-links/post-payment). Kuba może też włączyć [potwierdzenia mailem](https://docs.stripe.com/receipts). A co z ćwiczeniami?

Jeśli Kuba przekieruje wszystkich na ten sam publiczny PDF, Anna może przekazać adres znajomemu. On też otworzy plik. Jeśli Kuba chce sprawdzać, kto zapłacił, może wysyłać pliki sam albo podłączyć usługę, która zrobi to za niego.

W [dokumentacji Payment Links](https://docs.stripe.com/payment-links) 26 grudnia 2026 r. nie znaleźliśmy miejsca, gdzie Kuba mógłby wgrać PDF, a Anna po zalogowaniu znaleźć swoje zakupy.

## Ile zostaje przy 20 sprzedażach w miesiącu?

Dwadzieścia osób płaci po 49 zł. Liczymy prowizję od sumy, bez VAT. Przy każdej płatności osobno zaokrąglenia mogą zmienić wynik o kilka groszy.

| Sposób sprzedaży | Wpływy | Karty | Inne koszty | Zostaje |
|---|---|---|---|---|
| Link Stripe | 980 zł | 34,70 zł | 0 zł | 945,30 zł |
| Link z Managed Payments | 980 zł | 34,70 zł | 34,30 zł | 911 zł |
| Sellf | 980 zł | 34,70 zł | serwer ok. 25 zł | ok. 920,30 zł |
| Sellf z Managed Payments | 980 zł | 34,70 zł | 34,30 zł i serwer ok. 25 zł | ok. 886 zł |

Jeśli dziś wysyłasz każdy PDF ręcznie, za około 25 zł miesięcznie oszczędzasz sobie 20 wysyłek. Przy innej cenie produktu przelicz [koszty sprzedaży](/blog/ile-kosztuje-sprzedaz-produktow-cyfrowych/).

## Kto rozlicza VAT?

Przy zwykłym linku Stripe i zwykłej sprzedaży w Sellfie to Ty odpowiadasz za rozliczenie VAT. W obu możesz też oddać go Stripe. W [Managed Payments](https://stripe.com/managed-payments) Stripe zostaje sprzedawcą i zajmuje się podatkami od sprzedaży, w tym VAT, w ponad 80 krajach.

[Polskie firmy mogą skorzystać z tej opcji](https://docs.stripe.com/payments/managed-payments/eligibility) przy sprzedaży kwalifikujących się produktów cyfrowych, na przykład e-booków. Dopłacasz 3,5% od kwoty z podatkiem. Jeśli doliczysz VAT do ceny, opłata będzie wyższa niż w tabeli. Klient płaci wtedy kartą, bez BLIK-a. Zobacz też [kto rozlicza VAT w Stripe i Paddle](/blog/stripe-czy-paddle/).

## Kiedy wystarczy link?

- Bierzesz zaliczkę na usługę.
- Sprzedajesz konsultację i tak czy inaczej piszesz do klienta w sprawie terminu.
- Sprawdzasz, czy ktoś kupi pierwszy zestaw ćwiczeń.

## Kiedy lepszy jest sklep?

- Klienci chcą pobrać plik od razu, nawet kiedy śpisz.
- Sprzedajesz kilka zestawów albo kurs i klienci wracają po materiały.

W Sellfie też możesz [wysłać link jednej osobie](/blog/oferta-dla-jednej-firmy/).

1. Dodaj produkt za 49 zł. W sekcji **Co dostaje klient** dodaj **Link do pobrania** i wklej adres pliku.
2. Opublikuj produkt. Na liście **Produkty** kliknij **Kopiuj link** przy ćwiczeniach.
3. Wklej link na czacie. Anna płaci na telefonie i [potwierdza e-mail](/blog/zakup-bez-zakladania-konta/).

<img src="/assets/blog/link-do-platnosci-czy-sklep/pl/krok-1.webp" alt="Zestaw ćwiczeń na liście produktów z przyciskiem kopiowania linku" width="1200" height="166" loading="lazy">

<img src="/assets/blog/link-do-platnosci-czy-sklep/pl/krok-2.webp" class="phone" alt="Ćwiczenia na plecy z przyciskiem Pobierz" width="907" height="235" loading="lazy">

Za miesiąc Anna może zalogować się linkiem z maila i ponownie pobrać ćwiczenia.

## Czego Sellf nie zrobi?

Sellf nie uruchomi za Ciebie serwera. Potrzebujesz też własnego konta Stripe. Jeśli dopiero zbierasz pierwsze zamówienia, zacznij od linku Stripe. Gdy wysyłanie załączników zacznie Ci zabierać wieczory, sprawdź [ile kosztuje własny sklep](/#pricing).
