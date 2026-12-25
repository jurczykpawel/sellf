---
title: "Restricted key Stripe: który klucz dać sklepowi"
keyword: "restricted key Stripe"
description: "Restricted key Stripe czy secret key dla sklepu: co może każdy z nich, jak utworzyć klucz z ograniczeniami i wkleić go w Sellfie oraz jak go wymienić."
date: 2026-12-25
topic: products
cover:
  product: "Klucz dla sklepu"
  price: "13 pozycji"
  button: "Zapisz klucz"
  result: "Bez wypłat"
draft: true
---

Nie musisz dawać sklepowi klucza do całego konta. W Stripe tworzysz restricted key, czyli klucz tylko z tym, czego sklep potrzebuje. Taki klucz przyjmie płatność i zrobi zwrot, ale nie wypłaci pieniędzy z konta.

<figure class="film">
<player-stack src="/assets/blog/klucz-stripe-z-ograniczeniami/film-pl.mp4" poster="/assets/blog/klucz-stripe-z-ograniczeniami/film-pl.webp" title="Klucz Stripe z ograniczeniami w Sellfie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/klucz-stripe-z-ograniczeniami/film-pl.webp" src="/assets/blog/klucz-stripe-z-ograniczeniami/film-pl.mp4"></video></noscript>
<figcaption>Kreator klucza w ustawieniach Sellfa, w trybie testowym i na wymyślonych danych.</figcaption>
</figure>

## Czy sklepowi dać restricted key Stripe, czy secret key?

Daj restricted key: jest jak klucz do kasy, a nie do całego biura. Stripe zaleca takie klucze wszędzie, gdzie się da, i osobny klucz dla każdej usługi, więc sklep dostaje swój.

| Co można zrobić | Klucz z ograniczeniami dla Sellfa | Klucz do całego konta |
|---|---|---|
| Przyjąć płatność | tak | tak |
| Zrobić zwrot | tak | tak |
| Zlecić wypłatę lub przelew pieniędzy | nie | tak |

Klucz z ograniczeniami zaczyna się od `rk_`, a klucz do całego konta od `sk_`. Stripe oba nazywa dziś po prostu secret key ([klucze API](https://docs.stripe.com/keys), [klucze z ograniczeniami](https://docs.stripe.com/keys/restricted-api-keys)).

## Jak utworzyć klucz i wkleić go w Sellfie?

Przykład: Ola sprzedaje e-booki o roślinach na balkonie i podłącza sklep do swojego konta Stripe. Ten ekran widzi tylko główny administrator sklepu.

1. W Sellfie otwiera **Ustawienia → Płatności** i klika **Skonfiguruj Stripe**, a potem **Rozpocznij konfigurację**.
2. Wybiera **Tryb testowy** albo **Tryb produkcyjny** i klika **Kontynuuj**. Na start wystarczy testowy.
3. W Stripe klika **Create secret key** i wybiera własne uprawnienia zamiast pełnego dostępu. Kreator w Sellfie podaje jeszcze dawną nazwę przycisku, Create restricted key.
4. Ustawia pozycje z listy, którą pokazuje kreator. Jest ich 13: 11 oznaczonych **Wymagane** i 2 **Zalecane**. Obsługują płatności, zwroty, abonamenty, VAT i powiadomienia o płatnościach.
5. Klika **Create key** i od razu kopiuje klucz.
6. W Sellfie klika **Utworzyłem klucz**, wkleja go i w polu **Potwierdź dostęp Write** zaznacza te uprawnienia zapisu, które ustawiła.
7. Klika **Waliduj klucz API**, a potem **Zapisz i zakończ**.

<figure><img src="/assets/blog/klucz-stripe-z-ograniczeniami/pl/krok-1-uprawnienia.webp" alt="Kreator klucza w Sellfie: lista uprawnień z oznaczeniami Wymagane i Zalecane" width="859" height="2849" loading="lazy" class="phone"></figure>

<figure><img src="/assets/blog/klucz-stripe-z-ograniczeniami/pl/krok-2-klucz.webp" alt="Krok z kluczem: klucz ukryty kropkami i zaznaczone uprawnienia Write" width="926" height="1291" loading="lazy" class="phone"></figure>

Sellf sam sprawdzi, czy klucz ma dostęp do odczytu, i nazwie to, czego brakuje. Zapisu sam nie sprawdzi, dlatego prosi o zaznaczenie. Klucz jest szyfrowany, zanim trafi do bazy sklepu. Pełną listę uprawnień znajdziesz w [dokumentacji Sellfa](https://docs.sellf.app/pl/configuration/#uprawnienia-ograniczonego-klucza-stripe).

## O czym pamiętać

- Ten klucz nadal może robić zwroty, więc trzymaj go jak hasło.
- Klucz do całego konta też zadziała i ustawisz go szybciej. Ten z ograniczeniami zajmuje kilka minut dłużej, a daje mniej do stracenia.
- Gdyby ktoś poznał ten klucz, nie wypłaci nim pieniędzy, a Ty kasujesz go w Stripe i tworzysz nowy.

## Jak wymienić klucz i po co

Sellf radzi wymieniać klucz co 90 dni, tak jak zmienia się hasło. Tworzysz w Stripe nowy z tymi samymi uprawnieniami, przechodzisz kreator jeszcze raz i dopiero wtedy kasujesz stary. Przy tym samym koncie Stripe połączenie płatności zostaje, więc kupujący dalej dostają dostęp.

Masz już klucz w sklepie? Ustaw teraz [BLIK i Przelewy24](/blog/blik-i-przelewy24-w-sklepie/), sprawdź, [jak przyjąć zwrot kursu](/blog/przyjmowanie-zwrotow/), a jeśli wahasz się między operatorami, zobacz [Stripe czy Paddle](/blog/stripe-czy-paddle/). Zobacz też, [co Sellf daje za darmo i w Pro](/#pricing).
