---
title: "Jak dodać sklep do Google i pokazać produkty"
keyword: "jak dodać sklep do Google"
description: "Jak dodać sklep do Google: Sellf sam przygotowuje strony produktów, a Ty zgłaszasz listę raz w Search Console. Kroki, przykład i typowe przyczyny braku."
date: 2026-12-29
topic: selling
cover:
  product: "Obiady na cały tydzień"
  price: "39 zł"
  button: "Kupuję"
  result: "Jest na liście sklepu"
draft: true
---

Jak dodać sklep do Google? Sklep w Sellfie sam przygotowuje strony produktów dla wyszukiwarki, a Ty zgłaszasz go raz w Google Search Console. Kiedy i na którym miejscu się pokażą, decyduje Google.

<figure class="film">
<player-stack src="/assets/blog/produkty-w-google/film-pl.mp4" poster="/assets/blog/produkty-w-google/film-pl.webp" title="E-book Zosi na liście stron sklepu"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/produkty-w-google/film-pl.webp" src="/assets/blog/produkty-w-google/film-pl.mp4"></video></noscript>
<figcaption>Zosia poprawia nazwę i opis e-booka i znajduje jego adres na liście stron sklepu. Dane są przykładowe.</figcaption>
</figure>

## Co sklep robi za Ciebie?

Weźmy przykład. Zosia sprzedaje e-book z obiadami na cały tydzień za 39 zł. Wpisuje jego tytuł w Google i go tam nie widzi. Sklep prowadzi listę swoich stron pod adresem `/sitemap.xml`. Nowy produkt trafia na nią w ciągu minuty, jeśli jest aktywny, włączone ma **Widoczny na stronie sklepu** i trwa jego sprzedaż.

Do tego strona produktu podaje Google nazwę, opis, zdjęcie, cenę, którą widzi klient (także promocyjną), i walutę. Gdy klient sam wybiera kwotę, ceny nie podajemy. Produkt po polsku i po angielsku ma osobne adresy. Strona płatności do Google nie trafia.

Produkt ukryty nadal da się kupić z linku, ale nie zgłaszamy go do Google.

## Jak dodać sklep do Google w trzech krokach?

1. W panelu otwórz produkt. W sekcji **Podstawy** popraw **Nazwę produktu**, a w sekcji **Oferta** pole **Opis**. W sekcji **Sprzedaż i rozliczenia** sprawdź, czy włączone jest **Widoczny na stronie sklepu**, i kliknij **Aktualizuj produkt**.

<figure><img src="/assets/blog/produkty-w-google/pl/nazwa-i-opis.webp" alt="Opis e-booka w edycji produktu" width="1000" height="1000" loading="lazy" class="phone"></figure>

Na zrzucie widać **Opis**. Nazwa i Opis to tytuł i tekst strony, więc użyj w nazwie słów, które wpisuje klient. Google może pokazać w wynikach inny fragment strony.

<figure><img src="/assets/blog/produkty-w-google/pl/widoczny.webp" alt="Zaznaczone pole Widoczny na stronie sklepu" width="1000" height="1000" loading="lazy" class="phone"></figure>

2. Otwórz w przeglądarce `twoj-sklep.pl/sitemap.xml`, a potem adres, który tam widzisz. Na liście znajdziesz stronę swojego produktu.

<figure><img src="/assets/blog/produkty-w-google/pl/adres-na-liscie.webp" alt="Adres e-booka na liście stron sklepu" width="1000" height="1000" loading="lazy" class="phone"></figure>

3. W [Google Search Console](https://support.google.com/webmasters/answer/9008080) dodaj usługę typu **Domena** i potwierdź, że jest Twoja. Google da Ci krótki tekst, który wklejasz w ustawieniach domeny jako wpis TXT, więc nie ruszasz kodu strony. Potem w raporcie **Mapy witryn** w polu **Dodaj nową mapę witryny** wpisz pełny adres, na przykład `https://twoj-sklep.pl/sitemap.xml`, i kliknij **Prześlij** ([pomoc Google](https://support.google.com/webmasters/answer/7451001)). Wpis w domenie bywa widoczny od razu, czasem dopiero po dwóch–trzech dniach. Ten sposób wymaga własnej domeny, więc gdy sklep stoi jeszcze na darmowym adresie (np. `…vercel.app`), najpierw podłącz domenę.

## Nie widzę produktu w Google. Dlaczego?

| Co się dzieje | Co sprawdzić |
|---|---|
| Produkt ukryty na stronie sklepu | Włącz **Widoczny na stronie sklepu** |
| Produkt nieaktywny albo przed datą **Dostępny od** | Włącz produkt, popraw datę |
| Sklep zgłoszony wczoraj | Poczekaj. Według [Google](https://developers.google.com/search/docs/fundamentals/seo-starter-guide) niektóre zmiany widać po kilku godzinach, inne dopiero po kilku miesiącach |
| Opis z jednego zdania | Dopisz, co klient dostanie, dla kogo i w jakiej formie |

Zgłoszenie listy nie daje gwarancji: Google sam decyduje, co trafi do wyników.

A asystenci AI? Wyszukiwarki asystentów, które podają link do źródła, mogą czytać Twój sklep, a roboty zbierające treści do uczenia modeli sklep prosi, żeby go omijały.

Zosia mogłaby też zadbać o samą stronę sprzedażową: zobacz [jak ją zrobić bez kodowania](/blog/strona-sprzedazowa-bez-kodowania/). A gdy ktoś już trafi do sklepu, [linki UTM pokażą, skąd przyszedł](/blog/skad-przychodza-kupujacy/). Jeśli to Twój pierwszy produkt, pomogą [podpowiedzi w panelu](/blog/pierwszy-produkt-z-podpowiedziami/). Sklep na własnej domenie i bez prowizji od sprzedaży opisują [funkcje Sellfa](/#features).
