---
title: "Sprzedaż ebooków na własnej stronie krok po kroku"
keyword: "sprzedaż ebooków"
description: "Sprzedaż ebooków na własnej stronie z dostępem po płatności: gdzie leży plik, co widzi klient i ile zostaje po opłacie Stripe od e-booka za 49 zł."
date: 2026-12-23
topic: products
cover:
  product: "E-book w PDF"
  price: "49 zł"
  button: "Kupuję i pobieram"
  result: "Dostęp do pliku po płatności"
draft: true
---

Sprzedaż ebooków na własnej stronie działa tak: dajesz klientowi przycisk zakupu, a po płatności produkt z przyciskiem **Pobierz** otwiera się na jego e-mail. W Sellfie plik zostaje na Twoim dysku w chmurze, a w produkcie wklejasz do niego link. Płatność idzie na Twoje konto Stripe.

<figure class="film">
<player-stack src="/assets/blog/sprzedaz-plikow-i-ebookow/film-pl.mp4" poster="/assets/blog/sprzedaz-plikow-i-ebookow/film-pl.webp" title="Sprzedaż e-booka w Sellfie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/sprzedaz-plikow-i-ebookow/film-pl.webp" src="/assets/blog/sprzedaz-plikow-i-ebookow/film-pl.mp4"></video></noscript>
<figcaption>Od dodania pliku do produktu po widok klienta z przyciskiem Pobierz, na przykładowych danych.</figcaption>
</figure>

## Jak wygląda sprzedaż ebooków na własnej stronie?

Potrzebujesz trzech rzeczy: pliku, strony z opisem i koszyka z płatnością. Sellf daje stronę produktu i koszyk. Możesz wysłać klientów prosto na tę stronę albo osadzić koszyk na swojej. Sellfa stawiasz na własnych kontach w chmurze albo na serwerze VPS, więc ktoś musi go uruchomić i aktualizować.

Gdzie leży plik? Nie w Sellfie. Wgrywasz go na przykład na Google Drive, Dropbox, OneDrive albo Cloudflare R2 i kopiujesz adres HTTPS. Potem:

1. Dodaj produkt i ustaw cenę.
2. W sekcji **Co dostaje klient** kliknij **Dodaj element treści**.
3. Wybierz rodzaj **Link do pobrania**, wpisz tytuł i wklej adres pliku.

   <figure><img src="/assets/blog/sprzedaz-plikow-i-ebookow/pl/krok-1-plik.webp" alt="Element treści w produkcie: link do pobrania z tytułem i adresem pliku" width="1440" height="900" loading="lazy"></figure>

4. Zapisz produkt i zrób zakup testowy.

## Co widzi klient po zapłacie

Kto kupuje bez konta, dostaje na podany e-mail link logowania. Po kliknięciu otwiera stronę produktu i pobiera plik. Kto jest już zalogowany, ma produkt od razu. Zakup zostaje też w zakładce **Moje produkty**, więc klient nie szuka starej wiadomości z załącznikiem.

<figure><img src="/assets/blog/sprzedaz-plikow-i-ebookow/pl/krok-2-pobierz.webp" alt="Strona kupionego e-booka z przyciskiem Pobierz" width="1440" height="900" loading="lazy"></figure>

Maile z linkiem logowania wysyła usługa logowania (Supabase), więc przed startem ustaw w niej pocztę i sprawdź, czy wiadomość dochodzi.

## Ile zostaje z e-booka za 49 zł

Przykład: Ola sprzedaje e-book z szablonami za 49 zł. Sellf nie pobiera prowizji od sprzedaży. Opłatę bierze Stripe: za standardową kartę z Europejskiego Obszaru Gospodarczego 1,5% i 1 zł ([cennik Stripe](https://stripe.com/en-pl/pricing), sprawdzony 23.12.2026).

- opłata: 1,5% z 49 zł to 0,74 zł, plus 1 zł, razem 1,74 zł,
- zostaje: 47,26 zł z jednej sprzedaży,
- przy 100 sprzedażach: 4726,50 zł.

BLIK i inne karty mają swoje stawki. Do tego dochodzi koszt hostingu, który na start może być zerowy. VAT, faktury i forma działalności to sprawa sprzedawcy, więc ustal je przed pierwszą sprzedażą.

## Na co uważać

Sellf pokazuje link dopiero osobie z dostępem do produktu. Kupujący może jednak skopiować adres i przesłać go dalej, bo sam plik leży u dostawcy. Sellf nie znakuje PDF-ów i nie liczy pobrań. Jeśli to dla Ciebie ważne, wybierz narzędzie, które to robi.

Zastanawiasz się, co jeszcze dołożyć do e-booka? Na przykład zestaw szablonów jako tańszy dodatek w koszyku. Zobacz, [jak zwiększyć wartość zamówienia drugim produktem](/blog/jak-zwiekszyc-wartosc-zamowienia/).

Zobacz, [co jest w darmowej wersji Sellfa i w Pro](/#pricing).
