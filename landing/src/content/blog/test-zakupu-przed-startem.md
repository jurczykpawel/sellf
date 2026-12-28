---
title: "Karta testowa Stripe: próbny zakup przed startem"
keyword: "karta testowa Stripe"
description: "Karta testowa Stripe i próbny zakup przed startem: Testuj lejek, cztery numery kart, mail, dostęp, zwrot i lista rzeczy do sprawdzenia przed sprzedażą."
date: 2026-12-25
topic: payments
cover:
  product: "Tygodniowy planer"
  price: "29 zł"
  button: "Zapłać"
  result: "To próba"
draft: true
---

Karta testowa Stripe 4242 4242 4242 4242 pozwala zrobić próbny zakup, przy którym żadna złotówka nie rusza z miejsca. Podłącz klucz testowy Stripe, zapłać tą kartą i zobacz to, co zobaczy klient: mail i dostęp. To próba generalna przed premierą.

<figure class="film">
<player-stack src="/assets/blog/test-zakupu-przed-startem/film-pl.mp4" poster="/assets/blog/test-zakupu-przed-startem/film-pl.webp" title="Próbny zakup w sklepie Leny"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/test-zakupu-przed-startem/film-pl.webp" src="/assets/blog/test-zakupu-przed-startem/film-pl.mp4"></video></noscript>
<figcaption>Testuj lejek, próbny zakup na telefonie, wiersz w Płatnościach i zwrot, na wymyślonych danych.</figcaption>
</figure>

## Jak użyć karty testowej Stripe przed startem?

Przykład: Lena jutro otwiera sprzedaż tygodniowego planera za 29 zł i boi się, że pierwszy klient zapłaci i nic nie dostanie. Robi dwie próby.

**Szybka próba, kilka sekund.** W **Produktach** otwiera menu produktu i klika **Testuj lejek**. Widzi kasę z paskiem **TEST LEJKA** i przycisk **Zapłać (symulacja)**. Jeśli produkt ma ofertę po zakupie, zobaczy też ją. Nie ma tu płatności ani dostępu, a podgląd działa tylko dla Ciebie jako administratora.

<figure><img src="/assets/blog/test-zakupu-przed-startem/pl/krok-1-lejek.webp" alt="Kasa planera z paskiem TEST LEJKA i przyciskiem Zapłać (symulacja)" width="854" height="631" loading="lazy" class="phone"></figure>

**Pełna próba.** Tu przechodzisz całą drogę klienta:

1. Sklep musi działać w trybie testowym (w Stripe: sandbox). Decyduje o tym klucz testowy wpisany na serwerze przy instalacji, więc samo wklejenie klucza testowego w ustawieniach go nie przełączy. Jak to zrobić, pokazuje [szybki start](https://docs.sellf.app/pl/quick-start/).
2. Otwórz stronę produktu na telefonie albo w przeglądarce, w której nie jesteś zalogowany jako sprzedawca.
3. Podaj swój drugi adres e-mail i zapłać kartą 4242 4242 4242 4242. Data: dowolna przyszła, na przykład 12/34. CVC: dowolne trzy cyfry.
4. Otwórz maila z linkiem do logowania i sprawdź, czy widzisz planer.
5. W panelu otwórz **Płatności**: zakup ma status **Zakończona**.
6. Kliknij **Zwrot**, wybierz powód i **Pełny zwrot**.

<figure><img src="/assets/blog/test-zakupu-przed-startem/pl/krok-2-karta.webp" alt="Kasa na telefonie z wpisaną kartą testową 4242 4242 4242 4242" width="888" height="670" loading="lazy" class="phone"></figure>

## Cztery karty testowe, które warto mieć pod ręką

| Co sprawdzasz | Numer karty | Co powinno się stać |
|---|---|---|
| Zakup się udaje | 4242 4242 4242 4242 | płatność przechodzi, przychodzi mail, jest dostęp |
| Bank odrzuca kartę | 4000 0000 0000 0002 | komunikat o odrzuceniu, dostępu brak |
| Brak środków | 4000 0000 0000 9995 | komunikat o braku środków, dostępu brak |
| Bank prosi o potwierdzenie (3D Secure) | 4000 0000 0000 3220 | okno potwierdzenia, a po zatwierdzeniu zakup |

Karty testowe działają tylko z kluczem testowym ([lista Stripe](https://docs.stripe.com/testing)). Prawdziwej karty do prób nie używaj, bo Stripe tego zabrania.

## Co sprawdzić, zanim otworzysz sprzedaż

- Cena na stronie i w kasie jest taka, jaką chcesz.
- Nazwa sklepu jest widoczna tam, gdzie klient jej szuka, na przykład w opisie produktu.
- Mail z linkiem przychodzi, także jeśli trafił do spamu.
- Planer otwiera się na telefonie.
- Odrzucona karta pokazuje czytelny komunikat.
- Zwrot działa.
- Sklep jest przełączony na klucz produkcyjny.

Próbna płatność ma na liście plakietkę **Testowa** i nie wlicza się do sumy sprzedaży. Zwrot robisz po to, żeby raz przejść go na spokojnie, zanim poprosi o niego klient. Po próbie przełącz sklep na klucz produkcyjny i dodaj dla niego webhook. Jaki klucz dać sklepowi, opisuje wpis o [restricted key Stripe](/blog/klucz-stripe-z-ograniczeniami/).

Jak działają zwroty, pokazuje wpis [zwrot kursu online](/blog/przyjmowanie-zwrotow/). Gdy klient zapłacił, a nie widzi produktu, pomoże wpis [klient zapłacił i nie ma dostępu](/blog/klient-zaplacil-i-nie-ma-dostepu/). Zobacz też [funkcje Sellfa](/#features).
