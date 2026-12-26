---
title: "Klient na liście mailingowej zaraz po zakupie"
keyword: "klient na liście mailingowej"
description: "Po zakupie klient na liście mailingowej pojawia się sam: Sellf przekazuje jego adres do n8n albo Make, a one dopisują go do listy. Zobacz, jak."
date: 2026-12-23
topic: integrations
cover:
  product: "E-book o budżecie domowym"
  price: "39 zł"
  button: "Kup e-book"
  result: "Kupujący sam trafia na listę"
draft: true
---

Żeby po zakupie klient na liście mailingowej pojawił się bez przepisywania, połącz Sellfa z n8n albo Make. Po każdej sprzedaży Sellf wyśle tam adres kupującego, a one dopiszą go do Twojego programu do newslettera. Sam Sellf nie wysyła kampanii mailowych.

<figure class="film">
<player-stack src="/assets/blog/po-zakupie-klient-na-liscie-mailowej/film-pl.mp4" poster="/assets/blog/po-zakupie-klient-na-liscie-mailowej/film-pl.webp" title="Kupujący na liście mailingowej w Sellfie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/po-zakupie-klient-na-liscie-mailowej/film-pl.webp" src="/assets/blog/po-zakupie-klient-na-liscie-mailowej/film-pl.mp4"></video></noscript>
<figcaption>Od połączenia z n8n do udanej próby, z przykładowym adresem i przykładowymi danymi.</figcaption>
</figure>

Ola sprzedaje e-book o domowym budżecie za 39 zł. Przy 100 sprzedażach miesięcznie przepisywała ręcznie 100 adresów. Po jednym ustawieniu każdy kupujący ląduje na liście „klienci” od razu po płatności. To przykład, liczba sprzedaży zależy od Ciebie.

Zacznij od darmowej licencji Registered, bo bez niej nie dodasz połączenia. Po rejestracji wklej klucz w **Ustawienia**, w zakładce **Licencja**, w polu **Klucz licencji**.

## Jak sprawić, by klient na liście mailingowej był od razu

1. W n8n utwórz nową automatyzację, zacznij ją od klocka Webhook z metodą POST, opublikuj i skopiuj adres produkcyjny. W Make ten klocek nazywa się Custom webhook.
2. W panelu Sellfa otwórz **Webhooki** i kliknij **Dodaj Endpoint**.
3. Wklej adres w polu **URL Endpointu**, a w **Zdarzenia** zaznacz **Zakup zakończony**.

   <figure><img src="/assets/blog/po-zakupie-klient-na-liscie-mailowej/pl/krok-1-endpoint.webp" alt="Nowy webhook: adres z n8n i zaznaczone zdarzenie Zakup zakończony" width="931" height="2182" loading="lazy" class="phone"></figure>

4. Kliknij **Utwórz**. Zobaczysz sekret podpisu. Zapisz go od razu tam, gdzie trzymasz hasła, bo Sellf pokazuje go w całości tylko raz.
5. Kliknij **Wyślij Test**, wybierz zdarzenie **Zakup zakończony** i sprawdź w n8n, w zakładce **Executions**, że przykładowy zakup przyszedł.

   <figure><img src="/assets/blog/po-zakupie-klient-na-liscie-mailowej/pl/krok-3-dostawa.webp" alt="Logi webhooka z udaną dostawą zdarzenia Zakup zakończony" width="895" height="624" loading="lazy" class="phone"></figure>

6. Dodaj w n8n albo Make drugi klocek: swój program do newslettera. Wybierz w nim listę, a jako adres wskaż pole `email` z przykładowego zakupu.

n8n ma gotowe klocki między innymi do MailerLite i Mailchimpa. Listmonka podłączysz klockiem HTTP Request, a potrzebne pola opisuje [dokumentacja Listmonka](https://listmonk.app/docs/apis/subscribers/). Po próbie usuń przykładowy adres z listy.

## Co widzi kupujący

Płaci i dostaje e-book tak jak wcześniej. Jeśli Twoja lista wymaga potwierdzenia zapisu, dostanie też wiadomość z prośbą o kliknięcie.

## Na co uważać

Zakup to nie zgoda na newsletter. Wiadomości związane z zamówieniem i kampanie reklamowe to dwie różne rzeczy, więc kampanie wysyłaj do osób, które się na nie zgodziły.

Gdy stały klient kupi drugi raz, jego adres już jest na liście, a program może odpowiedzieć, że go zna. Zaznacz wtedy w automatyzacji, że ma działać dalej. Jeśli masz osobną listę dla każdego produktu, dopisz go do tej nowej.

Adres z n8n zachowaj dla siebie, bo kto go zna, może dopisać Ci fałszywego kupującego. Zapisany sekret pozwala sprawdzić, że wiadomość przyszła z Twojego sklepu. Jak to włączyć, mówi [dokumentacja webhooków](https://docs.sellf.app/pl/webhooks/).

Przed startem przejdź też krótką instrukcję [automatycznych ponowień](https://docs.sellf.app/pl/webhooks/#automatyczne-ponowienia). Dzięki niej Sellf wyśle adres jeszcze raz, gdy n8n akurat nie odpowiada.

**Zakup zakończony** dotyczy zakupów jednorazowych. Przy darmowych materiałach zaznacz **Lead pozyskany (Darmowy produkt)**, a przy subskrypcjach zdarzenia subskrypcji.

Zobacz [połączenia z innymi narzędziami w funkcjach Sellfa](/#feature-webhooks) i [licencje Sellfa](/#pricing).
