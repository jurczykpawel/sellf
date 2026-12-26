---
title: "Dlaczego maile trafiają do spamu po zakupie?"
keyword: "maile trafiają do spamu"
description: "Klientka zapłaciła i czeka na link? Sprawdź, dlaczego maile trafiają do spamu, jak podłączyć własną pocztę w Supabase i co odpisać klientce po zakupie."
date: 2026-12-26
topic: funnels
cover:
  product: "Planer tygodnia"
  price: "29 zł"
  button: "Wyślij link ponownie"
  result: "Anna otwiera planer"
draft: true
---

Jeśli maile trafiają do spamu, potwierdź u dostawcy poczty, że wysyłasz je ze swojej domeny. Jeśli do klientów w ogóle nie dochodzą, sprawdź, czy Twój sklep nadal korzysta z testowej poczty Supabase. Podłącz własną pocztę i wyślij próbny link na Gmaila.

<figure class="film">
<player-stack src="/assets/blog/maile-logowania-nie-dochodza/film-pl.mp4" poster="/assets/blog/maile-logowania-nie-dochodza/film-pl.webp" title="Druga wiadomość z linkiem w Sellfie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/maile-logowania-nie-dochodza/film-pl.webp" src="/assets/blog/maile-logowania-nie-dochodza/film-pl.mp4"></video></noscript>
<figcaption>Anna wysyła link ponownie i otwiera planer. Dane są wymyślone.</figcaption>
</figure>

## Dlaczego maile trafiają do spamu albo w ogóle nie dochodzą?

| Co widzisz | Co mogło się stać | Co zrobić |
|---|---|---|
| Ty dostajesz link, żaden klient go nie dostaje | Działa jeszcze poczta testowa | Podłącz własną pocztę w Supabase |
| Mail jest w spamie | Gmail ma kłopot z potwierdzeniem nadawcy | Sprawdź wpisy w domenie |
| Pierwsze maile doszły, w dniu premiery wysyłka stanęła | W godzinę przyszło więcej zamówień, niż możesz wysłać maili | Sprawdź limit w Supabase i u dostawcy |
| Mail doszedł, link wygasł | Firmowa poczta mogła go otworzyć | Sprawdź, [jak działa link w firmowej poczcie](/blog/maile-logowania-w-firmowej-poczcie/) |

Weźmy przykład. Lena sprzedaje planer tygodnia za 29 zł. Wczoraj kupiła go na swój adres. Mail doszedł od razu. Dziś Anna pisze „Zapłaciłam i nic nie mam. Nawet w spamie”.

Lena zrobiła próbę na adres, którym zakładała sklep. [Testowa poczta Supabase](https://supabase.com/docs/guides/auth/auth-smtp) wysyła najwyżej dwa maile na godzinę i tylko do osób z zespołu projektu. Anna może czekać do jutra i dalej nic nie dostanie.

## Jak Lena sprawdza wysyłkę na Gmaila?

1. Zakłada konto u dostawcy poczty do wysyłania potwierdzeń zamówień. Wybiera adres we własnej domenie. Jako nazwę nadawcy wpisuje „Sklep Leny”. Anna zna tę nazwę ze strony, na której płaciła.
2. Otwiera ustawienia domeny i dodaje wpisy według instrukcji dostawcy. To trochę jak podpis i pieczątka na liście. Dzięki nim [Gmail](https://support.google.com/mail/answer/81126?hl=pl) może sprawdzić, czy wiadomość naprawdę wyszła od Leny. W instrukcji szukaj nazw SPF, DKIM i DMARC.
3. W Supabase włącza własną wysyłkę (SMTP) i przepisuje dane od dostawcy. Wyłącza u niego śledzenie kliknięć w mailach logowania, bo potrafi zmienić adres linku. Tu masz [pola i oba szablony wiadomości](https://docs.sellf.app/pl/email-setup/).
4. Robi [próbny zakup](/blog/test-zakupu-przed-startem/) na adres w Gmailu spoza zespołu. Na telefonie sprawdza, do którego folderu wpadł mail. Otwiera link i sprawdza, czy może pobrać planer.

Pocztę ustawiasz raz, poza [Sellfem](/#features), w Supabase i u dostawcy. Nikt nie zagwarantuje Ci, że każdy mail trafi do odebranych.

## Ile osób kupi w pierwszej godzinie?

Z własną pocztą nawet w darmowym planie Supabase zaczynasz od 30 maili na godzinę. Jeśli na premierę czeka 80 osób i połowa kupi od razu, potrzebujesz już 40 wiadomości. Przed premierą podnieś limit i zostaw miejsce na ponowne wysyłki.

Gdy limit zatrzyma mail po zakupie i Sellf zapisze go do wysyłki, Anna zobaczy, że może zamknąć stronę. Sellf sam spróbuje ponownie. Na jeden adres wysyła do pięciu maili logowania na dobę. Gdy Anna wykorzysta wszystkie, zobaczy godzinę, po której dostanie kolejny.

## Co odpisać Annie?

Jeśli tylko jedna osoba zgłasza problem, najpierw [sprawdź adres przy płatności](/blog/klient-zaplacil-i-nie-ma-dostepu/). Jeśli się zgadza, możesz odpisać tak.

> Aniu, widzę Twoją wpłatę za planer. Sprawdź proszę spam i poszukaj w poczcie „Sklep Leny”. Jeśli nic nie ma, wróć na stronę po zakupie. Po minucie, gdy skończy się odliczanie, kliknij **Wyślij link ponownie**. Otwórz najnowszy mail. Gdyby dalej nic nie przyszło, napisz do mnie. Nie płać drugi raz.

<figure><img src="/assets/blog/maile-logowania-nie-dochodza/pl/krok-1-link.webp" alt="Po zakupie Anna widzi adres i przycisk Wyślij link ponownie" width="994" height="650" loading="lazy" class="phone"></figure>

<figure><img src="/assets/blog/maile-logowania-nie-dochodza/pl/krok-3-produkt.webp" alt="Otwarty planer po kliknięciu linku z maila" width="1056" height="660" loading="lazy" class="phone"></figure>
