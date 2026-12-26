---
title: Import historii sprzedaży
description: Przenieś zamówienia, klientów i dostępy z poprzedniego sklepu do Sellf przez API, sprawdź wynik i cofnij błędną partię.
---

Gdy przechodzisz do Sellf z innego sklepu (WooCommerce, Gumroad, arkusz), import historii przenosi dawne zamówienia, klientów i ich dostępy. Kupujący zachowują to, co kupili, i logują się do Sellf swoim e-mailem, a Ty widzisz stare zamówienia, ich numery i przychód obok nowych. Import działa przez [API](/pl/api/#import-historii) (albo przez agenta AI podłączonego przez MCP, zob. [Podłącz agenta AI](/pl/connect-ai-agent/)); w panelu nie ma formularza do wgrywania pliku.

## Zanim zaczniesz

- Utwórz klucz API z zakresami `imports:write` i `products:write` w **Ustawienia → Klucze API**. Klucze utworzone przed 2026.12.2 nie mają zakresów importu, także klucz z pełnym dostępem: utwórz nowy.
- Najpierw załóż produkty (`POST /api/v1/products`). Pozycje wskazują produkt przez UUID albo slug, także produkt zarchiwizowany. Produktów z subskrypcją nie da się zaimportować (`subscription_not_supported`).
- Jeśli wysyłasz z zamówieniem dane z checkoutu (firmę i NIP nabywcy, odbiorcę, telefon, uczestników, odpowiedzi na pola własne), profil checkoutu głównego produktu musi te pola zbierać: import sprawdza je tak samo jak checkout.
- Terminy wydarzeń są opcjonalne. `session` w pozycji wysyłaj tylko dla terminu, który istnieje w produkcie; minione terminy, których nie chcesz zakładać w Sellf, pomiń.

## Kolejne kroki

1. **Otwórz partię:** `POST /api/v1/imports` z `source_system` (krótka nazwa poprzedniego sklepu, np. `woocommerce`) i opcjonalną etykietą `label`. Zapamiętaj zwrócone `id`.
2. **Wyślij klientów naprawdę:** `POST /api/v1/imports/{id}/items` z pozycjami `customer`, najwyżej 100 w jednym żądaniu. Brakujące konto powstaje od razu potwierdzone, bez żadnego maila.
3. **Najpierw próba zamówień i dostępów:** ten sam endpoint z `?dry_run=true` wykonuje wszystkie sprawdzenia i niczego nie zapisuje. Popraw to, co wraca jako `invalid` albo `conflict`.
4. **Wyślij zamówienia i dostępy naprawdę**, znów najwyżej 100 w jednym żądaniu.
5. **Sprawdź raport:** `GET /api/v1/imports/{id}` (liczniki według rodzaju i wyniku, sumy według waluty, zakres dat, `revert_blockers`) oraz `GET /api/v1/imports/{id}/items?outcome=invalid` albo `?outcome=conflict`.
6. **Zakończ partię:** `POST /api/v1/imports/{id}/complete`. Partia nie przyjmuje już pozycji, a Sellf wysyła jeden webhook [`import.completed`](/pl/webhooks/#import-historii-importcompleted).
7. **W razie potrzeby cofnij błędną partię:** `POST /api/v1/imports/{id}/revert` i zaimportuj ją od nowa (zob. [Cofnięcie partii](#cofnięcie-partii)).

Każda pozycja dostaje osobny wynik: `created`, `unchanged` (ta sama treść była już zaimportowana, także w innej partii), `conflict` (nic nie zostaje nadpisane) albo `invalid` z kodem `error_code`. Jedna błędna pozycja nie zatrzymuje pozostałych. Ponowne wysłanie tego samego żądania jest bezpieczne: nic się nie podwaja. Pozycję rozpoznaje `source_system` partii, jej rodzaj `kind` i `ref` (numer w poprzednim sklepie).

## Przykład

Zamówienie WooCommerce #4512 opłacone przez Przelewy24 12 marca 2026: kurs „Excel” za 199,00 zł z dostępem na rok. Kwoty podajesz w najmniejszych jednostkach, więc 199,00 zł to `19900`.

```json
{ "items": [
  { "kind": "customer", "ref": "c-117", "email": "anna@example.com", "name": "Anna Nowak", "locale": "pl" },
  { "kind": "order", "ref": "4512", "email": "anna@example.com",
    "placed_at": "2026-03-12T10:15:00Z", "paid_at": "2026-03-12T10:16:40Z",
    "currency": "PLN", "total": 19900, "status": "paid", "gateway": "przelewy24",
    "lines": [ { "product": "kurs-excel", "quantity": 1, "unit_price": 19900 } ],
    "access": [ { "product": "kurs-excel", "granted_at": "2026-03-12T10:16:40Z", "expires_at": "2027-03-12T10:16:40Z" } ] }
] }
```

Odpowiedź podaje numer zamówienia w Sellf, np. `{ "kind": "order", "ref": "4512", "outcome": "created", "order_number": 1007, … }`. W panelu to zamówienie **#1007** z oznaczeniem **Import · woocommerce · przelewy24 · #4512**, z datą 12 marca 2026, liczone do przychodu z marca. Anna ma dostęp od 12 marca 2026 do 12 marca 2027, a nie rok od dnia importu.

## Co import zapisuje tak jak zakup

- Zamówienie ze statusem (`paid`, `refunded`, `partially_refunded`), kwotami, kwotą zwrotu, pozycjami (pierwsza to produkt główny, kolejne to dodatki) i datami ze źródła. Raporty i pulpit liczą jego przychód w miesiącu złożenia.
- Dostępy z datami ze źródła; bez `expires_at` dostęp jest bezterminowy. Dostęp, który już się skończył, nie jest zgłaszany drugi raz jako wygasły.
- Dane z checkoutu (nabywca, odbiorca, telefon, uczestnicy) i odpowiedzi na pola własne, widoczne w szczegółach zamówienia jak przy każdym zamówieniu.
- Fakturę wystawioną przez poprzedni sklep w Fakturowni (numer i link) oraz numer płatności u operatora (`provider_payment_ref`).
- Źródło zakupu (`attribution`), jeśli je wyślesz.
- Konto dla każdego e-maila, który go nie ma.
- Język kupującego z pola `locale` klienta: trafia na konto, które nie ma jeszcze języka (język ustawiony na koncie zostaje), i zapisuje się przy importowanych zamówieniach tego kupującego, więc późniejsze e-maile i webhooki (np. `refund.issued`) go używają. Zamówienie bez znanego języka używa domyślnego języka sklepu.

## Czego import nie robi

- Nie wysyła kupującym maili ani webhooków za zaimportowane zamówienia i dostępy (nie ma `purchase.completed`, `access.granted` ani zdarzeń zamówienia). Zakończenie partii wysyła jeden `import.completed`.
- Nie wystawia faktur. Zaimportowana faktura jest pokazana bez zmian; Sellf nie wystawi ani nie skoryguje faktury do zaimportowanego zamówienia.
- Nie nalicza prowizji partnerom i nie uruchamia przypomnień (o przelewie, o uczestnikach).
- Nie rezerwuje miejsc na wydarzenia: limit miejsc nadchodzącego wydarzenia zmniejsz sam o miejsca sprzedane w starym sklepie.
- Nie wydaje kluczy licencyjnych.
- Kupujący nie poprosi w Sellf o zwrot za zaimportowane zamówienie.

## Ustalenia, o których warto wiedzieć

- **Przeskoki w numeracji zamówień.** Próba (dry-run) zużywa numery zamówień Sellf, choć niczego nie zapisuje, więc import właściwy dostaje wyższe numery (np. #1007 po próbie, która zajęła #1001–#1006). Takie same przeskoki zostawiają porzucone zamówienia; numeracja nigdy się nie cofa.
- **Minione terminy wydarzeń można pominąć.** `session` w pozycji jest opcjonalne. Wysyłaj je tylko dla nadchodzących terminów, które istnieją w produkcie.
- **Bez akceptacji regulaminu.** Zaimportowane zamówienie nie ma zapisu akceptacji regulaminu w Sellf (`terms_accepted` zostaje puste): kupujący zaakceptował regulamin starego sklepu.
- **Pola wymagane dodane później.** Pole oznaczone jako wymagane dopiero po złożeniu zamówienia nie jest wymagane od importu.
- **Próba nie zakłada kont.** Nowy klient dostaje `created` z `target_id: null` i `account: "would_create"`, a zamówienia i dostępy tego e-maila dostają `customer_missing`, dopóki import właściwy nie założy konta. Dlatego najpierw wyślij naprawdę klientów, a potem próbuj resztę.
- **Wcześniejsze zakupy gościa w Sellf.** Jeśli dany e-mail kupił już w Sellf jako gość, konto założone przez import przejmuje ten zakup jak przy każdej rejestracji, a Sellf wysyła za niego `access.granted`. Cofnięcie partii zostawia takie konto.
- **Nowe zakupy zaimportowanych klientów.** Konto założone przez import, które później kupi w Sellf coś innego, nie blokuje cofnięcia partii; konto i nowy zakup zostają. Ponowny zakup tego samego produktu zmienia zaimportowany dostęp i blokuje cofnięcie.

## W panelu

- Obie listy pokazują, skąd pochodzi zamówienie: **Import · woocommerce · przelewy24 · #4512** (bez bramki, jeśli nie było jej w danych). W **Płatności → Transakcje** napis stoi pod numerem zamówienia, a w **Zamówieniach** w kolumnie **Typ**.
- Wpisz w wyszukiwarce `4512` albo `#4512`, żeby znaleźć zamówienie po numerze z poprzedniego sklepu. W **Zamówieniach** typ **Import** pokazuje zaimportowane zamówienia i dostępy zaimportowane bez zamówienia; taki dostęp nie ma numeru zamówienia, a w kolumnie Typ ma samo **Import**. Dostęp, który przyszedł z zaimportowanym zamówieniem, widać tylko jako to zamówienie. Tak też jest, gdy kupujący później odbierze produkt za darmo lub ręcznie przedłużysz mu dostęp.
- **Zwrot:** pieniądze za zaimportowane zamówienie oddajesz poza Sellf; Sellf tylko zapisuje zwrot i nigdy nie wysyła go przez Stripe. W panelu potwierdzasz, że pieniądze zostały oddane; przez API wysyłasz `bank_transfer_sent: true` do `POST /api/v1/payments/{id}/refund` (bez tej flagi odpowiedź to `400` z `details.reason = ["external_refund_not_confirmed"]`). Webhook [`refund.issued`](/pl/webhooks/) ma `refund.method: "external"`. Zapisany zwrot kończy dostęp z tego zamówienia, jak przy każdym zamówieniu.

## Cofnięcie partii

`POST /api/v1/imports/{id}/revert` usuwa dane utworzone przez partię: zamówienia z ich pozycjami, fakturami i źródłami zakupu, dostępy i wyniki pozycji. Jeśli import ustawił język na istniejącym koncie, konto zachowa ten język po cofnięciu partii. Konta założone przez partię są usuwane, chyba że ktoś się na nie zalogował albo mają coś spoza partii (`accounts.retained` z powodem); nieudane usunięcie trafia do `accounts.failed` i jest ponawiane przy kolejnym wywołaniu cofnięcia. Cofnięcie nie wysyła webhooka i nie odwołuje wysłanego wcześniej `import.completed`. Potem `GET /api/v1/imports/{id}` pokazuje raport partii z chwili cofnięcia oraz `removed` (ile zamówień, dostępów, faktur i pozycji usunięto).

Gdy na partii coś już powstało, cofnięcie kończy się odpowiedzią `409` z `details.blockers` (raport pokazuje je jako `revert_blockers`) i niczego nie zmienia. Na przykład:

| Blokada | Przykład |
|---|---|
| `order_refunded` | Do zaimportowanego zamówienia zapisano zwrot. |
| `order_refund_requested` | Kupujący poprosił o zwrot za zaimportowane zamówienie. |
| `order_invoiced` | Sellf wystawił fakturę do zaimportowanego zamówienia (zaimportowana faktura się nie liczy). |
| `order_disputed` | Do zaimportowanego zamówienia otwarto spór o płatność. |
| `order_changed` | Zaimportowane zamówienie zmieniło się po imporcie. |
| `license_issued` | Do zaimportowanego zamówienia albo dostępu wydano klucz licencyjny. |
| `access_changed` | Zaimportowany dostęp przedłużono lub zmieniono albo kupujący kupił ten sam produkt jeszcze raz. |
| `account_signed_in` | Ktoś zalogował się na konto założone przez partię. |

Żeby poprawić partię, cofnij ją i zaimportuj od nowa; zaimportowanych pozycji nie edytuje się w miejscu.

## Limity

Najwyżej 100 pozycji w jednym żądaniu i ciało do 1 MB; obowiązuje limit klucza (domyślnie 60 żądań na minutę). Jedno żądanie to jedna transakcja w bazie: błąd techniczny (`500`) niczego z niego nie zapisuje i żądanie można bezpiecznie powtórzyć.
