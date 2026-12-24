---
title: "Kod rabatowy na premierę z limitem i terminem"
keyword: "kod rabatowy na premierę"
description: "Kod rabatowy na premierę w Sellfie: ustaw procent, limit użyć i datę końca, wyślij link z rabatem i sprawdzaj, ile osób już go wykorzystało."
date: 2026-12-24
topic: products
cover:
  product: "Kurs o wypiekach"
  price: "-20%"
  field: "link z kodem"
  button: "Kup taniej"
  result: "30 miejsc"
draft: true
---

Kod rabatowy na premierę robisz w trzech ruchach: tworzysz kod, wpisujesz limit użyć i datę końca, a potem wysyłasz link, w którym rabat jest już wpisany. Czytelnik nie musi niczego przepisywać, a Ty widzisz, ile osób skorzystało.

<figure class="film">
<player-stack src="/assets/blog/kody-rabatowe-na-premiere/film-pl.mp4" poster="/assets/blog/kody-rabatowe-na-premiere/film-pl.webp" title="Kod rabatowy na premierę w Sellfie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/kody-rabatowe-na-premiere/film-pl.webp" src="/assets/blog/kody-rabatowe-na-premiere/film-pl.mp4"></video></noscript>
<figcaption>Od utworzenia kodu po licznik użyć, na wymyślonych danych.</figcaption>
</figure>

## Jak ustawić kod rabatowy na premierę?

Ola otwiera sprzedaż kursu za 200 zł i chce dać czytelnikom newslettera 20% taniej, ale tylko pierwszym 30 osobom i tylko do niedzieli. W panelu otwiera **Kupony** i klika **Utwórz kupon**:

1. **Kod kuponu:** START20.
2. Typ **Procent**, wartość 20.
3. **Globalny limit użycia:** 30. **Limit na użytkownika** to domyślnie jedno użycie.
4. **Ważny do:** poniedziałek. Kod przestaje działać na początku tego dnia (w Polsce około 1:00 lub 2:00 w nocy), więc niedziela jest jeszcze cała.
5. **Ograniczenie produktu:** zaznacza swój kurs i klika **Zapisz kupon**.

<figure><img src="/assets/blog/kody-rabatowe-na-premiere/pl/krok-1-kupon.webp" alt="Formularz kuponu z kodem START20, limitem 30 i datą końca" width="800" height="600" loading="lazy" class="phone"></figure>

Do maila wkleja link do kursu z dopiskiem `?coupon=START20`, na przykład `twojsklep.pl/p/kurs-wypiekow?coupon=START20`. Kupujący od razu widzi przekreśloną cenę i kod z rabatem na kasie. Kasa nie ma pustego pola na kod dla przypadkowych osób, więc nikt nie szuka kodów w sieci.

<figure><img src="/assets/blog/kody-rabatowe-na-premiere/pl/krok-2-kasa.webp" alt="Kasa z zastosowanym kodem START20 i ceną 160 zł" width="800" height="600" loading="lazy" class="phone"></figure>

W **Kuponach**, w kolumnie **Użycie**, masz licznik, po pierwszym zakupie 1 / 30.

<figure><img src="/assets/blog/kody-rabatowe-na-premiere/pl/krok-3-licznik.webp" alt="Lista kuponów z licznikiem użyć kodu START20" width="800" height="300" loading="lazy" class="phone"></figure>

## Rachunek dla 30 sprzedaży

To przykład, a nie wynik klientki. Stripe za standardową kartę z Europejskiego Obszaru Gospodarczego bierze 1,5% i 1 zł ([cennik Stripe](https://stripe.com/en-pl/pricing), sprawdzony 24.12.2026).

| | Bez kodu | Z kodem -20% |
|---|---|---|
| Cena kursu | 200 zł | 160 zł |
| 30 sprzedaży | 6000 zł | 4800 zł |
| Opłata Stripe | 120 zł | 102 zł |
| **Zostaje** | **5880 zł** | **4698 zł** |

Przy tej samej liczbie sprzedaży rabat kosztuje Olę 1182 zł. Opłaca się, jeśli dzięki niemu kupi więcej osób. Sellf nie bierze prowizji. Rachunek nie obejmuje VAT ani kosztu serwera, na którym działa Twój sklep.

## Co widzi kupujący, gdy promocja się skończy

- **Po terminie albo po 30 użyciach** kasa pokazuje zwykłą cenę, a przy polu kodu komunikat „Nieprawidłowy kod kuponu”. Napisz o tym w mailu, żeby nikt się nie zdziwił.
- **Lista adresów:** w **Ograniczeniu e-mail** możesz wpisać adresy, na przykład nauczycieli z jednej szkoły. Kupujący wpisuje swój e-mail i klika **Zastosuj**.
- **Abonament:** kody nie działają z subskrypcjami.
- **Dodatek w koszyku:** kod ograniczony do kursu obniża tylko kurs. Kod dla wszystkich produktów obniża też dodatek, chyba że zaznaczysz **Wyklucz Order Bumps**.

## Kiedy lepsza jest cena promocyjna bez kodu

Gdy rabat ma dostać każdy, kto wejdzie na stronę, wpisz w produkcie **Cenę promocyjną** z datą w **Koniec promocji**, a jeśli chcesz, z **Limitem ilości**. Sellf pokazuje wtedy cenę promocyjną i najniższą cenę z ostatnich 30 dni. Kod wybierz, gdy rabat jest dla Twoich czytelników albo konkretnych osób.

Czytelników zbierzesz wcześniej dzięki [mailom przed premierą](/blog/maile-przed-premiera/). Gdy kod ma należeć do osoby, która poleca Twój kurs, zobacz [program partnerski](/blog/program-partnerski/). Zobacz też, [co Sellf daje za darmo i w Pro](/#pricing).
