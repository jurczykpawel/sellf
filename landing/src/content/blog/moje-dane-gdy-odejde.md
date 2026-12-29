---
title: "Eksport klientów ze sklepu: co zabierzesz ze sobą"
keyword: "eksport klientów ze sklepu"
description: "Eksport klientów ze sklepu w Sellfie: zakupy z adresami e-mail pobierasz jako plik. Sprawdź, co z produktami, dostępami, plikami i abonamentami."
date: 2026-12-29
topic: access
cover:
  product: "Kurs fotografii"
  price: "199 zł"
  button: "Eksportuj CSV"
  result: "Klienci w Twoim pliku"
draft: true
---

Tak, eksport klientów ze sklepu zrobisz z panelu: zakupy z adresami e-mail pobierasz jako plik. Cała baza sklepu leży na Twoim koncie albo serwerze. Do pobrania pliku potrzebujesz darmowej licencji Registered.

<figure class="film">
<player-stack src="/assets/blog/moje-dane-gdy-odejde/film-pl.mp4" poster="/assets/blog/moje-dane-gdy-odejde/film-pl.webp" title="Eksport klientów i produktów z Sellfa"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/moje-dane-gdy-odejde/film-pl.webp" src="/assets/blog/moje-dane-gdy-odejde/film-pl.mp4"></video></noscript>
<figcaption>Pobranie płatności i produktów w przykładowym sklepie, na wymyślonych danych.</figcaption>
</figure>

## Jak zrobić eksport klientów ze sklepu?

Przykład. Kasia prowadzi kursy fotografii i wybiera sklep na lata. Zanim wystawi w nim pierwszy kurs za 199 zł, chce wiedzieć, jak z niego wyjść. Zakupy pobiera w trzech krokach:

1. Jeśli nie ma jeszcze klucza Registered, [odbiera go za darmo](/#pricing) i wkleja w ustawieniach licencji.
2. Otwiera **Płatności** i zostawia **Wszystkie statusy** oraz **Cały czas**.
3. Klika **Eksportuj CSV**. Plik można pobrać pięć razy na godzinę.

<figure><img src="/assets/blog/moje-dane-gdy-odejde/pl/krok-1-platnosci.webp" alt="Płatności z przyciskiem Eksportuj CSV" width="1212" height="355" loading="lazy"></figure>

W pliku każdy wiersz to jedno zamówienie: e-mail kupującego, produkt, kwota, waluta, stan płatności, zwrot i data. Są tam też zamówienia niedokończone, więc kupujących wybierzesz po stanie płatności.

Trzy z kolumn pobranego pliku: e-mail, produkt i data. Nagłówki w pliku są po angielsku.

<figure><img src="/assets/blog/moje-dane-gdy-odejde/pl/krok-2-plik.webp" alt="Trzy z kolumn pobranego pliku: e-mail, produkt i data" width="1440" height="536" loading="lazy"></figure>

Ten sam plik przydaje się przy rozliczeniach. Opisuje to [zestawienie sprzedaży dla księgowej](/blog/zestawienie-dla-ksiegowej/). Pobrany plik zawiera dane klientów, więc trzymaj go tak jak faktury.

## Co zabierasz i skąd?

| Co | Skąd |
|---|---|
| Zakupy i e-maile | **Płatności**, **Eksportuj CSV** |
| Produkty | **Produkty**, **Eksportuj**; pełne dane przez API |
| Kto ma dostęp do czego | przez API, z pomocą programisty albo [agenta AI](/blog/agent-ai-w-sklepie/) |
| Pliki i nagrania | stamtąd, gdzie je trzymasz; w Sellfie są linki do nich |
| Faktury | z programu do faktur, na przykład przy [fakturze po NIP-ie](/blog/faktura-po-nipie/) |
| Abonamenty | są na Twoim koncie Stripe |

Plik z **Produktów** ma nazwę, adres, opis, cenę i stan. Waluty ani materiałów w nim nie ma. Obejmuje tylko widoczną stronę listy, czyli do dziesięciu produktów, więc przy większym sklepie pobierz każdą stronę.

<figure><img src="/assets/blog/moje-dane-gdy-odejde/pl/krok-3-produkty.webp" alt="Potwierdzenie eksportu bieżącej listy 10 produktów" width="1027" height="422" loading="lazy" class="phone"></figure>

Osobnego przycisku do pobrania listy użytkowników w panelu nie ma. Klientów z dostępami, zamówienia, produkty i kupony odczytasz przez API. Klucz do API też włącza licencja Registered.

## Czego nie zabierzesz jednym plikiem?

Numery kart zostają w Stripe. Abonamenty też są zapisane na Twoim koncie Stripe i [pobierają opłaty, dopóki ktoś ich nie anuluje](https://docs.stripe.com/billing/subscriptions/cancel), także po zmianie sklepu. Nowe narzędzie musi je rozpoznać i dawać za nie dostęp, a to osobna praca do zaplanowania.

Haseł nie przenosisz, bo ich nie ma: kupujący logują się linkiem z maila.

Kopia wszystkiego to baza danych: w Supabase albo na Twoim serwerze. Darmowy plan Supabase [nie ma codziennych kopii](https://supabase.com/docs/guides/platform/backups), więc rób je co jakiś czas samodzielnie. Jak to zrobić na własnym serwerze, opisuje [dokumentacja Sellfa](https://docs.sellf.app/pl/deployment-coolify/#backup).

## Trzy pytania przed zakupem narzędzia

Zadaj je każdemu sklepowi. Czy dostanę plik z e-mailami? Czyje jest konto, na które wpływają pieniądze? Co z abonamentami, gdy odejdę? W Sellfie: tak, plik pobierasz z panelu. Konto Stripe jest Twoje. Abonamenty zostają na nim, a przeniesienie dostępów do nowego narzędzia to zadanie dla programisty.

W drugą stronę działa to podobnie: tak wygląda [przeniesienie sklepu z WooCommerce](/blog/przeniesienie-sklepu-z-woocommerce/). Zobacz też, [co Sellf daje za darmo i w Pro](/#pricing).
