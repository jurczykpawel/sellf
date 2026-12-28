---
title: "Płatności na stronie internetowej, którą już masz"
keyword: "płatności na stronie internetowej"
description: "Płatności na stronie internetowej bez przenosin do sklepu: włącz osadzanie w Sellfie, wklej fragment kodu i sprzedawaj albo zbieraj zapisy e-mail."
date: 2026-12-24
topic: integrations
cover:
  product: "E-book o roślinach"
  price: "39 zł"
  field: "twoj@email.com"
  button: "Kupuję"
  result: "Kasa na Twoim blogu"
draft: true
---

Płatności na stronie internetowej, którą już masz, dodasz bez przenosin do nowego sklepu. W Sellfie włączasz osadzanie produktu, kopiujesz dwie linijki kodu i wklejasz je na stronie. Klient płaci kartą w tym miejscu, a przy darmowym materiale zostawia e-mail.

<figure class="film">
<player-stack src="/assets/blog/formularz-zapisu-na-wlasnej-stronie/film-pl.mp4" poster="/assets/blog/formularz-zapisu-na-wlasnej-stronie/film-pl.webp" title="Kasa Sellfa na blogu"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/formularz-zapisu-na-wlasnej-stronie/film-pl.webp" src="/assets/blog/formularz-zapisu-na-wlasnej-stronie/film-pl.mp4"></video></noscript>
<figcaption>Od włączenia osadzania po kasę i zapis na przykładowym blogu, na wymyślonych danych.</figcaption>
</figure>

## Jak zrobić płatności na stronie internetowej, którą już masz?

Ola prowadzi blog o roślinach. Napisała e-booka i chce go sprzedawać pod artykułem, który ludzie i tak czytają. Potrzebuje dwóch rzeczy: działającego sklepu Sellf i strony, na której da się wkleić kod. Sellf instaluje się u siebie, więc sklep stawiasz raz, a potem osadzasz z niego produkty.

1. Otwórz produkt, znajdź sekcję **Osadzanie koszyka (embed)** i włącz **Pozwól osadzić koszyk tego produktu na cudzej stronie**. Zapisz.
2. Dopisz adres swojej strony tam, gdzie stoi Twój sklep, w ustawieniach hostingu. Wpisz sam początek, np. `https://blogoli.pl`, bez dalszej części linku, i uruchom sklep ponownie. To zmienna `SELLF_EMBED_ALLOWED_ORIGINS` z [instrukcji instalacji](https://docs.sellf.app/pl/deployment-vercel-netlify/).
3. W menu przy produkcie wybierz **Generuj kod osadzania koszyka** i kliknij **Kopiuj kod**.

   <figure><img src="/assets/blog/formularz-zapisu-na-wlasnej-stronie/pl/krok-1-kod.webp" alt="Okno z gotowym kodem do wklejenia na swoją stronę" width="931" height="422" loading="lazy" class="phone"></figure>

4. Wklej fragment w treści strony, tam gdzie ma być kasa. Wygląda tak:

```html
<div data-sellf-embed data-product-slug="rosliny"></div>
<script src="https://shop.example.com/embed/v1/checkout.js"></script>
```

5. Otwórz swoją stronę i zrób próbny zakup.

Jeśli wolisz mały przycisk zamiast całej kasy, zaznacz **Tryb modal**. Kliknięcie otworzy kasę w okienku nad stroną.

## Co zobaczy czytelnik na Twojej stronie

**Produkt płatny.** W miejscu wklejonego fragmentu pojawia się kasa z ceną i polami karty. Przyjmuje też BLIK, jeśli włączysz go w Stripe. Po płatności kupujący przechodzi na stronę Twojego sklepu i dostaje na e-mail link, którym wraca po materiał.

<figure><img src="/assets/blog/formularz-zapisu-na-wlasnej-stronie/pl/krok-2-kasa.webp" alt="Kasa Sellfa osadzona pod artykułem na blogu" width="917" height="2484" loading="lazy" class="phone"></figure>

**Darmowy materiał**, czyli produkt za 0 zł. Zamiast kasy pojawia się pole na e-mail i przycisk **Uzyskaj dostęp**. Po kliknięciu czytelnik widzi „Sprawdź pocztę” i nadal jest na Twojej stronie. Materiał otwiera linkiem z wiadomości. Tak zbierzesz adresy, na przykład [przed premierą](/blog/maile-przed-premiera/).

<figure><img src="/assets/blog/formularz-zapisu-na-wlasnej-stronie/pl/krok-3-zapis.webp" alt="Darmowy materiał na blogu: pole na e-mail i komunikat o sprawdzeniu poczty" width="917" height="756" loading="lazy" class="phone"></figure>

## Język, rabaty i kilka produktów

Przyciski w osadzonej kasie są po polsku, gdy Twoja strona jest oznaczona jako polska. Kreatory stron zwykle robią to same, na podstawie ustawionego języka.

Na promocję możesz podać kod rabatowy od razu w fragmencie, dopisując `data-coupon="WIOSNA25"` obok nazwy produktu. Kupujący zobaczy go w polu nad kasą i może go zmienić.

Każdy produkt ma własny fragment. Ola wkleja płatnego e-booka pod dłuższym artykułem, a darmową checklistę na stronie z linkami, które udostępnia w mediach społecznościowych. Oba produkty edytuje w jednym sklepie, więc cenę zmienia w jednym miejscu, a strony zostają bez zmian.

## Zanim opublikujesz

Sprawdź, czy Twój kreator stron pozwala wkleić własny kod i go uruchamia. Jeśli strona pokazuje kod jako zwykły tekst, poszukaj bloku typu „HTML”. W panelu Stripe dodaj adres regulaminu, bo bez niego osadzona kasa nie zadziała. Potem kup swój produkt na próbę i sprawdź, czy mail z linkiem dochodzi.

Sellf nie bierze prowizji od sprzedaży. Płacisz opłatę Stripe za płatność i utrzymanie sklepu. Jeśli masz film i chcesz zbierać zapisy w samym odtwarzaczu, opisują to [formularze PlayerStack](https://docs.sellf.app/pl/playerstack-leads/). Jak dodać plik do produktu, pokazuje [sprzedaż e-booków na własnej stronie](/blog/sprzedaz-plikow-i-ebookow/).

Zobacz, [co Sellf daje za darmo i w Pro](/#pricing).
