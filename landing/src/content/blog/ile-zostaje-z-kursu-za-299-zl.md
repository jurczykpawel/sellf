---
title: "Ile zostaje z kursu za 299 zł po podatkach"
keyword: "ile zostaje z kursu po podatkach"
description: "Ile zostaje z kursu po podatkach: z 299 zł ok. 238 zł u płatnika VAT i 294 zł przy zwolnieniu. Rachunek dla 20 sprzedaży i cena liczona od tyłu."
date: 2026-12-29
topic: payments
draft: true
cover:
  product: "Kurs za 299 zł"
  price: "299 zł"
  button: "Policz"
  result: "Zostaje 237,60 zł"
---

Ile zostaje z kursu po podatkach i opłatach, gdy kosztuje 299 zł? Płatnikowi VAT ok. 238 zł, a zwolnionemu z VAT ok. 294 zł, w obu przypadkach przed podatkiem dochodowym. Resztę biorą urząd i Stripe.

<figure class="film">
<player-stack src="/assets/blog/ile-zostaje-z-kursu-za-299-zl/film-pl.mp4" poster="/assets/blog/ile-zostaje-z-kursu-za-299-zl/film-pl.webp" title="Kurs za 299 zł od ceny do zamówienia"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/ile-zostaje-z-kursu-za-299-zl/film-pl.webp" src="/assets/blog/ile-zostaje-z-kursu-za-299-zl/film-pl.mp4"></video></noscript>
<figcaption>Cena z VAT, zakup na telefonie i zamówienie u sprzedawczyni, na wymyślonych danych.</figcaption>
</figure>

## Ile zostaje z kursu po podatkach i opłatach?

Przykład. Ewa ustala cenę pierwszego kursu: 299 zł. Klientka płaci standardową kartą z Europejskiego Obszaru Gospodarczego, a Stripe bierze wtedy 1,5% i 1 zł ([cennik Stripe](https://stripe.com/en-pl/pricing), sprawdzony 29.12.2026).

| Jedna sprzedaż | Płatnik VAT 23% | Zwolniony z VAT |
|---|---|---|
| Płaci klientka | 299,00 zł | 299,00 zł |
| VAT | 55,91 zł | 0 zł |
| Opłata Stripe | 5,49 zł | 5,49 zł |
| Zostaje przed podatkiem dochodowym | 237,60 zł | 293,51 zł |

A przy 20 sprzedażach w miesiącu:

| Miesiąc, 20 sprzedaży | Płatnik VAT 23% | Zwolniony z VAT |
|---|---|---|
| Wpłaty klientek | 5980,00 zł | 5980,00 zł |
| VAT | 1118,20 zł | 0 zł |
| Opłaty Stripe | 109,80 zł | 109,80 zł |
| Serwer pod sklep | 24,93 zł | 24,93 zł |
| Zostaje przed podatkiem dochodowym | 4727,07 zł | 5845,27 zł |

Serwer to ok. [6 $ miesięcznie](https://www.digitalocean.com/pricing/droplets), przeliczone po kursie 4,1542 zł (NBP, 23.12.2026). Sellf nie bierze prowizji od sprzedaży. Przy BLIK-u opłata Stripe to 1,6% i 1 zł, czyli 5,78 zł. Podatek dochodowy zależy od Twojej formy opodatkowania i liczy go księgowa. Zapytaj ją też, czy od opłat Stripe masz coś do rozliczenia w VAT.

## Ustal cenę od kwoty, która ma zostać u Ciebie

Zacznij od końca. Chcesz, żeby po każdej sprzedaży zostało Ci 250 zł przed podatkiem dochodowym? Jako płatnik VAT wpisz w cenę 315 zł. Zostanie Ci 250,37 zł. Przy zwolnieniu z VAT wystarczy 255 zł, a zostanie 250,17 zł.

Rachunek dla płatnika VAT: (250 zł + 1 zł) podzielone przez (1/1,23 minus 0,015) daje 314,53 zł. Zaokrąglasz w górę.

## Gdzie ustawiasz VAT w Sellfie?

1. Otwórz **Produkty** i dodaj produkt albo edytuj istniejący.
2. Wpisz cenę. Obok pojawią się ustawienia podatku.
3. Jako płatnik VAT zaznacz **Cena zawiera VAT** i wpisz 23 w polu z procentem.
4. Przy zwolnieniu zaznacz **Zwolniony z VAT (zw.)**.

<figure><img src="/assets/blog/ile-zostaje-z-kursu-za-299-zl/pl/krok-1-cena.webp" alt="Cena 299 zł z zaznaczonym „Cena zawiera VAT” i stawką 23%" width="893" height="398" loading="lazy" class="phone"></figure>

## Co widzi klientka i co widzisz Ty?

Klientka widzi w kasie 299 zł, a pod spodem: „**Cena netto**: 243,09 zł + VAT 23%”. Przy zwolnieniu z VAT zobaczy informację, że sprzedaż jest zwolniona.

<figure><img src="/assets/blog/ile-zostaje-z-kursu-za-299-zl/pl/krok-2-kasa.webp" alt="Kwota 299 zł w kasie z ceną netto i VAT 23%" width="734" height="240" loading="lazy" class="phone"></figure>

Po sprzedaży otwórz **Płatności** i kliknij **Szczegóły**. Zobaczysz kwotę, którą zapłaciła. Opłaty Stripe tam nie ma, znajdziesz ją w Stripe. Kwoty netto i podatku są w pliku z przycisku **Eksportuj CSV**, który działa z darmową licencją Registered. Jak go czytać, pokazuje [zestawienie dla księgowej](/blog/zestawienie-dla-ksiegowej/).

<figure><img src="/assets/blog/ile-zostaje-z-kursu-za-299-zl/pl/krok-3-zamowienie.webp" alt="Szczegóły zamówienia Magdy z kwotą 299 zł" width="1032" height="1337" loading="lazy" class="phone"></figure>

Jeśli korzystasz ze zwolnienia, zobacz też [jak wygląda faktura ze zwolnieniem z VAT](/blog/faktura-ze-zwolnieniem-z-vat/). Chcesz porównać narzędzia do sprzedaży? To osobne pytanie: [ile kosztuje sprzedaż produktów cyfrowych](/blog/ile-kosztuje-sprzedaz-produktow-cyfrowych/). Sprawdź też, [co Sellf daje za darmo](/#pricing).
