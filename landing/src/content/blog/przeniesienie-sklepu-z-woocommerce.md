---
title: "Jak przenieść sklep z WooCommerce z klientami"
keyword: "jak przenieść sklep z WooCommerce"
description: "Jak przenieść sklep z WooCommerce bez utraty klientów: dawne zamówienia i dostępy trafiają do Sellfa przez agenta AI, a kupujący logują się e-mailem."
date: 2026-12-29
topic: integrations
cover:
  product: "Akwarela od podstaw"
  price: "149 zł"
  button: "Otwórz kurs"
  result: "Klienci idą z Tobą"
draft: true
---

Jak przenieść sklep z WooCommerce i nikogo po drodze nie zgubić? Dawne zamówienia, klientów i ich dostępy przenosisz do Sellfa, a klient loguje się tym samym e-mailem co w starym sklepie.

<figure class="film">
<player-stack src="/assets/blog/przeniesienie-sklepu-z-woocommerce/film-pl.mp4" poster="/assets/blog/przeniesienie-sklepu-z-woocommerce/film-pl.webp" title="Stare zamówienia w nowym sklepie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/przeniesienie-sklepu-z-woocommerce/film-pl.webp" src="/assets/blog/przeniesienie-sklepu-z-woocommerce/film-pl.mp4"></video></noscript>
<figcaption>Przykład na wymyślonych danych. Zamówienia wgrał skrypt przez to samo API, z którego korzysta agent AI.</figcaption>
</figure>

## Jak przenieść sklep z WooCommerce bez utraty klientów?

Weźmy Dorotę. Sprzedaje w WooCommerce kurs „Akwarela od podstaw” za 149 zł i ma 240 zamówień. To przykład: 240 × 149 zł = 35 760 zł. Tyle powinno się zgadzać po przeprowadzce.

Nie musisz programować. Potrzebujesz dwóch rzeczy:

- **Pliku ze starego sklepu** z zamówieniami: e-mail klienta, numer i data zamówienia, kwota, waluta i kupiony produkt. [Raport zamówień w samym WooCommerce](https://woocommerce.com/document/woocommerce-analytics/orders-report/) nie ma adresów e-mail, więc zainstaluj darmową wtyczkę [Advanced Order Export](https://wordpress.org/plugins/woo-order-export-lite/). Otwórz **WooCommerce > Export Orders**, w **Setup Fields** sprawdź, czy są e-mail i waluta, i pobierz plik CSV.
- **Agenta AI** podłączonego do Sellfa, na przykład Claude Code albo Codex. Jak to zrobić, pokazuje wpis [agent AI w sklepie](/blog/agent-ai-w-sklepie/).

W panelu nie ma przycisku do wgrania pliku: robi to agent. Potrzebuje klucza, który utworzysz po bezpłatnej rejestracji sklepu: otwórz **Klucze API** i kliknij **Utwórz klucz API**. Bez Pro taki klucz ma pełny dostęp, także do zwrotów, więc ustaw datę wygaśnięcia i zostaw w programie pytanie o zgodę.

1. **Załóż produkty.** Poproś agenta, żeby dodał kurs w Sellfie. Lekcje i pliki dodajesz do niego sam, bo import przenosi informację, kto co kupił, a nie materiały.
2. **Daj agentowi plik** i polecenie:

> Przenieś do Sellfa zamówienia z tego pliku z WooCommerce. Najpierw załóż konta klientów, potem zrób próbę zamówień i dostępów bez zapisu i pokaż mi błędy. Właściwy import uruchom dopiero po moim „tak”.

3. **Przejrzyj próbę.** Agent sprawdza wszystkie zamówienia i niczego z nich nie zapisuje. Pokazuje, co poprawić, na przykład produkt, którego w Sellfie nie ma.
4. **Powiedz „tak”.** Agent wysyła zamówienia w porcjach po najwyżej 100, więc u Doroty to trzy porcje.
5. **Porównaj wynik z plikiem.** W raporcie powinno być 240 zamówień na 35 760 zł.

## Co przechodzi do Sellfa, a co zostaje?

Przechodzą zamówienia z dawnymi datami, klienci i ich dostępy. Sprzedaż z marca liczy się w marcu. Otwórz **Płatności**, potem **Zamówienia**: w kolumnie **Typ** zobaczysz „Import”, nazwę starego sklepu i dawny numer.

<figure><img src="/assets/blog/przeniesienie-sklepu-z-woocommerce/pl/zamowienia.webp" alt="Zamówienia z WooCommerce w Sellfie z dawnymi numerami i datami" width="1440" height="372" loading="lazy"></figure>

Klientka Monika wchodzi na stronę logowania, wpisuje swój adres i klika **Wyślij magiczny link**. Potem klika przycisk w mailu i widzi kurs w **Moje produkty**. Starego hasła nie potrzebuje.

<figure><img src="/assets/blog/przeniesienie-sklepu-z-woocommerce/pl/moje-produkty.webp" alt="Kurs akwareli klientki na stronie Moje produkty" width="960" height="984" class="phone" loading="lazy"></figure>

Czego import nie robi:

- Nie przenosi abonamentów.
- Nie wysyła maili do klientów, więc sam napisz im, że mogą się już zalogować.
- Nie wystawia faktur drugi raz.

## A jeśli coś pójdzie nie tak?

Możesz wysłać ten sam plik drugi raz i nic się nie podwoi. Coś poszło źle? Cofasz całą paczkę i zaczynasz od nowa. Zrób to, zanim napiszesz do klientów: gdy ktoś z nowych kont się zaloguje albo dostanie zwrot, Sellf już paczki nie cofnie.

Import historii jest w Sellfie od wersji 2026.12.2 z 19 grudnia 2026. Wszystkie zasady opisuje [dokumentacja importu](https://docs.sellf.app/pl/import-history/). Jeśli jeszcze wybierasz platformę, zobacz [WooCommerce czy Shopify do sprzedaży plików](/blog/woocommerce-czy-shopify-produkty-cyfrowe/) i [ile kosztuje Sellf](/#pricing).
