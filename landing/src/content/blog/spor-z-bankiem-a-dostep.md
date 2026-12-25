---
title: "Chargeback Stripe: co z dostępem klienta do kursu"
keyword: "chargeback stripe"
description: "Chargeback Stripe krok po kroku: dostęp klienta wstrzymuje się sam, Ty odpowiadasz w Stripe do terminu, a po wygranej pieniądze i dostęp wracają."
date: 2026-12-25
topic: products
cover:
  product: "Kurs haftu"
  price: "199 zł"
  button: "Spór w Stripe"
  result: "Dostęp wraca po wygranej"
draft: true
---

Chargeback Stripe, czyli spór z bankiem, sam wstrzymuje dostęp klienta. Ty odpowiadasz w Stripe do podanego terminu. Gdy bank przyzna Ci rację, pieniądze i dostęp wracają.

<figure class="film">
<player-stack src="/assets/blog/spor-z-bankiem-a-dostep/film-pl.mp4" poster="/assets/blog/spor-z-bankiem-a-dostep/film-pl.webp" title="Spór z bankiem a dostęp do kursu"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/spor-z-bankiem-a-dostep/film-pl.webp" src="/assets/blog/spor-z-bankiem-a-dostep/film-pl.mp4"></video></noscript>
<figcaption>Zamówienie w sporze, strona klientki i dostęp po wygranej, w trybie testowym Stripe.</figcaption>
</figure>

## Chargeback Stripe: co zrobić krok po kroku?

Przykład: Iwona sprzedaje kurs haftu za 199 zł. Marta, która go kupiła, zgłasza tę płatność w swoim banku. To się zdarza i jest na to prosty porządek.

1. **Przeczytaj wiadomość od Stripe.** Jest w niej powód sporu i termin na odpowiedź, zwykle od 7 do 21 dni. Przy BLIK-u to 12 dni.
2. **Sprawdź zamówienie w Sellfie.** W **Płatnościach**, w zakładce **Zamówienia**, ma stan **Spór**. Marta na stronie kursu widzi **Dostęp wstrzymany do wyjaśnienia płatności**, a w **Moich zakupach** **Płatność sporna**.
3. **Napisz do Marty.** Czasem klient po prostu nie rozpoznał płatności na wyciągu.
4. **Odpowiedz w Stripe.** Wyślij dowody: potwierdzenie zakupu, datę dostępu i opis oferty. Możesz też uznać spór. Odpowiedź wysyłasz raz, więc zbierz wszystko przed kliknięciem.

Na tym Twoja praca się kończy. Decyzję podejmuje bank Marty, a gdy przyjdzie, dostęp ustawia się sam. Pierwszą odpowiedź banku dostaniesz zwykle po 2 do 3 miesięcy od otwarcia sporu.

<figure><img src="/assets/blog/spor-z-bankiem-a-dostep/pl/krok-1-zamowienie.webp" alt="Zakładka Zamówienia z zamówieniem w stanie Spór" width="1440" height="600" loading="lazy"></figure>

<figure><img src="/assets/blog/spor-z-bankiem-a-dostep/pl/krok-2-kupujacy.webp" alt="Strona kursu z komunikatem Dostęp wstrzymany do wyjaśnienia płatności" width="936" height="1200" loading="lazy" class="phone"></figure>

## Co dzieje się z pieniędzmi i dostępem?

| Co się dzieje | Pieniądze | Dostęp |
|---|---|---|
| Spór otwarty | Stripe zabiera kwotę zakupu z Twojego salda | wstrzymany |
| Spór wygrany | kwota wraca do Ciebie | wraca |
| Spór przegrany | kwota zostaje u klienta | kończy się |
| Zapytanie banku zamknięte bez sporu | zostają u Ciebie | wraca |

Przy karcie Stripe pobiera za spór [opłatę z cennika](https://stripe.com/en-pl/pricing), która zwykle nie wraca. Przy [BLIK-u opłaty za spór nie ma](https://docs.stripe.com/payments/blik), ale nie ma też odwołania od decyzji.

Zapytanie banku to pytanie o płatność, zanim powstanie spór. Dostęp jest wtedy też wstrzymany, a dobra odpowiedź często zamyka sprawę.

Jeśli w międzyczasie cała kwota zostanie zwrócona albo ręcznie odbierzesz dostęp, wygrana tego nie cofa. Klucz licencyjny do aplikacji też jest wstrzymany na czas sporu.

## Czym spór różni się od zwrotu?

Zwrot oddajesz Ty, na prośbę klienta. Spór otwiera klient w banku i wtedy rozstrzyga bank. Gdy widzisz, że ktoś chce odzyskać pieniądze, zwrot oddany od ręki bywa prostszy niż czekanie na spór: nie płacisz za spór i nie zbierasz dowodów. Po otwarciu sporu zwrotu za tę płatność już nie zrobisz. Jak włączyć prośby o zwrot, opisuje [zwrot kursu online](/blog/przyjmowanie-zwrotow/).

Najlepsza ochrona to jasny opis zakupu i szybka odpowiedź na mail klienta.

## O czym pamiętać przed pierwszym sporem

Sellf dowiaduje się o sporze od Stripe. Nowa instalacja ma to ustawione, a przy starszej sprawdź [listę zdarzeń](https://docs.sellf.app/pl/webhooks/). Sellf nie wysyła dowodów do banku i nie pilnuje terminu: to robisz w Stripe.

Jeśli klient pisze, że zapłacił i nic nie dostał, zacznij od wpisu o tym, jak pomóc, gdy [klient zapłacił i nie ma dostępu](/blog/klient-zaplacil-i-nie-ma-dostepu/). Jakie płatności możesz włączyć, opisujemy we wpisie o [BLIK-u i Przelewach24](/blog/blik-i-przelewy24-w-sklepie/). Sprawdź [funkcje Sellfa](/#features).
