---
title: "Sprzedaż subskrypcji: członkostwo co miesiąc"
keyword: "sprzedaż subskrypcji"
description: "Sprzedaż subskrypcji w Sellfie: cena miesięczna, okres próbny i samodzielna rezygnacja członka. Policz, ile zostaje przy 30 osobach po 39 zł."
date: 2026-12-24
topic: products
cover:
  product: "Klub rysunku"
  price: "39 zł / mies."
  button: "Dołączam"
  result: "Dostęp co miesiąc"
draft: true
---

Sprzedaż subskrypcji w Sellfie to produkt z ceną miesięczną: członek płaci kartą, a opłata pobiera się sama co miesiąc. Rezygnuje sam w **Moich zakupach** i ma dostęp do końca opłaconego okresu.

<figure class="film">
<player-stack src="/assets/blog/sprzedaz-abonamentu/film-pl.mp4" poster="/assets/blog/sprzedaz-abonamentu/film-pl.webp" title="Członkostwo płatne co miesiąc"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/sprzedaz-abonamentu/film-pl.webp" src="/assets/blog/sprzedaz-abonamentu/film-pl.mp4"></video></noscript>
<figcaption>Od ustawienia ceny miesięcznej po widok członka z przyciskiem anulowania, na wymyślonych danych.</figcaption>
</figure>

## Jak wygląda sprzedaż subskrypcji za 39 zł miesięcznie?

Przykład: Ania prowadzi klub rysunku. Członkowie dostają co tydzień nowe ćwiczenie i rozmawiają w grupie na Discordzie.

1. Dodaje produkt i w **Co sprzedajesz?** wybiera **Abonament**.
2. Wpisuje **Cenę cykliczną** 39 zł i **Okres rozliczeniowy**: miesiąc.
3. Jeśli chce, ustawia **Okres próbny (dni)**, na przykład 7. Członek podaje kartę od razu, a pierwsza opłata przychodzi po tygodniu.
4. Dodaje to, co członek dostaje: zaproszenie do grupy i ćwiczenia.

   <figure><img src="/assets/blog/sprzedaz-abonamentu/pl/krok-1-cena.webp" alt="Ustawienia abonamentu: cena cykliczna, miesiąc i okres próbny" width="800" height="600" loading="lazy" class="phone"></figure>

## Co widzi członek

Po płatności dostaje na e-mail link logowania. W **Moich zakupach**, w sekcji **Subskrypcje**, widzi cenę, datę odnowienia i przycisk **Anuluj subskrypcję**. Po potwierdzeniu dostęp trwa do końca opłaconego okresu, a do tego dnia może ją jeszcze wznowić.

<figure><img src="/assets/blog/sprzedaz-abonamentu/pl/krok-2-czlonek.webp" alt="Moje zakupy członka: aktywna subskrypcja i przycisk Anuluj subskrypcję" width="800" height="600" loading="lazy" class="phone"></figure>

## Ile zostaje przy 30 członkach po 39 zł

30 członków po 39 zł to 1170 zł miesięcznie. Stripe bierze za zwykłą kartę z Europejskiego Obszaru Gospodarczego 1,5% i 1 zł od każdej płatności ([cennik Stripe](https://stripe.com/en-pl/pricing)), a za płatności cykliczne dodatkowo 0,7% obrotu ([cennik Stripe Billing](https://stripe.com/en-pl/billing/pricing)). Ceny sprawdzone 24.12.2026.

- karta: 17,55 zł plus 30 zł, razem 47,55 zł,
- płatności cykliczne: 8,19 zł,
- zostaje: 1114,26 zł.

Sellf nie bierze prowizji. Osobno płacisz za serwer, a VAT i faktury są po Twojej stronie.

## Co zostaje po Twojej stronie

Sellf sprzedaje dostęp, a miejsce spotkań prowadzisz osobno. Po zakończeniu subskrypcji Sellf zamyka dostęp w sklepie, ale nikogo nie usuwa z grupy na Discordzie. Zrób to sam albo podłącz automat.

Gdy karta członka odmówi, Stripe próbuje ponownie, a członek w tym czasie zachowuje dostęp. Kończy się on, gdy Stripe zrezygnuje i zamknie subskrypcję; jak długo próbuje, ustawiasz w Stripe. Sellf nie wysyła o tym maila i nie ma zmiany karty w **Moich zakupach**, więc włącz [maile Stripe o nieudanej płatności](https://docs.stripe.com/billing/revenue-recovery/customer-emails). Przypomnienie o odnowieniu wyślesz z [webhooka Sellfa](https://docs.sellf.app/pl/webhooks/).

Dorzucasz nagrania? Zobacz, [jak sprzedać kurs online z filmami](/blog/sprzedaz-kursu-wideo/). Chcesz pisać do członków? Pomoże [lista mailingowa po zakupie](/blog/po-zakupie-klient-na-liscie-mailowej/).

Zobacz, [jak Sellf obsługuje abonamenty](/#feature-subscriptions).
