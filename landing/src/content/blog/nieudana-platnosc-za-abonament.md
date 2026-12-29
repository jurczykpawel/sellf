---
title: "Nieudana płatność za abonament: co z dostępem"
keyword: "nieudana płatność za abonament"
description: "Nieudana płatność za abonament w Sellfie: to Ty wybierasz, ile dni klient ma jeszcze dostęp. Na start to 14 dni, a udana płatność go przywraca."
date: 2026-12-29
topic: access
draft: true
cover:
  product: "Klub robótek"
  price: "39 zł / mies."
  button: "Zapłać"
  result: "14 dni na kartę"
---

Po nieudanej płatności za abonament w Sellfie to Ty wybierasz, ile dni klientka ma jeszcze dostęp. Na start to 14 dni. Stripe w tym czasie próbuje pobrać pieniądze jeszcze raz, a udana płatność przywraca dostęp.

<figure class="film">
<player-stack src="/assets/blog/nieudana-platnosc-za-abonament/film-pl.mp4" poster="/assets/blog/nieudana-platnosc-za-abonament/film-pl.webp" title="Karta nie przeszła przy odnowieniu abonamentu"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/nieudana-platnosc-za-abonament/film-pl.webp" src="/assets/blog/nieudana-platnosc-za-abonament/film-pl.mp4"></video></noscript>
<figcaption>Od liczby dni w produkcie po opłacony abonament, na wymyślonych danych w trybie testowym Stripe.</figcaption>
</figure>

## Nieudana płatność za abonament: kiedy kończy się dostęp?

Przykład: Magda prowadzi klub robótek na drutach za 39 zł miesięcznie. Jednej z klubowiczek, Basi, wygasła karta. To częsty powód i da się go załatwić bez nerwów.

1. Magda otwiera **Produkty** i edytuje abonament.
2. Przy ustawieniach abonamentu wpisuje liczbę w polu **Dostęp po nieudanej płatności (dni)**, od 0 do 90.
3. Klika **Aktualizuj produkt**.

<figure><img src="/assets/blog/nieudana-platnosc-za-abonament/pl/dni-dostepu.webp" alt="Pole Dostęp po nieudanej płatności (dni) z liczbą 14" width="880" height="600" loading="lazy" class="phone"></figure>

Dni liczą się od końca ostatniego opłaconego okresu. Zmiana działa też na obecne członkinie, od najbliższej nieudanej próby pobrania.

## Co widzi Basia, a co Magda

Basia przez te dni normalnie otwiera wzory. W **Moich zakupach** przy abonamencie widzi **Zaległe płatności**.

<figure><img src="/assets/blog/nieudana-platnosc-za-abonament/pl/zalegla.webp" alt="Moje zakupy Basi: abonament ze stanem Zaległe płatności" width="880" height="600" loading="lazy" class="phone"></figure>

Karty w sklepie jeszcze nie zmieni. Nowy numer podaje przez link z maila od Stripe, więc włącz w Stripe [maile o nieudanej płatności](https://docs.stripe.com/billing/revenue-recovery/customer-emails) z linkiem do strony Stripe. Gdy płatność przejdzie, abonament jest znów opłacony.

<figure><img src="/assets/blog/nieudana-platnosc-za-abonament/pl/oplacona.webp" alt="Moje zakupy Basi: abonament znów aktywny" width="880" height="600" loading="lazy" class="phone"></figure>

Gdy dni miną bez wpłaty, Basia widzi **Dostęp wygasł**. Magda widzi datę końca dostępu w **Użytkownicy**, a samą nieudaną płatność w panelu Stripe.

## Co ustawić w Stripe, żeby to działało razem

Sellf pilnuje dostępu, a pieniądze pobiera Stripe. Dlatego warto raz przejść trzy ustawienia:

1. **Maile o nieudanej płatności.** Włącz je w **Revenue recovery → Emails** i wybierz link do strony Stripe. To tam Basia podaje nową kartę.
2. **Ponowne próby.** Domyślne próby przez 2 tygodnie możesz zostawić. Gdy w Sellfie dajesz więcej dni, wydłuż je.
3. **Co po ostatniej próbie.** Wybierz zakończenie subskrypcji, żeby nie wisiała w nieskończoność.

Warto też raz napisać do klubowiczek, że w razie kłopotu z kartą dostaną od Stripe maila z linkiem. Nie zdziwią się, gdy go zobaczą, i od razu wiedzą, gdzie kliknąć.

## Ile dni ustawić

| Dni | Dla kogo | Co się stanie |
|---|---|---|
| 0 | drogie materiały, które mają być otwarte tylko dla opłaconych | dostęp kończy się od razu po odrzuceniu karty |
| 7 | cotygodniowe nowości | tydzień na nową kartę |
| 14 | na start, tak jak domyślnie | pasuje do ponownych prób Stripe |
| 30 | długie członkostwa ze stałymi klubowiczkami | miesiąc zapasu, ustaw w Stripe miesiąc ponownych prób |

Stripe domyślnie próbuje pobrać pieniądze do 8 razy w ciągu 2 tygodni ([Smart Retries](https://docs.stripe.com/billing/revenue-recovery/smart-retries)), dlatego 14 dni pasuje bez zmian. Okres prób zmienisz w **Billing → Revenue recovery → Retries**. Gdy Stripe zakończy subskrypcję po ostatniej próbie, dostęp kończy się razem z nią, więc nie dawaj w Sellfie więcej dni, niż trwają próby.

Przykład na liczbach, a nie wynik klientki: w klubie jest 60 członkiń po 39 zł, czyli 2340 zł miesięcznie. Trzem nie przeszła karta. Dwie zapłacą w kolejnym tygodniu, więc zostaje 59 płatności, czyli 2301 zł przed opłatami Stripe.

To ustawienie jest w Sellfie od 2026.12.6 z 26 grudnia 2026. Jak otworzyć klub, pokazuje [sprzedaż subskrypcji](/blog/sprzedaz-abonamentu/). Gdy ktoś zapłacił, a dostępu nie ma, pomoże [ten poradnik](/blog/klient-zaplacil-i-nie-ma-dostepu/). Zobacz też, [jak Sellf obsługuje abonamenty](/#feature-subscriptions).
