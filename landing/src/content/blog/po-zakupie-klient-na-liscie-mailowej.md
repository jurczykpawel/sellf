---
title: "Klient na liście mailingowej zaraz po zakupie"
keyword: "klient na liście mailingowej"
description: "Po zakupie klient na liście mailingowej pojawia się sam: webhook Sellfa wysyła adres do n8n albo Make, a te dopisują go do Listmonka. Zobacz, jak."
date: 2026-12-23
topic: integrations
cover:
  product: "E-book o budżecie domowym"
  price: "39 zł"
  button: "Kup e-book"
  result: "Kupujący sam trafia na listę"
draft: true
---

Żeby po zakupie klient na liście mailingowej pojawił się bez przepisywania, ustaw w Sellfie webhook na zdarzenie **Zakup zakończony** i przekaż go do n8n albo Make. Stamtąd adres trafia do Listmonka lub innego programu do newslettera. Sam Sellf nie wysyła kampanii mailowych.

<figure class="film">
<player-stack src="/assets/blog/po-zakupie-klient-na-liscie-mailowej/film-pl.mp4" poster="/assets/blog/po-zakupie-klient-na-liscie-mailowej/film-pl.webp" title="Kupujący na liście mailingowej w Sellfie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/po-zakupie-klient-na-liscie-mailowej/film-pl.webp" src="/assets/blog/po-zakupie-klient-na-liscie-mailowej/film-pl.mp4"></video></noscript>
<figcaption>Od dodania webhooka do udanej dostawy zakupu, z przykładowym adresem n8n i przykładowymi danymi.</figcaption>
</figure>

Ola sprzedaje e-book o domowym budżecie za 39 zł. Przy 100 sprzedażach miesięcznie przepisywała ręcznie 100 adresów. Po jednym ustawieniu każdy kupujący ląduje na liście „klienci” od razu po płatności. To przykład, liczba sprzedaży zależy od Ciebie.

Zacznij od licencji. Tworzenie webhooków wymaga darmowej licencji Registered. Po rejestracji wklej klucz w **Ustawienia**, w zakładce **Licencja**, w polu **Klucz licencji**.

## Jak sprawić, by klient na liście mailingowej był od razu

1. W n8n dodaj węzeł Webhook, który przyjmuje POST, opublikuj workflow i skopiuj adres produkcyjny. W Make tę rolę pełni Custom webhook.
2. W panelu Sellfa otwórz **Webhooki** i kliknij **Dodaj Endpoint**.
3. Wklej adres w polu **URL Endpointu**, a w **Zdarzenia** zaznacz **Zakup zakończony**.

   <figure><img src="/assets/blog/po-zakupie-klient-na-liscie-mailowej/pl/krok-1-endpoint.webp" alt="Nowy webhook: adres z n8n i zaznaczone zdarzenie Zakup zakończony" width="931" height="2182" loading="lazy" class="phone"></figure>

4. Kliknij **Utwórz**. Od razu skopiuj sekret podpisu, bo Sellf pokazuje go w całości tylko raz.
5. Kliknij **Wyślij Test**, wybierz zdarzenie **Zakup zakończony** i sprawdź w n8n, w zakładce **Executions**, że dane przyszły.

   <figure><img src="/assets/blog/po-zakupie-klient-na-liscie-mailowej/pl/krok-2-test.webp" alt="Okno testu webhooka ze zdarzeniem Zakup zakończony" width="941" height="1618" loading="lazy" class="phone"></figure>

   <figure><img src="/assets/blog/po-zakupie-klient-na-liscie-mailowej/pl/krok-3-dostawa.webp" alt="Logi webhooka z udaną dostawą zdarzenia Zakup zakończony" width="895" height="624" loading="lazy" class="phone"></figure>

W n8n adres kupującego jest w polu `body.data.customer.email`, a nazwa produktu w polu `body.data.product.name`. Następny krok to węzeł HTTP Request, który wysyła do Listmonka `POST /api/subscribers` z polami `email`, `name`, `status: "enabled"` i `lists` z numerem Twojej listy. Logujesz go tokenem użytkownika API z Listmonka. Gdy kupujący nie podał imienia, wstaw w `name` jego adres.

Jeśli wolisz Make, po module Custom webhook dodaj moduł HTTP z tym samym zapytaniem do Listmonka. Test wysyła przykładowe dane, więc po sprawdzeniu usuń testowy adres z listy.

## Co widzi kupujący

Płaci i dostaje e-book tak jak wcześniej. Jeśli lista w Listmonku ma podwójne potwierdzenie zapisu, dostanie też wiadomość z prośbą o potwierdzenie. Nie ustawiaj wtedy `preconfirm_subscriptions`, bo to pole pomija potwierdzenie.

## Na co uważać

Zakup to nie zgoda na newsletter. Wiadomości związane z zamówieniem i kampanie reklamowe to dwie różne rzeczy, więc kampanie wysyłaj do osób, które się na nie zgodziły.

Sellf może dostarczyć to samo zdarzenie więcej niż raz. Listmonk odrzuci drugie dodanie tego samego adresu błędem 409. Potraktuj to w workflow jako załatwione. Ten sam błąd pojawi się, gdy stały klient kupi drugi produkt, więc jeśli prowadzisz osobne listy dla produktów, obsłuż go dopisaniem do listy.

Adres webhooka w n8n jest publiczny. Sprawdzaj nagłówek `X-Sellf-Signature` zapisanym sekretem, żeby nikt nie dopisał Ci fałszywych kupujących. Sposób liczenia podpisu opisuje dokumentacja webhooków.

Na serwerze ustaw cron, który co minutę ponawia nieudane dostawy. Bez niego Sellf wyśle zdarzenie tylko raz. Wynik każdej próby zobaczysz w logach webhooka.

Zdarzenie **Zakup zakończony** dotyczy zakupów jednorazowych. Dla subskrypcji dodaj jej zdarzenia, a dla darmowych materiałów zdarzenie `lead.captured`.

Zobacz [webhooki w funkcjach Sellfa](/#feature-webhooks) i [licencje Sellfa](/#pricing).
