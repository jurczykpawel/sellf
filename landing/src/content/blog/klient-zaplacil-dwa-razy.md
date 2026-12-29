---
title: "Klient zapłacił dwa razy: zwrot bez utraty kursu"
keyword: "klient zapłacił dwa razy"
description: "Klient zapłacił dwa razy za ten sam kurs? Zwróć całą kwotę jednego zamówienia w Płatnościach, a dostęp do kursu zostaje dzięki drugiemu zakupowi."
date: 2026-12-29
topic: payments
cover:
  product: "Kurs fotografii"
  price: "149 zł"
  button: "Pełny zwrot"
  result: "Kurs zostaje"
draft: true
---

Klient zapłacił dwa razy za ten sam kurs? Zwróć całą kwotę jednego z dwóch zamówień. Dostęp zostaje z drugiego, opłaconego zamówienia, więc osoba, która kupiła, dalej ogląda kurs i nie musi niczego robić.

<figure class="film">
<player-stack src="/assets/blog/klient-zaplacil-dwa-razy/film-pl.mp4" poster="/assets/blog/klient-zaplacil-dwa-razy/film-pl.webp" title="Zwrot jednej z dwóch płatności"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/klient-zaplacil-dwa-razy/film-pl.webp" src="/assets/blog/klient-zaplacil-dwa-razy/film-pl.mp4"></video></noscript>
<figcaption>Marta zwraca jedno z dwóch zamówień, a Anna nadal otwiera kurs. Dane są wymyślone.</figcaption>
</figure>

## Klient zapłacił dwa razy. Co zrobić krok po kroku?

Przykład: Marta sprzedaje kurs fotografii za 149 zł. Anna zapomniała, że już go ma, i kupiła drugi raz bez logowania. Zalogowana osoba z ważnym dostępem nie kupi zwykłego kursu ponownie, ale osoba bez logowania może.

1. Otwórz **Płatności** i wpisz e-mail Anny w wyszukiwarce.
2. Zobaczysz dwa zamówienia na ten sam kurs. Przy nowszym kliknij **Zwrot**.
3. Jako **Powód zwrotu** wybierz **Duplikat płatności**, a pole kwoty zostaw puste.
4. Kliknij **Pełny zwrot**.

<figure><img src="/assets/blog/klient-zaplacil-dwa-razy/pl/krok-1-dwa-zamowienia.webp" alt="Dwa zamówienia Anny na kurs fotografii w Płatnościach" width="1440" height="476" loading="lazy"></figure>

W oknie zwrotu widzisz całą kwotę, która wróci do klientki.

<figure><img src="/assets/blog/klient-zaplacil-dwa-razy/pl/krok-2-zwrot.webp" alt="Okno zwrotu z powodem Duplikat płatności i przyciskiem Pełny zwrot" width="936" height="1123" loading="lazy" class="phone"></figure>

Po zwrocie jedno zamówienie ma status **Zwrócona**, a drugie **Zakończona**.

<figure><img src="/assets/blog/klient-zaplacil-dwa-razy/pl/krok-3-statusy.webp" alt="Jedno zamówienie ze statusem Zwrócona i drugie ze statusem Zakończona" width="1440" height="430" loading="lazy"></figure>

Anna loguje się i nadal otwiera kurs. Oddajesz 149 zł, a pierwszy zakup zostaje opłacony.

<figure><img src="/assets/blog/klient-zaplacil-dwa-razy/pl/krok-4-kurs.webp" alt="Kurs fotografii nadal otwarty dla Anny po zwrocie" width="1056" height="715" loading="lazy" class="phone"></figure>

## Co sprawdzić przed zwrotem

Zajrzyj w oba zamówienia w **Płatnościach**. Porównaj e-mail, produkt, kwotę i datę. Dwa zakupy w odstępie kilku dni, z tym samym adresem i na ten sam kurs, to zwykle pomyłka. Jeśli adresy albo produkty się różnią, najpierw zapytaj klientkę, co chciała kupić.

Gdy klientka pisze, że pieniądze zeszły z konta dwa razy, a w Płatnościach widzisz jedno zamówienie, sprawdź jej płatności w Stripe. Jeśli jest tam jedna, poproś o potwierdzenie z banku.

## Co widzi klientka po zwrocie

Pieniądze docierają na kartę [zwykle w 5 do 10 dni roboczych](https://docs.stripe.com/refunds). W **Moje zakupy** zwrócony zakup ma status **Zwrócono**, a kurs zostaje w **Moje produkty**. Sellf nie wysyła maila o Twojej decyzji, więc wyślij jej krótką wiadomość.

## Co się stało i co robisz?

| Sytuacja | Co robisz |
|---|---|
| Dwa zamówienia tej samej osoby | zwracasz całą kwotę jednego |
| Zamówienie na przelew opłacone online dwa razy | nic, Sellf sam zwraca drugą płatność |
| Nadpłata zwykłym przelewem | odsyłasz nadwyżkę z banku, zobacz [zapłatę online zamiast przelewu](/blog/przelew-zaplac-online/) |
| Świadomy drugi zakup, np. kolejny miesiąc albo prezent | najpierw pytasz klientkę |

Przy dostępie na czas dwa zakupy po 30 dni dają razem 60, a zwrot jednego zostawia 30. Licencje zwróconego zamówienia przestają działać, a drugiego działają dalej.

## Gotowa wiadomość do klientki

> Aniu, kurs masz opłacony dwa razy, więc oddaję 149 zł za drugi zakup. Kurs zostaje u Ciebie, nic nie musisz robić.

## O czym pamiętać

Zaproś stałych klientów do logowania przed zakupem. Zalogowany kupujący z ważnym dostępem nie zapłaci za zwykły kurs drugi raz.

Opłata Stripe za zwróconą płatność nie wraca. Przy 149 zł i karcie z Europejskiego Obszaru Gospodarczego to 1,5% i 1 zł, czyli 3,24 zł ([cennik Stripe](https://stripe.com/en-pl/pricing)). Korektę faktury omów z księgową.

To inna sytuacja niż wtedy, gdy klient rezygnuje: wtedy przyjmujesz [zwrot kursu online](/blog/przyjmowanie-zwrotow/). Gdy ktoś zapłacił i nie widzi kursu, zobacz, co zrobić, gdy [klient zapłacił i nie ma dostępu](/blog/klient-zaplacil-i-nie-ma-dostepu/). Sprawdź [funkcje Sellfa](/#features).
