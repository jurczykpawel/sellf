---
title: "Tryb płatności"
description: "Zwykła sprzedaż albo Managed Payments: kto wystawia dokument, ile to kosztuje, jak włączyć tryb i jak go wyłączyć."
---

Każdy produkt w Sellfie ma swój tryb płatności. Do wyboru są dwa: **Zwykła sprzedaż** i **Managed Payments** od Stripe. Nowy sklep sprzedaje zwykle i nic się nie zmienia, dopóki sam nie włączysz drugiego trybu.

## Czym się różnią

Przykład: kurs za 500 zł brutto, kupujący z Polski.

| | Zwykła sprzedaż | Managed Payments |
|---|---|---|
| Kto sprzedaje kupującemu | Twoja firma | Stripe pod marką Link |
| Kto wystawia dokument | Ty (faktura, także automatyczna) | Link |
| Kto rozlicza podatek od sprzedaży | Ty | Stripe, w krajach objętych usługą |
| Jak płaci kupujący z Polski | karta, BLIK, Przelewy24, przelew tradycyjny | karta |

Kurs nadal dostarczasz Ty i to do Ciebie kupujący pisze w sprawie jego treści.

Listę krajów, w których Stripe rozlicza podatek, znajdziesz w [dokumentacji Stripe](https://docs.stripe.com/payments/managed-payments/tax-compliance). Są tam też wyjątki (na przykład firmy z Japonii i Singapuru przy sprzedaży krajowej). W pozostałych krajach obowiązki mogą zostać po Twojej stronie. Jeśli masz wątpliwość, zapytaj księgową.

## Ile to kosztuje

Managed Payments to 3,5% od kwoty brutto, obok zwykłej opłaty za kartę. Według [cennika Stripe dla Polski](https://stripe.com/en-pl/managed-payments/pricing) z 25.12.2026, dla kursu za 500 zł i zwykłej karty z Europejskiego Obszaru Gospodarczego:

| Opłata | Zwykła sprzedaż | Managed Payments |
|---|---:|---:|
| Obsługa karty (1,5% + 1 zł) | 8,50 zł | 8,50 zł |
| Managed Payments (3,5%) | 0 zł | 17,50 zł |
| Razem | 8,50 zł | 26,00 zł |

Twoje konto może mieć inne stawki, a inne karty kosztują więcej. W trybie Managed Payments Stripe zatrzymuje też z wpłaty podatek, który sam rozlicza. W zwykłej sprzedaży płacisz go urzędowi Ty.

## Jak włączyć

1. W panelu Stripe otwórz [ustawienia Managed Payments](https://dashboard.stripe.com/settings/managed-payments) i włącz usługę. Stripe sam ocenia, czy konto i firma się kwalifikują ([warunki](https://docs.stripe.com/payments/managed-payments/eligibility)). Konto testowe i produkcyjne sprawdź osobno.
2. W Sellfie wejdź w **Ustawienia**, na kartę **Płatności**. W sekcji **Tryb płatności** zaznacz **Udostępnij Managed Payments w tym sklepie** i kliknij **Zapisz**. Tę sekcję widzi właściciel sklepu (główny administrator).
3. W tym samym miejscu możesz ustawić tryb, który formularz podpowie przy nowym produkcie. Istniejące produkty zostają w swoim trybie.

## Jak ustawić produkt

Otwórz produkt i pod ceną wybierz **Managed Payments**. Potem wskaż, co kupujący dostaje: kurs do oglądania online, kurs z możliwością pobrania, e-book, szablony, program albo inną kategorię Stripe. Cena musi być brutto. Pod wyborem zobaczysz wyliczenie opłat.

Stripe przyjmuje tylko produkty cyfrowe dostarczane automatycznie. Konsultacje i inna praca, którą wykonujesz osobiście, odpadają.

Dodatki w koszyku muszą mieć ten sam tryb co produkt. Oferta po zakupie (OTO) może mieć inny, bo to osobne zamówienie.

## Czego ten tryb nie obejmuje

- subskrypcji,
- wydarzeń i pakietów z wydarzeniem,
- produktów z opcją „zapłać, ile chcesz”,
- cen netto, do których trzeba doliczyć VAT,
- przelewu tradycyjnego i linku do szybkiej płatności za przelew,
- BLIK i Przelewy24. Kupujący z Polski płaci kartą.

Jeśli produkt nie pasuje, panel pokaże powód i co zmienić.

## Na Twojej stronie (osadzony koszyk)

[Osadzony koszyk](/pl/custom-checkout/) działa także w tym trybie. Nie zbiera jednak pól ani zgód, więc produkt z wymaganym polem, wymaganym telefonem albo regulaminem odsyła kupującego jednym kliknięciem na stronę produktu w sklepie.

## Co widzi kupujący

Na stronie produktu gość wpisuje adres e-mail przed przejściem do Stripe. Gdy zaloguje się na konto z tym potwierdzonym adresem, kasa rozpozna rozpoczętą płatność za ten produkt także na innym urządzeniu.

Gdy kupujący wraca do karty w przeglądarce, kasa ponownie sprawdza płatność. Po 90 sekundach prosi o anulowanie tylko wtedy, gdy bank nadal czeka na zgodę. Gdy bank czeka na zgodę, **Zacznij od nowa** lub **Zmień zamówienie** od razu wysyła do Stripe prośbę o anulowanie próby. Opcja **Zmień zamówienie** działa także wtedy, gdy przeglądarka nie zapisała sesji. Kasa otworzy się ponownie, gdy Stripe potwierdzi zamknięcie. Jeśli kasa nie może sprawdzić poprzedniej płatności, przed kolejną próbą sprawdź jej status. Gdy bank już przetwarza płatność, kasa poczeka na wynik. Po udanej płatności pokaże potwierdzenie, a po odmowie pozwoli spróbować ponownie.

- Przed płatnością informację, że płatność i dokument obsługuje Link.
- Dokument w e-mailu od Link. Dostęp do kursu wysyła Twój sklep.
- Na wyciągu z karty nazwę zaczynającą się od `LINK.COM*`.
- Cenę w walucie, którą dobiera Stripe. Przeliczenie walut z Sellfa ([sprzedaż za granicą](/pl/foreign-sales/)) w tym trybie nie działa.

Dane do dokumentu zbiera Stripe. Jeśli produkt ma w koszyku pole z danymi nabywcy, zamówienie może mieć w panelu dopisek **Nabywca: brak danych**. Nie musisz ich uzupełniać do dokumentu od Link i Sellf nie prosi o nie kupującego.

## Zwroty i spory

- Zwrot zrobisz jak zwykle w Sellfie albo w panelu Stripe. Kupujący może też napisać do [pomocy Link](https://support.link.com/topics/sold-through-link), a Stripe w określonych przypadkach sam zwraca pieniądze do 60 dni od zakupu.
- Częściowy zwrot zostawia dostęp, pełny go odbiera.
- Otwarty spór wstrzymuje dostęp. Jeśli jednej płatności dotyczy kilka sporów, wstrzymany dostęp i klucze mogą wrócić dopiero po wygraniu wszystkich. Przegrany spór blokuje przywrócenie. Stripe może pobrać opłatę za spór.
- W szczegółach płatności sekcja **Spór** pokazuje stan każdego sporu oraz jego kwotę, jeśli została zapisana.

## Faktury z innych programów

Jeśli wystawiasz faktury automatem podpiętym do [webhooków](/pl/webhooks/) albo [API](/pl/api/), wystawiaj własną tylko wtedy, gdy `documentIssuer` (w API `document_issuer`) to `shop`. Przy `link` dokument wystawia Link. Sellf sam nie wystawia faktury z Fakturowni za takie zamówienie.

## Jak wyłączyć

W sekcji **Tryb płatności** odznacz **Udostępnij Managed Payments w tym sklepie** i zapisz.

- Nowej płatności w tym trybie nikt już nie rozpocznie. Na stronie produktu kupujący po kliknięciu przycisku płatności zobaczy, że płatności są tymczasowo wyłączone. Osadzony koszyk napisze, że produktu nie można teraz kupić.
- Płatność rozpoczętą wcześniej kupujący może dokończyć, dopóki sesja płatności nie wygaśnie. Zamówienie zapisze się i dostęp zostanie nadany.
- Zwroty i spory wcześniejszych zamówień rozliczają się jak przed wyłączeniem.
- Produkty zostają w swoim trybie. Panel pokaże ich listę przy przełączniku. Żeby znów je sprzedawać, włącz tryb albo otwórz produkt i wybierz **Zwykła sprzedaż**.
