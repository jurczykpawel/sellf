---
title: "Faktura KSeF ze sklepu internetowego po zakupie"
keyword: "faktura KSeF ze sklepu internetowego"
description: "Faktura KSeF ze sklepu internetowego: Sellf sam jej nie wysyła. Porównaj Fakturownię i szablon n8n i zobacz, co ustawić przed pierwszym zakupem."
date: 2026-12-30
topic: payments
draft: true
cover:
  product: "Szablony umów"
  price: "246 zł"
  button: "Kupuję"
  result: "Dane faktury gotowe"
---

Faktura KSeF ze sklepu internetowego wymaga dodatkowego narzędzia, bo Sellf sam do KSeF jej nie wysyła. Masz dwie drogi: Fakturownię podłączoną do sklepu albo gotowy szablon n8n, który stawiasz u siebie. Na początek polecam Fakturownię.

<figure class="film">
<player-stack src="/assets/blog/faktura-w-ksef-po-zakupie/film-pl.mp4" poster="/assets/blog/faktura-w-ksef-po-zakupie/film-pl.webp" title="Zakup na firmę i dane faktury"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/faktura-w-ksef-po-zakupie/film-pl.webp" src="/assets/blog/faktura-w-ksef-po-zakupie/film-pl.mp4"></video></noscript>
<figcaption>Zakup na firmę i dane faktury z szablonu, na wymyślonych numerach. Film niczego nie wysyła do KSeF.</figcaption>
</figure>

## Kiedy faktura idzie do KSeF?

Według [strony KSeF o terminach](https://ksef.podatki.gov.pl/od-kiedy-trzeba-wystawiac-faktury-w-ksef/) (sprawdzone 30.12.2026) obowiązek ruszył 1 lutego 2026 r. dla firm, które w 2024 r. sprzedały za ponad 200 mln zł, a 1 kwietnia 2026 r. dla pozostałych. Do 31 grudnia 2026 r. można jeszcze wystawiać faktury poza KSeF, jeśli ich suma w miesiącu nie przekroczy 10 000 zł. Faktury dla osób prywatnych w KSeF są [dobrowolne](https://ksef.podatki.gov.pl/konsumenci-i-osoby-fizyczne/). Wątpliwości rozstrzyga Twoja księgowa.

## Jak działa faktura KSeF ze sklepu internetowego?

Przykład: Artur sprzedaje firmom szablony umów za 246 zł brutto. Firma Beaty kupuje: w kasie zaznacza **Chcę fakturę na firmę**, wpisuje NIP i płaci.

<figure><img src="/assets/blog/faktura-w-ksef-po-zakupie/pl/kasa.webp" alt="Kasa z zaznaczoną fakturą na firmę i numerem NIP" width="900" height="600" loading="lazy" class="phone"></figure>

W sekcji **Płatności** Artur widzi nazwę firmy, NIP i adres.

<figure><img src="/assets/blog/faktura-w-ksef-po-zakupie/pl/panel.webp" alt="Szczegóły zamówienia z danymi firmy kupującej" width="900" height="600" loading="lazy" class="phone"></figure>

Z tych danych szablon n8n sam składa fakturę: 200 zł netto, 46 zł VAT i 246 zł brutto. To rysunek z treścią, którą zbudował szablon.

<figure><img src="/assets/blog/faktura-w-ksef-po-zakupie/pl/dane.webp" alt="Dane faktury: sprzedawca, nabywca, netto 200 zł, VAT 46 zł, brutto 246 zł" width="900" height="600" loading="lazy" class="phone"></figure>

## Fakturownia czy własny szablon?

| | Fakturownia | Własny szablon n8n |
|---|---|---|
| Co musisz mieć | Konto w Fakturowni i token API | n8n, [KSeF Gateway](https://github.com/jurczykpawel/ksef-gateway) i darmową rejestrację sklepu |
| Kto to ustawia | Ty | Osoba techniczna |
| Co obsłuży | Faktury z zamówień w sklepie | Jeden produkt kupiony przez firmę, opłacony przez Stripe, z jedną stawką VAT |
| Co robisz ręcznie | Korekty po zwrocie | Przelewy, zamówienia z dodatkami, korekty |

W pierwszej drodze otwórz **Ustawienia**, **Sklep**, **Faktury**, wybierz Fakturownię, wpisz domenę konta i token, potem kliknij **Sprawdź połączenie**. Autoryzację KSeF i automatyczną wysyłkę włączasz w samej Fakturowni.

W drugiej drodze [szablon z instrukcją](https://github.com/jurczykpawel/sellf/tree/main/n8n#ksef-polish-e-invoicing) dostaje osoba techniczna. Zakup bez poprawnego NIP szablon pomija.

## Co ustawić przed pierwszym zakupem?

Najpierw wpisz w sklepie nazwę firmy, NIP i adres sprzedawcy. Potem wybierz tryb wystawiania. **Automatyczny** wystawia fakturę po płatności, a przy **Ręczny** robisz to przyciskiem w szczegółach zamówienia. Automat obejmuje zamówienia złożone od chwili włączenia, więc wcześniejszych nie dotyka.

Błąd faktury nie zatrzymuje zamówienia i klient dostaje to, za co zapłacił. Przy nieudanej próbie zobaczysz w szczegółach przycisk **Wystaw ponownie**. Automatyczne ponawianie wymaga zadania w tle, które ustawia osoba od sklepu. Po zwrocie korektę wystawiasz w Fakturowni, a w sklepie tylko odnotowujesz, że jest zrobiona. Listę płatności możesz przeszukać po adresie e-mail kupującego, więc szybko znajdziesz zamówienie, o które pyta klient.

## Na co uważać?

- Klient musi zaznaczyć **Chcę fakturę na firmę** i podać NIP.
- Gdy nie masz pewności, czy faktura doszła, zajrzyj najpierw do KSeF. Drugi raz wysyłaj dopiero wtedy, gdy jej tam nie ma.
- Próbę zrób w środowisku testowym KSeF.

Osobne sprawy opisują: [faktura ze zwolnieniem z VAT](/blog/faktura-ze-zwolnieniem-z-vat/), [korekta faktury po zwrocie](/blog/korekta-faktury-po-zwrocie/) i [przelew z fakturą dla firmy](/blog/przelew-i-faktura-dla-firmy/). Zobacz też, [co Sellf daje za darmo](/#pricing).
