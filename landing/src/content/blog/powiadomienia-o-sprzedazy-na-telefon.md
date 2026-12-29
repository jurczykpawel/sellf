---
title: "Powiadomienie o sprzedaży na telefon co wieczór"
keyword: "powiadomienie o sprzedaży na telefon"
description: "Powiadomienie o sprzedaży na telefon raz dziennie: gotowy szablon n8n wysyła na Telegram liczbę zamówień i kwotę. Zobacz, co ustawić krok po kroku."
date: 2026-12-29
topic: integrations
draft: true
cover:
  product: "Plan treningowy dla biegaczy"
  price: "49 zł"
  button: "Kup plan"
  result: "Wieczorem raport na telefonie"
---

Powiadomienie o sprzedaży na telefon dostaniesz raz dziennie, o wybranej godzinie: jedną wiadomość na Telegramie ze sprzedażą z tego dnia. Robi to gotowy szablon, który codziennie zagląda do sklepu i pisze do Ciebie. Możesz też dostawać wiadomość o każdej sprzedaży z osobna.

<figure class="film">
<player-stack src="/assets/blog/powiadomienia-o-sprzedazy-na-telefon/film-pl.mp4" poster="/assets/blog/powiadomienia-o-sprzedazy-na-telefon/film-pl.webp" title="Sprzedaż na telefonie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/powiadomienia-o-sprzedazy-na-telefon/film-pl.webp" src="/assets/blog/powiadomienia-o-sprzedazy-na-telefon/film-pl.mp4"></video></noscript>
<figcaption>Przykład na wymyślonych danych. Ekran telefonu to rysunek z treścią, którą składa szablon.</figcaption>
</figure>

## Jak wygląda powiadomienie o sprzedaży na telefon?

Zosia sprzedaje plan treningowy dla biegaczy za 49 zł i poradnik o rozgrzewce za 29 zł. To przykład: jednego dnia sprzedaje trzy plany i jeden poradnik, razem 176 zł. Wieczorem na jej telefonie pojawia się:

> 📊 **Raport sprzedaży Sellf**<br>
> 📅 2026-12-29
>
> 💰 Przychód dziś: **176,00 zł**<br>
> 🛒 Zamówienia dziś: **4**<br>
> 👥 Osoby z dostępem: **4**<br>
> 📦 Aktywne produkty: **2**<br>
> ↩️ Prośby o zwrot: **0**
>
> 🏆 **Najlepsze produkty (dziś):**<br>
> 1\. Plan treningowy dla biegaczy - 147,00 zł<br>
> 2\. Rozgrzewka przed biegiem - 29,00 zł

**Osoby z dostępem** to wszyscy, którzy mają dostęp do Twoich produktów, także ci z poprzednich dni. **Prośby o zwrot** to te, które czekają na Twoją decyzję.

## Co jest potrzebne?

- n8n, czyli program do automatyzacji. Możesz postawić go u siebie albo opłacać abonament.
- Konto na Telegramie i własny bot, którego zakładasz u @BotFather.
- Klucz ze sklepu. Utworzysz go po [darmowej rejestracji sklepu](/#pricing).

## Jak to ustawić?

1. Pobierz [szablon dziennego raportu](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-daily-sales-report-PL.json) i zaimportuj go w n8n przez **Import from File**.
2. W panelu Sellfa otwórz **Klucze API**, kliknij **Utwórz klucz API**, nazwij go i od razu skopiuj. Zobaczysz go tylko raz.

   <figure><img src="/assets/blog/powiadomienia-o-sprzedazy-na-telefon/pl/klucz.webp" alt="Nowy klucz Raport na telefon z wybranym zestawem Tylko odczyt" width="931" height="480" loading="lazy" class="phone"></figure>

3. W n8n wklej klucz w jedno pole: w klockach **Get Dashboard Stats** i **Get Top Products** dodaj poświadczenie **Header Auth** o nazwie `Authorization` i wartości `Bearer`, spacja, Twój klucz.
4. W klocku **Configuration (EDIT ME)** wpisz adres sklepu i numer czatu. Jak go znaleźć, mówi [instrukcja n8n](https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.telegram/common-issues/).
5. W **Send to Telegram** podłącz swojego bota.
6. Szablon startuje o 9:00 i liczy sprzedaż od początku dnia, więc rano pokaże prawie nic. W klocku **Every Day at 9:00** ustaw wieczór, na przykład 21:00, sprawdź strefę czasową i włącz automatyzację. Zakupy po 21:00 zobaczysz w panelu, a gdy wolisz mieć w raporcie prawie cały dzień, ustaw 23:30.

   <figure><img src="/assets/blog/powiadomienia-o-sprzedazy-na-telefon/pl/telefon.webp" alt="Telefon z raportem: przychód 176,00 zł, cztery zamówienia i dwa produkty" width="907" height="838" loading="lazy" class="phone"></figure>

Pozostałe szczegóły znajdziesz w [opisie szablonów na GitHubie](https://github.com/jurczykpawel/sellf/tree/main/n8n#shared-setup). Więcej o kluczach mówi [dokumentacja Sellfa](https://docs.sellf.app/pl/api/).

Zwykły klucz daje pełny dostęp do sklepu, więc wklej go tylko w programie, któremu ufasz. W Sellf Pro możesz wybrać **Tylko odczyt** i ten do raportu w zupełności wystarczy.

## Kiedy wystarczy sam panel?

Jeśli sprzedajesz kilka rzeczy w miesiącu i często zaglądasz do sklepu, panel wystarczy. Szkoda czasu na automat.

Opłaca się, gdy sprzedaż ogląda więcej osób. Wspólny czat z Twoim wspólnikiem i jeden raport wieczorem kończą pytania „ile dziś weszło?”. Drugi przypadek to premiera. Zamiast odświeżać stronę, czekasz na wiadomość.

Wolisz wiedzieć o każdej sprzedaży od razu? Sklep sam daje o niej znać, a Ty w n8n przekazujesz ją na Telegram. Połączenie ustawisz tak jak we wpisie [klient na liście mailingowej po zakupie](/blog/po-zakupie-klient-na-liscie-mailowej/), a na końcu zamiast programu do newslettera wstawiasz klocek Telegrama.

Jeśli chcesz o sprzedaż pytać własnymi słowami, zobacz [agenta AI w sklepie](/blog/agent-ai-w-sklepie/).
