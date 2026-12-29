---
title: "Zmiana konta Stripe w sklepie po założeniu spółki"
keyword: "zmiana konta Stripe w sklepie"
description: "Zmiana konta Stripe w sklepie po założeniu spółki: nowy klucz, webhook, co zostaje u klientów i co zrobić ze starym kontem. Lista kroków i przykład."
date: 2026-12-29
topic: payments
cover:
  product: "Nowe konto Stripe"
  price: "3 kroki"
  button: "Utwórz webhook"
  result: "Dostęp zostaje"
draft: true
---

Zmiana konta Stripe w sklepie to nowy klucz w tym samym kreatorze, nowy klucz publiczny na serwerze i webhook, przez który Stripe mówi sklepowi „zapłacone”. Produkty, klienci i ich dostęp zostają. Stare konto zostaw otwarte, dopóki masz na nim zwroty albo abonamenty.

<figure class="film">
<player-stack src="/assets/blog/zmiana-konta-stripe/film-pl.mp4" poster="/assets/blog/zmiana-konta-stripe/film-pl.webp" title="Zmiana konta Stripe w sklepie Sellf"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/zmiana-konta-stripe/film-pl.webp" src="/assets/blog/zmiana-konta-stripe/film-pl.mp4"></video></noscript>
<figcaption>Marek podłącza nowe konto i robi próbny zakup. W trybie testowym, na wymyślonych danych.</figcaption>
</figure>

## Zmiana konta Stripe w sklepie: jak ją zrobić?

Przykład: Marek sprzedaje kursy fotografii i przeszedł z jednoosobowej firmy na spółkę. Spółka ma nowe konto Stripe. Kupujący dalej wchodzą do swoich kursów, bo dostęp trzyma sklep, a nie Stripe.

1. W nowym koncie utwórz klucz. Który, opisuje [wpis o kluczu z ograniczeniami](/blog/klucz-stripe-z-ograniczeniami/).
2. W sklepie otwórz **Ustawienia → Płatności** i kliknij **Skonfiguruj inny tryb**. Sklep z kluczem wpisanym tylko na serwerze może w tym miejscu pokazać **Skonfiguruj Stripe**.
3. Przejdź kreator, wklej klucz nowego konta i kliknij **Zapisz i zakończ**.

Kreator kończy się prośbą: **Skonfiguruj webhook na nowym koncie Stripe**. Przy tym samym koncie pokazałby **Webhook zachowany**. Gdy webhook był wpisany tylko na serwerze, kreator o niego nie poprosi, więc punkt 5 zrób i tak.

<figure><img src="/assets/blog/zmiana-konta-stripe/pl/krok-1-nowe-konto.webp" alt="Ostatni ekran kreatora z prośbą o webhook na nowym koncie" width="912" height="557" loading="lazy" class="phone"></figure>

4. Na serwerze sklepu podmień klucz publiczny nowego konta (zaczyna się od `pk_`) w zmiennej `STRIPE_PUBLISHABLE_KEY` i uruchom sklep ponownie. Sklep na Vercelu ma tę zmienną w ustawieniach projektu, a po zmianie robisz nowe wdrożenie. Kreator tego klucza nie zmienia, a bez niego kasa nie przyjmie płatności.
5. Otwórz **Ustawienia**, zakładkę **Płatności**, i kliknij **Utwórz webhook**. Bez niego sklep może nie dowiedzieć się o płatności i nie otworzyć dostępu, więc klucz i webhook zrób jedno po drugim, najlepiej w spokojnej godzinie.

<figure><img src="/assets/blog/zmiana-konta-stripe/pl/krok-2-webhook.webp" alt="Sekcja webhooka w ustawieniach płatności" width="912" height="379" loading="lazy" class="phone"></figure>

6. Zrób próbny zakup. Gdy po zapłacie dostajesz potwierdzenie i kurs się otwiera, wszystko działa.

<figure><img src="/assets/blog/zmiana-konta-stripe/pl/krok-3-zakup.webp" alt="Potwierdzenie próbnego zakupu kursu" width="1051" height="742" loading="lazy" class="phone"></figure>

Zmiana nie rusza tego, co klient już ma: produktów, zamówień ani dostępów w sklepie. Gdy klientka z zeszłego miesiąca otworzy swój kurs, zobaczy to samo co wczoraj. Na nowym koncie powstają za to nowe płatności, więc pieniądze od tej chwili trafiają do spółki.

Przy okazji sprawdź nazwę, którą kupujący zobaczą na wyciągu i na potwierdzeniu płatności. Ustawiasz ją w Stripe, na nowym koncie, więc wpisz tam nazwę spółki albo sklepu. Poproś też księgową, żeby wiedziała, od którego dnia płatności idą na nowe konto. Zrób to przed pierwszą płatnością, a nie po pierwszym pytaniu od kupującego.

## Co zostaje na starym koncie?

| Sprawa | Co zrobić |
|---|---|
| Zwrot za zamówienie sprzed zmiany | Zrób go w starym Stripe, a dostęp odbierz w **Użytkownikach** |
| Abonament założony przed zmianą | Stare konto dalej pobiera opłaty, a sklep o nich nie usłyszy. Najpierw anuluj go w starym Stripe, potem w **Użytkownikach** kliknij **Zakończ opłaty i odbierz dostęp**, a na końcu poproś o nowy zapis. Dopóki sklep widzi dostęp, nie pozwoli kupić drugi raz |
| Klienci i karty | Możesz [skopiować je między kontami](https://docs.stripe.com/get-started/data-migrations/pan-copy-self-serve), ale bez płatności i abonamentów |

Kupujący nie anuluje też starego abonamentu z **Moich zakupów**, więc napisz do takich osób zawczasu.

Chcesz wrócić do starego klucza? Przejdź ten sam kreator jeszcze raz i znowu utwórz webhook.

## Lista kontrolna

1. Spisz abonamenty i zamówienia, które mogą wymagać zwrotu.
2. Utwórz klucz na nowym koncie.
3. Zapisz klucz w sklepie, podmień klucz publiczny na serwerze i od razu kliknij **Utwórz webhook**.
4. Zrób [próbny zakup](/blog/test-zakupu-przed-startem/) każdego rodzaju: jednorazowy i abonament.
5. Sprawdź w Stripe i w sklepie wybrane metody płatności.
6. Zostaw stare konto otwarte na zwroty.

Zobacz też, [co Sellf daje za darmo i w Pro](/#pricing) i [jak przyjąć zwrot](/blog/przyjmowanie-zwrotow/).
