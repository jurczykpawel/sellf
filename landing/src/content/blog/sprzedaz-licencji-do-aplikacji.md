---
title: "Sprzedaż licencji na oprogramowanie bez arkusza"
keyword: "sprzedaż licencji na oprogramowanie"
description: "Sprzedaż licencji na oprogramowanie w Sellfie: włączasz klucz w produkcie, klient widzi go po zakupie, a Twój program sam sprawdza, czy jest ważny."
date: 2026-12-25
topic: integrations
cover:
  product: "Wtyczka PRO"
  price: "199 zł"
  field: "klucz po zakupie"
  button: "Kup licencję"
  result: "Klucz od razu"
draft: true
---

Sprzedaż licencji na oprogramowanie nie wymaga wysyłania kluczy z arkusza: włączasz klucz w produkcie, a klient widzi go po zakupie. Twój program sam sprawdza, czy klucz jest ważny. To wpis o wydawaniu kluczy, podatki to osobny temat.

<figure class="film">
<player-stack src="/assets/blog/sprzedaz-licencji-do-aplikacji/film-pl.mp4" poster="/assets/blog/sprzedaz-licencji-do-aplikacji/film-pl.webp" title="Sprzedaż licencji w Sellfie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/sprzedaz-licencji-do-aplikacji/film-pl.webp" src="/assets/blog/sprzedaz-licencji-do-aplikacji/film-pl.mp4"></video></noscript>
<figcaption>Od włączenia klucza w produkcie po klucz na telefonie klientki, na wymyślonych danych.</figcaption>
</figure>

## Jak wygląda sprzedaż licencji na oprogramowanie?

Marcin zrobił wtyczkę do rezerwacji i sprzedaje ją za 199 zł. Dziś po każdej wpłacie przepisuje klucz z arkusza do maila. W Sellfie ustawia to raz, a potem klucze wydają się same.

Wystawianie kluczy wymaga licencji Sellfa w planie **Pro**.

1. Wchodzisz w **Ustawienia → Licencja**, znajdujesz **Klucz podpisujący licencje** i klikasz **Wygeneruj klucz**. Robisz to raz na cały sklep.
2. Otwierasz produkt, a w nim **Co dostaje klient** i sekcję **Klucz licencyjny**. Zaznaczasz **Wystaw klucz licencyjny przy zakupie**.
3. W polu **Poziom licencji** wpisujesz `pro`, a w polu **Ważność (dni)** 365. Po poziomie program poznaje, które funkcje włączyć. Gdy klucz ma działać bez terminu, zostaw liczbę dni pustą.
4. Uczysz program sprawdzać klucz. Programista wkleja gotowy plik z [dokumentacji](https://docs.sellf.app/pl/license-integration/) albo daje agentowi AI gotowy prompt z tej samej strony.

<figure><img src="/assets/blog/sprzedaz-licencji-do-aplikacji/pl/krok-1-klucz.webp" alt="Sekcja Klucz licencyjny z zaznaczonym wystawianiem, poziomem pro i ważnością 365 dni" width="802" height="878" loading="lazy" class="phone"></figure>

## Co widzi klient po zakupie

Kupujący bez konta klika link logowania z maila. Na stronie produktu widzi **Klucz licencyjny**, stan **Ważna**, datę przy napisie „Wygasa” i przycisk **Kopiuj**. Kopiuje klucz i wkleja go do wtyczki.

Klucz może też iść mailem. Włącz w **Ustawienia → Sklep → Maile do kupujących** opcję **Wysyłaj maile do kupujących przez Supabase**.

<figure><img src="/assets/blog/sprzedaz-licencji-do-aplikacji/pl/krok-2-strona.webp" alt="Strona produktu na telefonie z kluczem licencyjnym, stanem Ważna i przyciskiem Kopiuj" width="936" height="1042" loading="lazy" class="phone"></figure>

## Co się dzieje z kluczem później

| Co się dzieje | Co z kluczem |
|---|---|
| Zakup | klient dostaje klucz od razu |
| Mija rok | stan **Wygasła** i przycisk **Odnów licencję** |
| Pełny zwrot | stan **Cofnięta** |
| Częściowy zwrot | klucz działa dalej |

Po roku klient klika **Odnów licencję**, płaci i dostaje nowy klucz z nowym terminem.

Klucz przestaje działać także po anulowaniu zamówienia i po zakończeniu abonamentu, a na czas sporu z bankiem jest wstrzymany. Cofnięcie dociera do programu, gdy ten sprawdzi klucz w sieci. A jeśli program w ogóle nie sprawdza klucza, sam klucz niczego nie blokuje. Dlatego przed startem kup licencję na próbę, wklej klucz do programu i sprawdź, czy się odblokował.

## Ile zostaje z licencji za 199 zł

To przykład, a nie wynik klienta. Sellf nie bierze prowizji. Za standardową kartę z Europejskiego Obszaru Gospodarczego Stripe bierze 1,5% i 1 zł ([cennik Stripe](https://stripe.com/en-pl/pricing), sprawdzony 25.12.2026). Od 199 zł to 3,99 zł, więc Marcinowi zostaje 195,01 zł, przed VAT i kosztem serwera.

## Kiedy klucz nie jest potrzebny

Klucz pasuje do programu, wtyczki albo szablonu, który potrafi go sprawdzić. Jeśli sprzedajesz gotowe pliki, wystarczy [sprzedaż ebooków i plików](/blog/sprzedaz-plikow-i-ebookow/). Jeśli dostęp ma trwać miesiąc, zobacz [dostęp na czas](/blog/dostep-na-czas/). Porównujesz z inną platformą? Przeczytaj o [alternatywie dla Lemon Squeezy](/blog/alternatywa-dla-lemon-squeezy/). A [tu jest więcej o kluczach w Sellfie](/#feature-licenses).
