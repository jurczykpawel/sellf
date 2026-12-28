---
title: "Strona tylko dla kupujących na Twoim blogu"
keyword: "strona tylko dla kupujących"
description: "Strona tylko dla kupujących na Twoim blogu: kopiujesz kod z Sellfa, wklejasz go na stronie, a kto kupił, loguje się e-mailem i czyta. Bez przenosin."
date: 2026-12-24
topic: integrations
cover:
  product: "Kurs o roślinach"
  price: "79 zł"
  field: "twoj@email.com"
  button: "Kupuję"
  result: "Lekcja dla kupujących"
draft: true
---

Strona tylko dla kupujących to Twoja dotychczasowa strona z kodem z Sellfa. Kopiujesz gotowy kod i wklejasz go na stronie. Kto kupił, loguje się e-mailem i czyta, a pozostali trafiają na stronę produktu.

<figure class="film">
<player-stack src="/assets/blog/blokada-tresci-na-stronie/film-pl.mp4" poster="/assets/blog/blokada-tresci-na-stronie/film-pl.webp" title="Strona tylko dla kupujących w Sellfie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/blokada-tresci-na-stronie/film-pl.webp" src="/assets/blog/blokada-tresci-na-stronie/film-pl.mp4"></video></noscript>
<figcaption>Od kodu w panelu po lekcję na przykładowym blogu, na wymyślonych danych.</figcaption>
</figure>

## Jak zrobić stronę tylko dla kupujących?

Ola ma na blogu lekcję o przesadzaniu roślin. Chce ją pokazać tylko osobom, które kupiły jej kurs za 79 zł. Lekcja zostaje pod tym samym adresem, a Ola robi pięć rzeczy:

1. Dodaje w Sellfie produkt z ceną 79 zł. W treści produktu wpisuje link do lekcji, żeby kupujący wiedział, gdzie ją znaleźć.
2. Dopisuje adres bloga do dozwolonych adresów sklepu. To ten sam krok co przy [kasie na własnej stronie](/blog/formularz-zapisu-na-wlasnej-stronie/). Przy instalacji sklepu ustawia też `LOGINWALL_SECRET` z [instrukcji](https://docs.sellf.app/pl/deployment-vercel-netlify/).
3. W menu przy produkcie wybiera **Generuj kod login wall** i klika **Kopiuj kod**.

   <figure><img src="/assets/blog/blokada-tresci-na-stronie/pl/krok-1-kod.webp" alt="Okno z kodem login wall do wklejenia na stronę" width="931" height="854" loading="lazy" class="phone"></figure>

4. Wkleja kod w sekcji `<head>` strony z lekcją i zapisuje.
5. Otwiera lekcję w oknie prywatnym, żeby zobaczyć to, co widzi nowy czytelnik.

## Kto co widzi

Kupująca otwiera adres lekcji, podaje e-mail i klika link z wiadomości. Wraca na lekcję i czyta.

<figure><img src="/assets/blog/blokada-tresci-na-stronie/pl/krok-2-lekcja.webp" alt="Lekcja o przesadzaniu roślin na blogu po zalogowaniu" width="936" height="797" loading="lazy" class="phone"></figure>

| Kto otwiera stronę | Co widzi |
|---|---|
| Gość | logowanie e-mailem; po nim lekcję, jeśli kupił, a w innym razie stronę produktu |
| Zalogowany bez zakupu | stronę produktu |
| Kupujący | lekcję |
| Kupujący po wygaśnięciu dostępu | stronę produktu |

Kto nie kupił, ląduje na stronie produktu z ceną i może kupić kurs. Ola nie musi więc tłumaczyć nikomu, gdzie kupić kurs: odpowiedź pojawia się sama, dokładnie w chwili, gdy ktoś chce przeczytać lekcję.

<figure><img src="/assets/blog/blokada-tresci-na-stronie/pl/krok-3-produkt.webp" alt="Strona produktu z ceną 79 zł, na którą trafia osoba bez zakupu" width="785" height="914" loading="lazy" class="phone"></figure>

Jeśli chcesz dać dostęp na określony czas, ustaw go w produkcie. Tak działa [dostęp na 30 dni](/blog/dostep-na-czas/).

## Zanim podasz adres lekcji

Sprawdź trzy rzeczy. Po pierwsze, otwórz lekcję w oknie prywatnym: zamiast treści powinno pojawić się logowanie do sklepu. Po drugie, wejdź do produktu z [kodem na 100%](/blog/darmowy-dostep-bez-karty/), tak kupisz go na próbę za 0 zł, i zaloguj się tym samym adresem e-mail. Powinna otworzyć się lekcja. Po trzecie, zajrzyj na stronę na telefonie, bo wielu czytelników wejdzie właśnie z niego.

Kupujący nie musi pamiętać hasła. Wystarczy adres, którym kupił, i kliknięcie linku z wiadomości. Jeśli wróci na tej samej przeglądarce, często zobaczy lekcję od razu. Ola nie wysyła więc nikomu haseł ani nowych linków ręcznie, a o dostępie decyduje zakup w jej sklepie.

Blog zostaje taki, jaki był. Zmienia się tylko to, kto może przeczytać tę jedną stronę. Kolejne lekcje zabezpieczysz tym samym kodem, jeśli należą do tego samego kursu.

## Co gdzie trzymać

To dobra zasłona na lekcję albo artykuł. Pliki do pobrania i nagrania, na których Ci zależy, trzymaj w samym produkcie w Sellfie: tak sprzedasz [e-booki](/blog/sprzedaz-plikow-i-ebookow/) i [kurs wideo](/blog/sprzedaz-kursu-wideo/). Możesz też zasłonić tylko fragment strony: w menu produktu wybierz **Generuj kod blokowania elementów**.

Zobacz, [jak działa login wall](/#login-wall) i [co Sellf daje za darmo i w Pro](/#pricing).
