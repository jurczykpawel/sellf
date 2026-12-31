---
title: "Automatyzacja sklepu internetowego: gotowe n8n"
keyword: "automatyzacja sklepu internetowego n8n"
description: "Automatyzacja sklepu internetowego w n8n: sprzedaż w arkuszu, raport na telefonie, faktury i mailing. Sprawdź 13 szablonów i wybierz pierwszy."
date: 2026-12-31
topic: integrations
draft: true
cover:
  product: "Kurs fotografii telefonem"
  price: "149 zł"
  button: "Kup kurs"
  result: "Wiersz w arkuszu robi się sam"
---

Po sprzedaży samo może się zrobić sporo: wiersz w arkuszu, faktura, wpis na listę mailową, raport na telefonie i kupon na powrót. Na automatyzację sklepu internetowego w n8n Sellf ma 13 gotowych szablonów. Zacznij od czynności, która zabiera Ci najwięcej czasu.

<figure class="film">
<player-stack src="/assets/blog/gotowe-automatyzacje-do-sklepu/film-pl.mp4" poster="/assets/blog/gotowe-automatyzacje-do-sklepu/film-pl.webp" title="Sprzedaż sama w arkuszu"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/gotowe-automatyzacje-do-sklepu/film-pl.webp" src="/assets/blog/gotowe-automatyzacje-do-sklepu/film-pl.mp4"></video></noscript>
<figcaption>Przykład na wymyślonych danych. Arkusz to rysunek z treścią, którą składa szablon.</figcaption>
</figure>

## Od czego zacząć automatyzację sklepu internetowego w n8n?

n8n to program, który łączy ze sobą inne programy. Szablon to gotowy przepis: wczytujesz go i uzupełniasz swoje dane. Dwanaście szablonów robi konkretną rzecz, a trzynasty to [baza do własnych połączeń](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-webhooks-handler-PL.json) dla osoby technicznej.

| Co robisz dziś | Co zrobi szablon | Czego potrzebujesz |
|---|---|---|
| Przepisujesz sprzedaż do arkusza | [Każda sprzedaż w arkuszu Google](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-purchase-google-sheets-PL.json) | konta Google |
| Zaglądasz do sklepu po wyniki | [Raport dnia na Telegramie](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-daily-sales-report-PL.json) | Telegrama i bota |
| Sprawdzasz, czy ktoś prosi o zwrot | [Alert o zwrocie na Telegramie](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-refund-alert-PL.json) | Telegrama i bota |
| Sprawdzasz, czy wiadomości ze sklepu dochodzą | [Alert o nieudanej wysyłce](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-failed-webhooks-monitor-PL.json) | Telegrama i bota |
| Wystawiasz faktury firmom | [Faktura w Fakturowni](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-purchase-fakturownia-PL.json) | konta w Fakturowni |
| Wystawiasz faktury firmom | [Faktura w iFirmie](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-purchase-ifirma-PL.json) | konta w iFirmie |
| Wystawiasz faktury firmom | [Faktura w wFirmie](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-purchase-wfirma-PL.json) | konta w wFirmie |
| Wysyłasz faktury do KSeF | [Faktura w KSeF](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-ksef-PL.json) | osobnej bramki KSeF |
| Piszesz podziękowanie i wystawiasz fakturę | [Faktura i mail z podziękowaniem](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-purchase-invoice-delivery-PL.json) | Fakturowni i skrzynki do wysyłki |
| Przepisujesz adresy z listy oczekujących | [Zapisy na liście mailowej](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-waitlist-collection-PL.json) | programu Listmonk |
| Przypominasz się po darmowym materiale | [Adres na liście i mail po 3 dniach](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-lead-nurture-PL.json) | Listmonka i skrzynki |
| Piszesz do osób, którym skończył się dostęp | [Wiadomość i kupon na powrót](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-access-expired-winback-PL.json) | skrzynki do wysyłki |

## Przykład: sprzedaż sama w arkuszu

Olek sprzedaje kurs fotografii telefonem za 149 zł i po każdej sprzedaży przepisuje ją do arkusza. To przykład. Tak ustawia [szablon arkusza](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-purchase-google-sheets-PL.json):

1. W Arkuszach Google tworzy zakładkę `Sales`, a w pierwszym wierszu wpisuje nazwy kolumn: `date`, `time`, `email`, `name`, `product`, `product_id`, `amount`, `currency`, `bump`, `coupon`, `guest`, `stripe_session`, `payment_intent`.
2. W n8n wczytuje szablon przez **Import from File**. W klocku **Configuration (EDIT ME)** wkleja adres arkusza, a w **Append Sale Row** podłącza konto Google.
3. W panelu Sellfa otwiera **Webhooki**, klika **Dodaj Endpoint**, wkleja adres **Production URL** z klocka **Sellf Webhook** i zaznacza **Zakup zakończony**.

<figure><img src="/assets/blog/gotowe-automatyzacje-do-sklepu/pl/endpoint.webp" alt="Nowy webhook z adresem n8n i zaznaczonym zdarzeniem Zakup zakończony" width="931" height="2182" loading="lazy" class="phone"></figure>

4. Po utworzeniu kopiuje **Sekret Podpisu**, bo w całości widać go tylko raz, i wkleja go w **Configuration (EDIT ME)**. Dzięki niemu n8n przyjmuje wiadomości tylko ze sklepu.
5. Włącza szablon i w Sellfie klika **Wyślij Test**, w polu **Typ zdarzenia** wybiera **Zakup zakończony** i wysyła. W arkuszu pojawia się próbny wiersz, który można skasować.

Od tej chwili każdy zakup dopisuje wiersz. Godzina jest w nim podana według czasu UTC.

<figure><img src="/assets/blog/gotowe-automatyzacje-do-sklepu/pl/arkusz.webp" alt="Arkusz z jednym wierszem sprzedaży kursu za 149 zł" width="936" height="542" loading="lazy" class="phone"></figure>

Drugi zakup trafia pod pierwszy.

<figure><img src="/assets/blog/gotowe-automatyzacje-do-sklepu/pl/arkusz-2.webp" alt="Arkusz z dwoma wierszami sprzedaży kursu" width="936" height="946" loading="lazy" class="phone"></figure>

## Co trzeba mieć, żeby to działało?

- n8n: w abonamencie albo na własnym serwerze. Na własnym serwerze trzeba włączyć [jedno ustawienie](https://github.com/jurczykpawel/sellf/tree/main/n8n#shared-setup), a w abonamencie, [według dokumentacji n8n](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.code/), jest już włączone. Wyjątkiem jest KSeF: wymaga [ustawień własnego serwera](https://github.com/jurczykpawel/sellf/tree/main/n8n#ksef-setup-and-operating-limits).
- Darmową rejestrację sklepu. Bez niej nie utworzysz webhooka ani klucza API, których używają szablony ([cennik](/#pricing)).
- Osobę, która raz to ustawi. Na własnym serwerze włącza też to ustawienie.

## Na co uważać?

- Plik z ustawionym szablonem zawiera hasło do połączenia ze sklepem. Usuń je, zanim komuś go wyślesz.
- Szablon nie aktualizuje się sam. Nową wersję wczytujesz od nowa.
- Gdy któryś krok się nie uda, otwierasz nieudany bieg w n8n i klikasz **Retry**. [Opis ponawiania](https://github.com/jurczykpawel/sellf/tree/main/n8n#repeated-deliveries-and-retry) jest na GitHubie.

## Co przeczytać dalej?

Ten wpis pomaga wybrać. Jedno połączenie z listą pokazuje [klient na liście mailingowej po zakupie](/blog/po-zakupie-klient-na-liscie-mailowej/), a sam raport [powiadomienie o sprzedaży na telefon](/blog/powiadomienia-o-sprzedazy-na-telefon/). Po co jest hasło do połączenia, wyjaśnia [sprawdzanie webhooka o zakupie](/blog/czy-webhook-o-zakupie-jest-prawdziwy/). Wolisz poprosić o raport słowami? Zobacz [agenta AI w sklepie](/blog/agent-ai-w-sklepie/). Wszystkie połączenia opisuje strona [webhooków w Sellfie](/#feature-webhooks).
