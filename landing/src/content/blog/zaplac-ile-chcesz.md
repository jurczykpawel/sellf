---
title: "Zapłać ile chcesz: cena pierwszego produktu"
keyword: "zapłać ile chcesz"
description: "Zapłać ile chcesz: ustaw w Sellfie najniższą kwotę i propozycje, klient wybiera lub wpisuje swoją, a Ty widzisz, ile ludzie płacą za Twój produkt."
date: 2026-12-24
topic: products
cover:
  product: "Zbiór przepisów w PDF"
  price: "od 10 zł"
  button: "Wybierz kwotę"
  result: "Zapłać ile chcesz"
draft: true
---

Zapłać ile chcesz to sposób na pierwszą cenę, gdy jej nie znasz. Ustawiasz najniższą kwotę i dwie, trzy propozycje, klient wybiera jedną albo wpisuje własną. Po kilkunastu zakupach widzisz, ile ludzie płacą.

<figure class="film">
<player-stack src="/assets/blog/zaplac-ile-chcesz/film-pl.mp4" poster="/assets/blog/zaplac-ile-chcesz/film-pl.webp" title="Zapłać ile chcesz w Sellfie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/zaplac-ile-chcesz/film-pl.webp" src="/assets/blog/zaplac-ile-chcesz/film-pl.mp4"></video></noscript>
<figcaption>Od ustawienia kwot po wpłatę w Płatnościach, na wymyślonych danych.</figcaption>
</figure>

## Ile ustawić w modelu zapłać ile chcesz?

Kuba napisał pierwszy zbiór przepisów w PDF i nie wie, czy ma kosztować 19 zł, czy 59 zł. Nie musi zgadywać. W Sellfie ustawia to w trzech krokach:

1. W produkcie, w sekcji z ceną, wpisuje cenę 40 zł i zaznacza **Pozwól klientowi wybrać cenę**.
2. W polu **Cena minimalna** wpisuje 10 zł.
3. Przy **Pokaż przyciski z predefiniowanymi kwotami** wpisuje propozycje: 20, 40 i 60 zł. Zapisuje produkt.

<figure><img src="/assets/blog/zaplac-ile-chcesz/pl/krok-1-ustawienie.webp" alt="Zaznaczone „Pozwól klientowi wybrać cenę”, cena minimalna 10 i propozycje 20, 40, 60" width="802" height="552" loading="lazy" class="phone"></figure>

Kupujący na kasie widzi blok **Wybierz kwotę**: trzy przyciski, pole na własną kwotę i dopisek o minimum. Cena z kroku 1 jest zaznaczona na początek, więc to ona działa jak Twoja podpowiedź.

<figure><img src="/assets/blog/zaplac-ile-chcesz/pl/krok-2-kwota.webp" alt="Blok Wybierz kwotę z trzema propozycjami i polem na własną" width="1003" height="562" loading="lazy" class="phone"></figure>

## Rachunek na przykładzie 20 zakupów

To wymyślone wpłaty, żeby pokazać, jak liczyć. Stripe za standardową kartę z Europejskiego Obszaru Gospodarczego bierze 1,5% i 1 zł ([cennik Stripe](https://stripe.com/en-pl/pricing), sprawdzony 24.12.2026).

| Kwota | Zakupów | Razem | Opłata Stripe | Zostaje |
|---|---|---|---|---|
| 20 zł | 8 | 160 zł | 10,40 zł | 149,60 zł |
| 40 zł | 9 | 360 zł | 14,40 zł | 345,60 zł |
| 60 zł | 3 | 180 zł | 5,70 zł | 174,30 zł |
| **Razem** | **20** | **700 zł** | **30,50 zł** | **669,50 zł** |

Średnio wpłata wynosi 35 zł, a po opłacie zostaje 33,48 zł od sprzedaży. Sellf nie bierze prowizji. Twój sklep działa na Twoim serwerze, a ten koszt liczysz osobno.

Teraz mała wpłata. Przy 2 zł Stripe bierze 1,03 zł, czyli ponad połowę. Przy 10 zł to 1,15 zł, a przy 40 zł 1,60 zł. Stała złotówka waży tym więcej, im mniejsza kwota, dlatego najniższą kwotę ustaw z zapasem.

Po zakupach każdą wpłatę z jej kwotą widzisz w **Płatnościach**.

<figure><img src="/assets/blog/zaplac-ile-chcesz/pl/krok-3-platnosci.webp" alt="Lista płatności z różnymi kwotami od kupujących" width="864" height="685" loading="lazy" class="phone"></figure>

## Zasady, które warto znać

- **Najniższa kwota** to 2 zł albo 0 zł. Mniej niż 2 zł nie ustawiaj, bo Stripe nie przyjmie takiej płatności.
- **Za darmo** też się da: wpisz 0 jako minimum, a klient może odebrać produkt bez płacenia, podając e-mail.
- **Abonament** w panelu ma stałą cenę. Wybór kwoty włączasz przy produkcie z jednorazową płatnością.
- **Kod rabatowy** działa razem z wyborem kwoty. Rabat liczy się od kwoty, którą klient wybrał. Kupujący dostaje go w linku do kasy.

## Kiedy lepsza jest stała cena

Gdy produkt ma ustaloną wartość i nie chcesz, żeby ktoś płacił mniej, wpisz po prostu cenę i zostaw opcję wyłączoną. Stała cena sprawdzi się też, gdy sprzedajesz usługę z określonym zakresem albo dostęp, którego liczysz koszt. Wybór kwoty pomaga na początku: po kilkunastu zakupach możesz przejść na cenę, która pojawiała się najczęściej.

Jak dodać plik do produktu, pokazuje [sprzedaż e-booków na własnej stronie](/blog/sprzedaz-plikow-i-ebookow/). Jeśli nie wiesz jeszcze, czy ktoś to kupi, zacznij od [zbierania maili przed premierą](/blog/maile-przed-premiera/). Zobacz też, [co Sellf daje za darmo i w Pro](/#pricing).
