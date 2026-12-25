---
title: "BLIK i Przelewy24 we własnym sklepie na Stripe"
keyword: "blik stripe"
description: "BLIK na Stripe we własnym sklepie: jak go włączyć, ile kosztuje przy 49 i 199 zł, czym różni się od karty i Przelewów24 i co widzi klient w kasie."
date: 2026-12-25
topic: products
cover:
  product: "Wzór na szydełko"
  price: "49 zł"
  field: "Kod BLIK"
  button: "Płacę BLIK-iem"
  result: "Zapłacone"
draft: true
---

Tak, klient zapłaci u Ciebie BLIK-iem w sklepie na Stripe. BLIK włączasz raz na swoim koncie Stripe, a w Sellfie sprawdzasz tylko, czy jest widoczny w kasie. Pieniądze idą prosto do Ciebie.

<figure class="film">
<player-stack src="/assets/blog/blik-i-przelewy24-w-sklepie/film-pl.mp4" poster="/assets/blog/blik-i-przelewy24-w-sklepie/film-pl.webp" title="BLIK w kasie sklepu na Sellfie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/blik-i-przelewy24-w-sklepie/film-pl.webp" src="/assets/blog/blik-i-przelewy24-w-sklepie/film-pl.mp4"></video></noscript>
<figcaption>Ustawienie metod płatności i zakup BLIK-iem, na wymyślonych danych.</figcaption>
</figure>

## Jak włączyć BLIK w Stripe i Sellfie?

Przykład: Hania sprzedaje wzory na szydełko za 49 zł. Klientka stoi w kolejce, karty nie ma pod ręką, ale ma telefon. Hania ustawia to tak:

1. W Stripe otwiera **Ustawienia → Metody płatności** i włącza BLIK, a jeśli chce, także Przelewy24.
2. Cenę produktu w Sellfie ma w złotówkach, bo BLIK pokazuje się tylko przy takiej cenie.
3. W Sellfie otwiera **Ustawienia → Płatności → Konfiguracja Metod Płatności** i zostawia tryb **Automatyczny**. Stripe sam pokazuje klientce pasujące sposoby płatności.

Ten ekran widzi tylko główny administrator sklepu. Gdy w kasie jest za dużo możliwości, na przykład Klarna, Hania wybiera tryb **Niestandardowy**. Zaznacza **BLIK** i **Card** (kartę), ustawia kolejność i klika **Zapisz Konfigurację**.

<figure><img src="/assets/blog/blik-i-przelewy24-w-sklepie/pl/krok-1-metody.webp" alt="Tryb Niestandardowy z zaznaczonymi metodami Card i BLIK" width="797" height="800" loading="lazy" class="phone"></figure>

Potem klientka otwiera kasę, wybiera BLIK, wpisuje sześć cyfr z aplikacji banku i zatwierdza płatność w telefonie. Konta w Twoim sklepie nie musi wcześniej zakładać: zobacz [zakup bez zakładania konta](/blog/zakup-bez-zakladania-konta/).

<figure><img src="/assets/blog/blik-i-przelewy24-w-sklepie/pl/krok-2-kasa.webp" alt="Kasa z wybranym BLIK i polem na sześciocyfrowy kod" width="797" height="900" loading="lazy" class="phone"></figure>

## Ile kosztuje BLIK, karta i Przelewy24?

Opłaty pobiera Stripe z każdej udanej płatności, bez abonamentu. Stawki z [cennika lokalnych metod](https://stripe.com/en-pl/pricing/local-payment-methods) i [cennika Stripe](https://stripe.com/en-pl/pricing) z 25.12.2026: BLIK 1,6% i 1 zł, standardowa karta z EOG 1,5% i 1 zł, Przelewy24 1,9% i 1 zł. Stripe podaje, że BLIK ma ponad 65% płatności w polskim e-commerce.

| Cena | BLIK | Karta z EOG | Przelewy24 |
|---|---|---|---|
| 49 zł | 1,78 zł | 1,74 zł | 1,93 zł |
| 199 zł | 4,18 zł | 3,99 zł | 4,78 zł |

Przy 49 zł różnica między BLIK-iem a kartą to 4 grosze. Sellf nie dolicza swojej prowizji.

## Co warto wiedzieć przed włączeniem

- BLIK działa tylko w złotówkach, a Przelewy24 w złotówkach i euro. Cenę w innej walucie klientka zapłaci na przykład kartą.
- Najmniejsza płatność BLIK-iem to 2 zł. Przy tańszym produkcie zostaw też kartę.
- Przelewy24 wymagają na Twojej stronie danych firmy, regulaminu, zasad zwrotów i polityki prywatności. Przygotuj je, zanim włączysz tę metodę.
- Stripe nie przyjmuje w Przelewach24 części branż, na przykład szkoleń zawodowych. Jeśli sprzedajesz kursy, traktuj Przelewy24 jako dodatek, a na start włącz BLIK i kartę.
- Przelewy24 nie działają przy abonamencie.
- Zwrot BLIK-iem trafia do klienta zwykle w dwie godziny, a Przelewami24 do trzech dni roboczych. Zwracasz z panelu, jak przy karcie.

Zasady Stripe opisuje dla [BLIK](https://docs.stripe.com/payments/blik) i [Przelewów24](https://docs.stripe.com/payments/p24).

Chcesz, żeby klientka płaciła online zamiast robić zwykły przelew? Zobacz [jak zastąpić przelew płatnością](/blog/przelew-zaplac-online/). Gdy kupuje firma i potrzebuje faktury, sklep może wypełnić [dane firmy po NIP](/blog/faktura-po-nipie/).

Hania ma teraz dwie pozycje w kasie i klientkę z telefonem, która nie szuka karty po torebce. Zobacz, [co Sellf daje za darmo i w Pro](/#pricing).
