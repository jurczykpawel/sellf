---
title: "Płatność przeszła, a zamówienia nie ma: co robić?"
keyword: "płatność przeszła a zamówienia nie ma"
description: "Płatność przeszła, a zamówienia nie ma? Sprawdź, co widać w Płatnościach po zmianie ceny lub przerwie w sklepie i kiedy pojawia się lista decyzji."
date: 2026-12-29
topic: payments
draft: true
cover:
  product: "Szablon ofert"
  price: "120 zł"
  button: "Zapłać"
  result: "Zamówienie jest"
---

Płatność przeszła, a zamówienia nie ma? Zajrzyj do **Płatności**. Cenę możesz zmienić w każdej chwili: klientka, która jest już przy płatności, płaci tę, którą zobaczyła, a zamówienie zapisuje się jak zwykle.

Gdy coś się jednak nie zgadza, sklep sam pokazuje taką płatność na górze tej strony i czeka na decyzję.

<figure class="film">
<player-stack src="/assets/blog/platnosc-gdy-sklep-nie-odpowiadal/film-pl.mp4" poster="/assets/blog/platnosc-gdy-sklep-nie-odpowiadal/film-pl.webp" title="Zmiana ceny w trakcie płatności"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/platnosc-gdy-sklep-nie-odpowiadal/film-pl.webp" src="/assets/blog/platnosc-gdy-sklep-nie-odpowiadal/film-pl.mp4"></video></noscript>
<figcaption>Marek zmienia cenę, gdy Ola jest już przy płatności. Dane i ceny są wymyślone.</figcaption>
</figure>

## Płatność przeszła, a zamówienia nie ma: co się dzieje po zmianie ceny?

Przykład: Marek sprzedaje szablon ofert za 120 zł. Ola otwiera kasę i wpisuje kartę. W tym czasie Marek obniża cenę na 99 zł.

<figure><img src="/assets/blog/platnosc-gdy-sklep-nie-odpowiadal/pl/kasa-120.webp" alt="Kasa klientki z ceną szablonu 120 zł" width="924" height="1066" loading="lazy" class="phone"></figure>

Kasa Oli nadal pokazuje 120 zł, a w panelu Marka jest już nowa cena.

<figure><img src="/assets/blog/platnosc-gdy-sklep-nie-odpowiadal/pl/nowa-cena.webp" alt="Pole ceny produktu po zmianie na 99 zł" width="941" height="926" loading="lazy" class="phone"></figure>

Ola płaci 120 zł. Marek widzi w **Płatnościach** zwykłe zamówienie ze statusem **Zakończona**, a klientka ma dostęp.

<figure><img src="/assets/blog/platnosc-gdy-sklep-nie-odpowiadal/pl/zamowienie-120.webp" alt="Zakończone zamówienie klientki na 120 zł w Płatnościach" width="1440" height="197" loading="lazy"></figure>

Chcesz oddać różnicę 21 zł? Przy zamówieniu w **Płatnościach** kliknij **Zwrot**, w **Kwota zwrotu (PLN)** wpisz 21 i potwierdź **Zwróć 21,00 zł**. Po częściowym zwrocie dostęp zostaje.

Żeby znaleźć takie zamówienie, otwórz **Płatności** i wpisz adres e-mail klientki w polu **Szukaj**. Status **Zakończona** znaczy, że pieniądze są, a zamówienie jest zapisane. W szczegółach widzisz produkt i kwotę, więc masz pod ręką to, o co zwykle pyta klientka.

## Gdy sklep przez chwilę nie działał

Stripe ponawia wiadomość o płatności, więc zamówienie dochodzi samo. W trybie na żywo próbuje do trzech dni ([dokumentacja Stripe](https://docs.stripe.com/webhooks), stan z 29.12.2026). Klientka pisze wcześniej? Znajdź jej płatność w Stripe. Jeśli tam jest, możesz od razu dać jej dostęp ręcznie.

## Kiedy pojawia się lista do decyzji?

Rzadko. Na górze **Płatności** zobaczysz wtedy opłacone płatności z powodem. Gdy przy wpisie jest odnośnik do zamówienia, pieniądze są zapisane, a klientka ma dostęp. Bez odnośnika sklep nic nie wydał.

| Co widzisz | Kiedy tak bywa | Co robisz |
|---|---|---|
| **Produkt usunięty** | produkt usunięto na stałe, gdy klientka płaciła (zwykłe usunięcie produktu ze sprzedażą trafia do archiwum, a ona go dostaje) | zwracasz w Stripe; pełny zwrot zdejmuje wpis |
| **Kod rabatowy nienaliczony** | kod „raz na osobę” użyty drugi raz tym samym e-mailem | z odnośnikiem: zostawiasz albo zwracasz; bez: zwracasz albo dajesz dostęp ręcznie |
| **Cena zmieniła się w trakcie płatności** | promocja z limitem sztuk: ostatnia poszła, zanim płatność się potwierdziła, albo promocja skończyła się, gdy klientka płaciła | z odnośnikiem: zostawiasz albo zwracasz; bez: zwracasz albo dajesz dostęp ręcznie |
| **Szczegóły zamówienia niezgodne** | Stripe pobrał inną kwotę niż w zapisanym zamówieniu | wyższa: zostawiasz albo zwracasz; niższa: zwracasz albo dajesz dostęp ręcznie |

Po decyzji kliknij **Oznacz jako rozstrzygnięte**. Gdy wszystko się zgadza, listy nie ma.

Listy nie trzeba pilnować osobno. Jeśli coś na nią trafi, zobaczysz to od razu po otwarciu **Płatności**. Przy każdym wpisie masz kupującego, kwotę, produkt i powód, więc od razu wiesz, z kim porozmawiać.

## Rada na spokojne zmiany

Ceny zmieniaj, kiedy chcesz. Przy większych porządkach w sklepie włącz przerwę techniczną. A gdy klientka zapłaciła i nie może się dostać do produktu, pomoże [ten poradnik](/blog/klient-zaplacil-i-nie-ma-dostepu/). Zobacz też [jak przyjmować zwroty](/blog/przyjmowanie-zwrotow/) i [funkcje Sellfa](/#features).
