---
title: "REST API v1"
description: "Jednostki kwot i zgodność danych wejściowych API Sellf v1."
---

API administracyjne Sellf jest dostępne pod adresem `https://twoja-domena.pl/api/v1`. Wysyłaj klucz API w nagłówku `Authorization: Bearer sf_live_...` lub `X-API-Key`. [Pełna lista endpointów, uprawnień i przykładów (EN)](/api/).

Dla błędnych pól operacji na przelewie API zwraca HTTP 400 z listą komunikatów dla każdego pola w `error.details`, a dla nieznanych tras v1 zwraca HTTP 404 z kodem `NOT_FOUND` w JSON.

Bez klucza (`401 UNAUTHORIZED`) albo z nieważnym kluczem (`401 INVALID_TOKEN`) API odmawia jako nieuwierzytelnionemu.
Zalogowany w sklepie użytkownik bez uprawnień administratora, który nie wysyła klucza, dostaje `403 FORBIDDEN`
(przed 2026.12.2: `401 UNAUTHORIZED`), tak samo jak klucz bez wymaganego uprawnienia.

## Opis API dla agentów

Każda instancja publikuje maszynowy opis tego API:

```
GET https://twoja-domena.pl/api/v1/openapi.json
```

To OpenAPI 3.1: publiczny (bez klucza), bez danych i sekretów, buforowany przez pięć minut (obsługuje `ETag`). Wskaż go agentowi albo generatorowi klienta zamiast przepisywać listę endpointów:

- każda operacja ma stały `operationId` (np. `create_product`, `update_offer_draft`, `publish_template`) i należy do grupy (`tags`) z krótkim opisem;
- `x-required-scope` podaje uprawnienie klucza API potrzebne do operacji; wywołania z nagłówkiem `Authorization: Bearer sf_live_...`;
- treść żądań i odpowiedzi dla produktów, ofert produktów i szablonów sklepu to pełne schematy JSON generowane z tych samych walidatorów, których używa serwer; pozostałe grupy opisują parametry, a treść żądania tam, gdzie istnieje walidator;
- `x-mcp: { exclude: true }` oznacza operacje, których agent nie powinien wywoływać (zarządzanie kluczami, eksport CSV, sam opis).

Wbudowany endpoint MCP `/api/mcp` powstaje z tego opisu: jedno narzędzie na każdą operację dozwoloną dla klucza albo `?mode=compact` z wyszukiwaniem i wywołaniem. Operacja, która czyta nagłówek, np. `Idempotency-Key` w `refund_payment`, przyjmuje go jako argument o tej samej nazwie (od 2026.12.2). Zobacz [Podłącz swojego agenta AI](/pl/connect-ai-agent/).

Opis powstaje z jednego rejestru w kodzie. Test w CI nie przepuści trasy bez wpisu w rejestrze ani różnicy między opisanym uprawnieniem lub parametrami zapytania a tym, co trasa faktycznie sprawdza, więc plik zgadza się z wersją, którą masz zainstalowaną. Część o API w `/llms.txt` (na Twojej instancji i na docs.sellf.app) powstaje z tego samego rejestru: instrukcja dla agenta, opisy grup i po jednej linii na operację (metoda, ścieżka, `operationId`, uprawnienie, krótki opis).

Na własnej instancji Sellf pobierz `/llms.txt` bezpośrednio, bez przedrostka języka. Jest publicznym plikiem tekstowym, tak jak `/robots.txt`, i zachowuje te same nagłówki bezpieczeństwa. Pliki dostarczane w `public/`, w tym `/auth-email-templates/*.html`, `/gate-examples/*.html` i zasoby `/vendor/`, również są dostępne pod oryginalnymi ścieżkami bez routingu językowego. Zasoby aplikacji, takie jak `/embed/v1/checkout.js`, `/sitemap.xml` i `/api/v1/openapi.json`, również zachowują oryginalne ścieżki bez przedrostków języka. Strony aplikacji, takie jak `/pl/login`, zachowują routing językowy i obsługę sesji.

## Przerwa w działaniu

`GET /system/maintenance` (`system:read`) zwraca stan przerwy, jej źródło (`file`, `env`, `database`)
i ścieżkę pliku na serwerze. `PATCH /system/maintenance` (`system:write`) z
`{ "enabled": true, "message"?, "expected_end_at"? }` włącza przełącznik w bazie, a `{ "enabled": false }`
go wyłącza. W czasie przerwy trasy koszyka odpowiadają `503` z `code: "MAINTENANCE"` i `Retry-After`;
API v1 i webhooki Stripe działają dalej. Szczegóły: [Przerwa w działaniu](/pl/maintenance/).

## Ustawienia koszyka

`GET /settings/checkout` (`system:read`) zwraca `{ "invoice_recipient_enabled": false }`.
`PATCH /settings/checkout` (`system:write`) przyjmuje dokładnie `{ "invoice_recipient_enabled": true }`
(inne pola → `400`). Ustawienie (domyślnie wyłączone) pozwala w zwykłym koszyku podać osobnego
odbiorcę faktury — placówkę, zawsze z polskim NIP. Odbiorca trafia do zamówienia i do webhooka
`purchase.completed` jako `invoice.recipient`. Subskrypcje nie przyjmują osobnego odbiorcy. Każda
zmiana trafia do dziennika audytu z identyfikatorem administratora (dla klucza API: jego właściciela).
Ustawienie i wpis audytu zapisują się w jednej transakcji bazy: jeśli wpisu nie da się zapisać, nic się
nie zmienia, ustawienie zachowuje poprzednią wartość, a API zwraca `500`. Wywołanie nie zmienia
pozostałych ustawień koszyka ani sklepu.

## Jednostki kwot w v1

Jednostki pozostają częścią kontraktu v1 i nie są automatycznie przeliczane. **Jednostki główne**: `49.99` oznacza 49,99 PLN/USD. **Jednostki najmniejsze**: `4999` oznacza 49,99 PLN/USD. Uwzględniaj liczbę miejsc dziesiętnych danej waluty (np. JPY nie ma części dziesiętnej). Średnie mogą zawierać ułamki jednostki najmniejszej.

Ścieżki poniżej są względne wobec `/api/v1`. Jednostki dotyczą zarówno danych wejściowych, jak i odpowiedzi, jeśli dane pole występuje.

| Endpoint | Pola | Jednostka |
|---|---|---|
| `GET/POST /products`, `GET/PATCH /products/{id}` | `price`, `sale_price`, `recurring_price`, `custom_price_min`, każda wartość `custom_price_presets` | Główna |
| `GET/POST /order-bumps`, `GET/PATCH /order-bumps/{id}` | `bump_price`, zagnieżdżone ceny produktów | Główna |
| `GET/PUT /products/{id}/oto` | `discount_value`, `downsell_discount_value` | Główna dla odpowiedniego typu rabatu `fixed`; punkty procentowe dla `percentage` (`25` = 25%) |
| `GET/PUT /products/{id}/cocreator` | `rule.fixed_minor` / `cocreator.fixed_minor` (tekst dziesiętny); `percentage_bps` | Najmniejsza; `percentage_bps` w punktach bazowych (`1000` = 10%) |
| `GET/POST /coupons`, `GET/PATCH /coupons/{id}` | `discount_value` | Główna dla `fixed`; punkty procentowe dla `percentage` |
| `GET /coupons/{id}/stats` | `summary.total_discount_amount`, `summary.total_discount_by_currency[].amount`, `discount_amount` realizacji kuponu, `daily_usage[].amount`, `daily_usage[].amount_by_currency[].amount`, `usage_by_product[].amount`, `usage_by_product[].amount_by_currency[].amount` | Główna |
| `GET /payments`, `GET /payments/{id}`, `PATCH /payments/{id}` | `amount`, `refunded_amount`, `refund.amount`, `net_total`, `tax_total`, jeśli zwracane | Najmniejsza |
| `GET /payments` | `line_items[].unit_price`, `line_items[].total_price` | Główna |
| `GET /payments` | `line_items[].net_amount`, `line_items[].tax_amount` | Najmniejsza |
| `GET /payments/{id}` | `product.price` | Główna |
| `POST /payments/export` | Kwota, kwota zwrotu, suma netto i VAT w CSV | Główna (od 2026.10.7; nagłówki kończą się na `(major units)`, kropka jako separator dziesiętny; waluty bez części dziesiętnej, np. JPY, w całych jednostkach). Przed 2026.10.7 CSV używał jednostek najmniejszych |
| `POST /payments/{id}/refund` | `amount` żądania, `amount` i `refunded_amount` odpowiedzi, jeśli zwracane | Najmniejsza; kwota żądania musi być całkowita |
| `GET /payments/stats` | Kwoty przychodów i zwrotów, średnie i kwoty w podziale na waluty | Najmniejsza |
| `POST /payments/{id}/mark-paid` | `amount` żądania | Najmniejsza |
| `GET /payments/{id}/late-transfer-preview` | `amount` | Najmniejsza; `unitPrice` i `unitPriceToday` w głównej |
| `GET /analytics/dashboard` | Kwoty `revenue.*`, `refunds.total_refunded`, `recent_activity[].revenue` | Najmniejsza |
| `GET /analytics/revenue` | Kwoty podsumowania, w tym `average_order_value`, przychody okresów i porównania oraz kwoty w podziale na waluty | Najmniejsza |
| `GET /analytics/top-products` | `revenue`, `average_price`, przychód podsumowania i przychody według walut | Najmniejsza |
| `GET /analytics/top-products` | `current_price` | Główna |
| `GET /refund-requests`, `GET/PATCH /refund-requests/{id}` | `requested_amount`, zagnieżdżone `amount` transakcji, kwoty zwrotów, jeśli zwracane | Najmniejsza |
| `GET /users`, `GET /users/{id}`, endpointy dostępu | Zagnieżdżone ceny produktów | Główna |

Pola przychodu w statystykach płatności i analityce oznaczają **kwoty brutto po odjęciu zwrotów** dla zamówień zakończonych i częściowo zwróconych. `net_revenue` również zawiera kwotę po zwrotach. Sumy zwrotów są podawane osobno, więc nie odejmuj ich ponownie od przychodu. Granice okresów są liczone w UTC. CSV zachowuje osobno pierwotną kwotę i kwotę zwrotu: odejmij zwrot, aby porównać przychód po zwrotach.

Liczniki, okresy, stawki VAT, rabaty procentowe i zmiany procentowe nie są kwotami. Sumy wielu walut nie wykonują przewalutowania — korzystaj z podziału na waluty, jeśli jest dostępny. Przed użyciem ceny produktu jako kwoty płatności jawnie przelicz jednostki.

Przykład: produkt o `price: 29` w PLN kosztuje 29 zł; płatność za niego ma `amount: 2900`.

## Zgodność danych wejściowych produktu

`POST /products` i `PATCH /products/{id}` ignorują nieznane pola najwyższego poziomu, również pola tylko do odczytu skopiowane z odpowiedzi. Nie zapisują ich. Błędne wartości rozpoznanych pól zwracają HTTP **400** (`VALIDATION_ERROR`).

Odpowiedź z danymi produktu zawiera `sales_mode` i `stripe_tax_code`. Gdy pominiesz `sales_mode` przy tworzeniu produktu, API zapisze zwykłą sprzedaż (`direct`), nawet jeśli sklep podpowiada inny tryb płatności. Przy edycji przez PATCH pominięte pola zachowują swoją wartość.

Osadzony checkout i CAPTCHA mają osobne limity po 120 żądań na minutę. Po odpowiedzi HTTP 429 odczekaj 60 sekund przed kolejną próbą.

Tryb `managed` jest zarezerwowany dla płatności Stripe przez Link. Włącz [Managed Payments](/pl/payment-mode/) w **Ustawienia → Płatności** i ustaw cenę brutto. Gdy sklep ma ten tryb wyłączony, API odrzuca przejście na `managed`. Tryb wymaga kodu podatkowego Stripe z listy w edytorze produktu (`txcd_` i osiem cyfr) i zakupu jednorazowego. Wyklucza wydarzenia, własną kwotę kupującego i przelew tradycyjny. Przy `direct` kod może mieć wartość `null`. Dodatek musi mieć ten sam tryb płatności co produkt główny. Przy różnicy API zwraca HTTP **400**. Zapis produktu, którego Managed Payments nie sprzeda (subskrypcja, wydarzenie, własna kwota, przelew lub cena netto z VAT), zwraca HTTP **400** (`VALIDATION_ERROR`) z powodem pod kluczem `sales_mode`. PATCH jest sprawdzany tylko wtedy, gdy zmienia `sales_mode`, `product_type`, `allow_custom_price`, `event_mode`, `price_includes_vat`, `vat_rate` lub `checkout_profile`. Produkt zapisany wcześniej możesz więc nadal przemianować, wyłączyć albo przestawić na `direct`.

`sale_price` musi być niższe niż `price`: w przeciwnym razie `POST` i `PATCH` zwracają HTTP **400** (`VALIDATION_ERROR`) z `error.details.sale_price`. Reguła nie dotyczy subskrypcji, wydarzeń (`event_mode`) ani produktów z własną kwotą (`allow_custom_price`), bo nie są sprzedawane w żadnej z tych cen. PATCH jest sprawdzany tylko wtedy, gdy zmienia `price`, `sale_price`, `product_type`, `event_mode` albo `allow_custom_price`, więc produkt zapisany wcześniej nadal można przemianować lub wyłączyć; `sale_price: null` usuwa promocję.

Poniższe starsze pola są rozpoznawane i walidowane, ale **ignorowane**, ponieważ nie mają kolumn w tabeli produktów:

| Pole | Akceptowana starsza wartość | Zapisywana alternatywa |
|---|---|---|
| `custom_price_label` | Tekst do 80 znaków | Brak |
| `tip_icon` | Tekst do 8 znaków | `icon` jako ikona produktu |
| `suggested_amounts` | Do 20 nieujemnych liczb | `custom_price_presets` (jednostki główne) |
| `min_amount` | Nieujemna liczba lub null | `custom_price_min` (jednostki główne; nieujemna liczba) |
| `metadata` | Obiekt | Brak; metadane płatności mają osobny kontrakt |

To nie są aliasy: v1 nie mapuje ich na alternatywne pola, nie zapisuje ich ani nie zwraca. Narzędzia MCP powstają z tego samego walidatora, więc ich schemat też zawiera te dawne pola; są przyjmowane i pomijane tak samo. Zachowujemy zgodność z klientami v1 bez przekazywania nieobsługiwanych kolumn do bazy.

Pola rozliczenia subskrypcji (`recurring_price`, `billing_interval`, `billing_interval_count` inne niż 1, `trial_days` inne niż 0) wymagają `"product_type": "subscription"`. W `POST` albo przy `product_type: "one_time"` zwracają **400** z nazwą każdego pola (`recurring_price requires product_type 'subscription'`). Sellf nie zgaduje typu, więc z danych subskrypcji nie powstanie przypadkiem produkt jednorazowy.

`categories`, `tags` i `bundleItemIds` są obsługiwanymi polami relacji, zapisywanymi osobno od wiersza produktu. Nie są polami nieznanymi. Pozostałe endpointy mają własne reguły walidacji.

## Kurs i wersja produktu

Produkt z `content_delivery_type: "content"` może mieć kurs: sekcje, lekcje i materiały. Każdy materiał należy do jednej lekcji; `content_items` zostaje płaską listą w kolejności kursu.

| Adres | Uprawnienia | Odpowiedź |
|---|---|---|
| `GET /products/{id}/course` | `products:read` | `updated_at`, `sections` (`[]` bez kursu) i wszystkie materiały, także nieaktywne, jako `id`, `title`, `type`, `is_active`, `order` |
| `PATCH /products/{id}/course` | `products:write` (obejmuje odczyt) | nowe `updated_at` oraz liczby `sections`, `lessons`, `items` |

Treść `PATCH` to `expected_updated_at` (tekst przepisany z ostatniej odpowiedzi) i od 1 do 100 operacji `ops`, wykonywanych po kolei. Jedna odrzucona operacja oznacza, że nic się nie zapisuje. Dodanie lekcji na koniec sekcji:

```bash
curl -X PATCH https://twoja-domena.pl/api/v1/products/UUID_PRODUKTU/course \
  -H "Authorization: Bearer sf_live_REPLACE" -H "Content-Type: application/json" \
  -d '{"expected_updated_at":"2026-05-04T10:00:00.123456+00:00","ops":[
    {"op":"add_lesson","section_id":"podstawy","before_id":null,
     "lesson":{"id":"paleta","title":"Paleta kolorów","item_ids":["film-10"]},
     "items":[{"id":"film-10","type":"video_embed","title":"Dobór kolorów","is_active":true,
               "config":{"embed_url":"https://youtu.be/AbC123xYz_0"}}]}]}'
```

Operacje: `organize` (zamienia płaską listę w kurs: `sections` i `item_titles`), `add_section`, `rename_section`, `add_lesson`, `rename_lesson`, `add_item`, `edit_item`, `move_section`, `move_lesson`, `move_item`, `remove_item`, `remove_lesson`, `remove_section` (tylko puste; ostatnią sekcję usuwa `flatten`) i `flatten` (samodzielnie; usuwa układ, zostawia materiały). Po ostatniej operacji każda lekcja musi mieć materiał. Pola każdej opisuje `/api/v1/openapi.json`.

| Status | Znaczenie |
|---|---|
| 400 | `error.details` wskazuje pole, na przykład `ops.0.lesson.item_ids.1: ["unknown_item"]` |
| 404 | nie ma takiego produktu |
| 409 | `error.details.reason[0]` to `stale_product` (`error.details.updated_at[0]` może zawierać aktualną wersję) albo `not_content_delivery` (najpierw sprawdź typ dostarczania produktu) |
| 413 | treść żądania większa niż 1 MiB (sam kurs może mieć do 768 KiB, powyżej 400) |

**Po 409 `stale_product` albo utracie odpowiedzi:** odczytaj kurs ponownie. Lista materiałów nie zawiera ich treści, więc teksty i linki porównaj z `content_config` z `GET /products/{id}`. Jeśli Twoja zmiana już tam jest, zakończ. W przeciwnym razie porównaj to, co chcesz zmienić, z poprzednim odczytem i wyślij z nowym `updated_at` tylko to, co nie nadpisuje nowszej pracy. Nie ponawiaj w ciemno.

`PATCH /products/{id}` przyjmuje to samo `expected_updated_at` i odpowiada tym samym 409. Bez niego zmiana `content_config` kursu albo ustawień przedłużenia zwraca **400** (`error.details.expected_updated_at`), a pozostałe pola zapisują się jak dotąd. `content_config` bez klucza `sections` nigdy nie usuwa układu (**400**, `error.details["content_config.sections"]`). Aby go usunąć, wywołaj `flatten` albo wyślij cały `content_config` z `"sections": []` i aktualnym `expected_updated_at`; zapisany produkt nie ma wtedy klucza `sections`. Do usunięcia układu produkt z kursem zostaje przy dostarczaniu treści.

W panelu, gdy ktoś zmienił produkt w czasie edycji, zapis się nie wykona, komunikat to wyjaśni, a wpisane zmiany zostaną w formularzu.

## Przedłużenie dostępu po wygaśnięciu

Ustawienia płatnego przedłużenia zapiszesz przez `POST /products` lub `PATCH /products/{id}`, a odczytasz przez
`GET /products/{id}`. W MCP służą do tego `create_product`, `update_product` i `get_product`. Ustawienia widzi tylko sprzedawca.

Przykładowo darmowe nagranie daje 30 dni dostępu, a sprzedaż już się skończyła. Aby po wygaśnięciu umożliwić
przedłużenie za 49 zł na kolejne 30 dni, wyślij poniższy PATCH. Wstaw dokładną wartość `updated_at` z ostatniego odczytu.

```json
{
  "expected_updated_at": "2026-05-04T10:00:00.123456+00:00",
  "renewal_enabled": true,
  "renewal_price": 49,
  "renewal_duration_days": null,
  "renewal_after_sale": true
}
```

Oba przełączniki mają domyślnie wartość `false`, a cena i okres przedłużenia `null`. Wyślij `null`, aby przywrócić
bieżącą cenę produktu (z aktywną promocją) lub domyślny okres (`auto_grant_duration_days`). Podaj cenę w głównych
jednostkach waluty, z uwzględnieniem jej minimum i liczby miejsc po przecinku, maksymalnie 99 999 999.
Darmowy produkt wymaga płatnej ceny `renewal_price`. Zarówno domyślny okres, jak i okres przedłużenia muszą wynosić 1–3650 dni. Bez własnej ceny przedłużenia
te same granice obowiązują zapisaną `sale_price`, także po końcu lub wyprzedaniu promocji. Dopóki darmowy produkt jest
w sprzedaży, klient odbiera go za darmo i nie dostaje oferty przedłużenia. Sam okres z nieopłaconego przelewu nie daje do niej prawa.

Wybierz produkt jednorazowy o stałej cenie. Wykluczone są wydarzenia, subskrypcje, napiwki, dowolna kwota,
całe pakiety oraz profile kasy z wieloma sztukami lub uczestnikami. Składnik pakietu może mieć własny wygasły dostęp.
Oferta dotyczy tylko potwierdzonego konta, na którym dostęp wygasł. Odebranie dostępu lub otwarty spór blokuje przedłużenie.
`renewal_after_sale` uchyla tylko ograniczenie `available_until`. Produkt musi być aktywny, poza archiwum i po rozpoczęciu sprzedaży.

PATCH każdego z czterech pól wymaga `expected_updated_at`. Brak wersji zwraca **400**, a nieaktualna wersja **409**.
Sellf sprawdza wynik także przy zmianie samej ceny bazowej, waluty lub okresu. Niedozwolone połączenie zwraca **400**
z nazwą pola w `error.details`. Po ustawieniu `renewal_enabled` na `false` zapisane wartości pozostają nieaktywne.

## Usuwanie produktów i archiwum

W panelu otwórz **Produkty**, a potem wybierz filtr **Archiwum**, aby zobaczyć zakończone oferty. Usunięcie produktu z historią przenosi go do archiwum. Przywrócenie pozostawia go nieaktywnym; sprawdź ustawienia i włącz sprzedaż osobno. Kupujący zachowują nadany dostęp. Aby włączyć przywrócony produkt, kliknij **Nieaktywny** na liście produktów albo ustaw fokus na tym przycisku i naciśnij Enter.

Zamówienia, faktury i licencje nigdy nie są usuwane razem z produktem.

Produktu będącego składnikiem **aktywnego pakietu** nie można przenieść do archiwum ani usunąć, również trwale z archiwum.
Panel pokazuje nazwy powiązanych pakietów i blokuje potwierdzenie; API DELETE zwraca **409 CONFLICT** z ich nazwami.
Najpierw jawnie usuń składnik z tych pakietów.
Składnik **pakietu z archiwum** można przenieść do archiwum: pakiet zachowuje skład dla swoich kupujących, więc Usuń przenosi składnik do archiwum, nawet jeśli nie ma sprzedaży. Trwałe usunięcie pozostaje zablokowane (**409**), dopóki nie przywrócisz składnika, potem pakietu, i nie usuniesz z niego składnika. Przywrócenie pakietu, którego składniki są w archiwum, zwraca **409** `CONFLICT` z `error.details.code: ["bundle_components_archived"]` oraz nazwami składników w komunikacie i w `error.details.components`; panel również je wymienia. Odmowa pozostawia produkt i skład pakietów bez zmian.
Produktu z archiwum nie można dodać do pakietu (także przez `bundleItemIds`); najpierw przywróć składnik. Składnik pakietu musi pozostać produktem jednorazowym: `PATCH`, który zmienia go w subskrypcję (`product_type`) albo pakiet, zwraca **400** `VALIDATION_ERROR` (`details.product_type: ["bundle_component"]`) i niczego nie zmienia; najpierw usuń go z pakietów. Odrzucona zmiana pozostawia dotychczasowy skład bez zmian. `POST` z odrzuconym `bundleItemIds` (nieznany lub powtórzony identyfikator, inny pakiet, subskrypcja, produkt z archiwum) zwraca **400** `VALIDATION_ERROR` i niczego nie tworzy, więc poprawione żądanie może użyć tego samego sluga. Jeśli powiązany pakiet jest w archiwum, najpierw przywróć pakiet, aby zmienić jego skład. Zmiana `bundleItemIds` pakietu z archiwum zwraca **409** `CONFLICT` z `error.details.code: ["bundle_archived"]` i niczego nie zapisuje (włączenie produktu z archiwum: `["product_archived"]`); wysłanie zapisanej listy bez zmian jest przyjmowane.

Zmiana `is_bundle` produktu z archiwum zwraca **409** `CONFLICT` z `error.details.code: ["bundle_archived"]`; najpierw przywróć produkt. Odrzucone wartości `categories`, `tags` lub `bundleItemIds` są zgłaszane pod własnym polem w `error.details` (np. `error.details.bundleItemIds`). Nieistniejący identyfikator kategorii lub tagu zwraca **400** `VALIDATION_ERROR` z `error.details.categories` albo `error.details.tags`, które go wymienia (`"Unknown tag: <id>"`), i niczego nie zapisuje; przed 2026.12.2 `PATCH` odpowiadał **207** z ogólnym ostrzeżeniem w `_warnings`, a `POST` tworzył produkt bez tego powiązania. Zajęty slug zwraca **409** `ALREADY_EXISTS` z `error.details.slug: ["taken"]`; usunięcie terminów wydarzenia, które mają już rezerwacje, zwraca **409** z `error.details.code: ["sessions_reserved"]`. `GET /products/{id}` zawiera `sale_quantity_sold`, czyli liczbę sztuk sprzedanych w cenie promocyjnej; w API pole jest tylko do odczytu. W edytorze produktu **Wyzeruj licznik** po potwierdzeniu ustawia je na 0, więc limit promocji liczy się od nowa; edytor potwierdza wyzerowanie przy liczniku, a wpis trafia do dziennika audytu. `GET /products/{id}/oto` odpowiada **500** `INTERNAL_ERROR`, gdy oferty nie da się odczytać, a nigdy `has_oto: false`, więc klient nie pomyli nieudanego odczytu z brakiem oferty. `GET /payments` odpowiada **400** `INVALID_INPUT` z `error.details.date_from` lub `error.details.date_to` równym `["invalid"]`, gdy ten filtr nie jest datą ISO 8601 (`2026-12-01`) ani datą z godziną ze strefą `Z` lub przesunięciem (`2026-12-01T10:00:00Z`), zamiast go pomijać lub zgadywać. `POST /payments/export` przyjmuje te same formaty, a na inną wartość odpowiada **400** `INVALID_INPUT` z tym samym `error.details.date_from` albo `error.details.date_to` (każdy inny odrzucony filtr jest wskazany w `error.details` tak samo). W obu przypadkach data bez godziny to cała doba UTC: `date_from=2026-12-01` zaczyna się o 00:00 UTC, a `date_to=2026-12-01` obejmuje cały ten dzień (przed 2026.12.2 kończyła się o 00:00 i pomijała ten dzień); data z godziną jest użyta dokładnie, włącznie.

Istniejący aktywny pakiet ze składnikiem już w archiwum nadal można kupić — kupujący otrzymuje dostęp także do tego składnika. Strona zakupu pokazuje wszystkie składniki, również archiwalne. Archiwizacja samodzielnej oferty nie odbiera uprawnień wynikających z pakietu.

- `DELETE /products/{id}` produktu **bez** zamówień, licencji, dostępów kupujących i subskrypcji usuwa go: **204**.
- To samo wywołanie dla produktu **z** taką historią przenosi go do **archiwum**: **200** z
  `{ "data": { "id": "…", "status": "archived", "impact": { "orders": 3, "invoices": 1, "licenses": 2, "accesses": 3, "subscriptions": 0, "hasHistory": true } } }`.
  Produkt w archiwum ma ustawione `archived_at` i `is_active: false`: nie jest już sprzedawany, znika ze sklepu, publicznych
  endpointów, list i wyboru produktów (także przy włączonej liście oczekujących), a wszystkie rekordy zostają. Kupujący
  z dostępem nadal widzą treść i produkt w „Moich produktach”. Ponowne wywołanie zwraca to samo 200.
- `GET /products?status=archived` zwraca produkty z archiwum. Pozostałe wartości `status` (`all`, `active`, `inactive`) ich nie zawierają.
- `POST /products/{id}/restore` przywraca produkt na listę jako nieaktywny; włączysz go przez `PATCH {"is_active": true}`.
- `PATCH` z polem `status` zwraca **400** `INVALID_INPUT` ze wskazaniem tych dwóch operacji; archiwizacja idzie przez `DELETE`.
  Włączenie produktu w archiwum zwraca **409**.
- `DELETE /products/{id}?permanent=true` usuwa produkt z archiwum trwale: **204**. Zamówienia, faktury, licencje, zakończone
  subskrypcje i rezerwacje minionych terminów zostają z `product_id: null` i nazwą produktu z chwili zakupu (`product_name`);
  kupujący tracą dostęp; reguły prowizji partnerów są usuwane.
  Produkt z historią, który nie jest w archiwum, zwraca **409** (najpierw archiwizacja). **409** i pozostanie w archiwum
  dostaje też produkt z **aktywną subskrypcją** (status Stripe `trialing`, `active`, `past_due` lub `incomplete`),
  **rezerwacją na nadchodzący termin** (potwierdzoną lub jeszcze trzymaną, termin się nie skończył) albo naliczonymi prowizjami partnerów.
- `GET /products/{id}/deletion-impact` zwraca obiekt `impact` bez żadnej zmiany, z polami `activeSubscriptions`,
  `futureReservations`, `affiliateRules`, `affiliateCommissions`, `bundles` (liczba) i `bundleReferences`
  (tablica `{ "id": "…", "name": "…", "archived": false }` wskazująca wszystkie powiązane pakiety, także nieaktywne i archiwalne; `archived: true` oznacza pakiet, który blokuje tylko trwałe usunięcie).
  `orders` to tylko złożone zamówienia. Otwarte i porzucone płatności nie wchodzą do tej liczby, ale produkt nadal ma historię i trafia do archiwum zamiast zniknąć.
- Licencje (`GET /licenses`, `/licenses/{id}`) i płatności trwale usuniętego produktu zwracają `product.name` z chwili zakupu.

Webhooki: archiwizacja i przywrócenie wysyłają `product.updated` (`changedFields` zawiera `archivedAt`; archiwizacja aktywnego
produktu wysyła też `product.unpublished`). Trwałe usunięcie wysyła dokładnie jedno `product.deleted`.

## Uprawnienia i dane kupujących

E-maile kupujących i identyfikatory zamówień wymagają `users:read` albo `payments:read` (uprawnienia zapisu je obejmują). Bez nich pola zostają w odpowiedzi jako `null`:

| Endpoint | Pola |
|----------|------|
| `GET /coupons/{id}/stats` | `recent_redemptions[].customer_email`, `recent_redemptions[].transaction_id` |
| `GET/POST /coupons`, `GET/PATCH /coupons/{id}` | `name`, `allowed_emails`, `source_transaction_id` kuponów z ofert jednorazowych (`is_oto_coupon: true`). `search` szuka wtedy po nazwie, a `sort=name` listuje, tylko kupony założone przez Ciebie |
| `GET /imports/{id}` | `revert_blockers[].email` nie jest zwracane |
| `POST /imports/{id}/revert` (`409`) | `details.blockers[].email` nie jest zwracane |
| `GET /products/{id}/cocreator` | `cocreator.email` |
| `GET /licenses`, `GET /licenses/{id}` | `email`, `order` i tylko w szczegółach `token` (podpisany token zawiera e-mail i zamówienie kupującego) |
| `GET /refund-requests`, `GET /refund-requests/{id}` | `customer_email`, `transaction_id`, `transaction.id`, `transaction.customer_email`, `transaction.stripe_payment_intent_id` |

Taki klucz nie zapisze też produktu, którego przekierowanie po zakupie prowadzi poza sklep przy włączonym `pass_params_to_redirect`: zmiana któregokolwiek z tych pól na taki wynik zwraca **403**.

| Uprawnienie | Na co pozwala |
|-------------|---------------|
| `payments:write` | Notatki do zamówień, księgowanie i anulowanie przelewów, udział współtwórcy (razem z `products:write`) |
| `webhooks:read` | Podgląd konfiguracji webhooków i statusu dostaw (treść dostaw wymaga też `users:read` lub `payments:read`) |
| `webhooks:write` | Zarządzanie webhookami, które wysyłają dane kupujących pod wskazany adres |

Lista i szczegóły płatności zawierają pole `is_test_payment`. Domyślnie `GET /payments/stats` pomija rozpoznane płatności testowe Stripe. Aby je uwzględnić, wywołaj `GET /payments/stats?includeTest=1` z uprawnieniem `analytics:read`.

`PATCH /payments/{id}` dopisuje Twoje `metadata` do zamówienia. Nazwy używane przez sklep są odrzucane (**400**, z ich listą): `locale`, `email`, `user_id`, `product_id`, `base_unit_price`, `base_bump_prices`, `fx_rounding`, `delivery_consent`, pola kuponu, dodatków, faktury, sporu i wydarzenia oraz każda nazwa zaczynająca się od `_`, `sf_` lub `sellf_`. Całość mieści się w 32 KB (zamówienie już większe przyjmuje zmianę, która go nie powiększa). Dziennik audytu zapisuje klucz i nazwy zmienionych pól, bez wartości.

## Udział współtwórcy

Współtwórca to jedna osoba, która dostaje stały udział w każdej sprzedaży produktu **jednorazowego**, z kuponem
lub bez (np. autor dzielący przychód ze sklepem). Udział **dolicza się** do prowizji partnera z tego samego zakupu,
także gdy partner i współtwórca to ta sama osoba (20% + 10% = 30%).

| Metoda | Ścieżka | Zakres | Co robi |
|---|---|---|---|
| GET | `/products/{id}/cocreator` | `products:read` | Odczyt współtwórcy i jego udziału |
| PUT | `/products/{id}/cocreator` | `products:write` + `payments:write` | Przypisanie współtwórcy albo zmiana udziału |
| DELETE | `/products/{id}/cocreator` | `products:write` + `payments:write` | Usunięcie współtwórcy dla przyszłych zakupów |

```http
PUT /api/v1/products/{id}/cocreator
{ "email": "autor@example.com", "rule": { "percentage_bps": 1000 }, "expected_revision": 0 }
```

- `rule` to `{ "percentage_bps": 1..10000 }` (procent kwoty netto pozycji) albo
  `{ "fixed_minor": "1500", "currency": "PLN" }` (jednostki najmniejsze, najwyżej kwota netto pozycji).
- Opcjonalne `display_name` (1–120 znaków) to nazwa osoby. Bez niego nowy współtwórca dostaje nazwę z części adresu
  przed `@`. Inne `display_name` dla osoby, która ma już nazwę, zmienia ją (od 2026.12.2; wcześniej było pomijane);
  stara i nowa nazwa trafiają do dziennika audytu w tej samej transakcji. Bez `display_name` zapisana nazwa zostaje.
- Osoba musi mieć konto: raz loguje się tym adresem. Nieznany e-mail: **404**. Subskrypcja albo brak ustawień
  programu partnerskiego (okres wstrzymania, progi wypłat): **400**. Nieaktualne `expected_revision`: **409**
  (pominięcie nadpisuje).
- Nowy udział dostają tylko zakupy rozpoczęte po zmianie; wcześniejsze zachowują to, co miały. `DELETE` wyłącza
  udział dla przyszłych zakupów (**204**); naliczone udziały zostają i podlegają zwrotom i sporom.
- `GET` zwraca `revision`, `program_configured` i `cocreator` (`display_name`, `email`, udział, `since`,
  `terms_accepted`). Udziały współtwórcy wypłacamy dopiero po akceptacji **regulaminu twórcy**
  (Panel → Program partnerski → Regulamin twórcy; osoba akceptuje go na stronie swoich prowizji).
- Webhooki `commission.accrued` / `commission.reversed` mają `commission.kind` (`referral` albo `cocreator`).
- Prowizje partnerów i współtwórców po **częściowym zwrocie** liczą się od kwoty, która została (od 2026.12.6).
  Późniejszy zwrot cofa też ręczną korektę, która zostawiałaby więcej niż ta prowizja; korekta zrobiona po zwrocie zostaje.

## Kupony przypisane do adresów e-mail

Przy zapisie kuponu Sellf usuwa spacje na początku i końcu każdego adresu w `allowed_emails`, zamienia litery na małe i usuwa powtórzenia. Kupon dla `Jan@Example.com` działa też dla `jan@example.com`.

## Kupony „ustal cenę”

`discount_type` obsługuje `percentage`, `fixed` i `set_price` („ustal cenę”).
Dla `set_price`, `discount_value` to końcowa cena za sztukę produktu głównego
w `currency` (wymagana, zgodna z produktem). Przykład: `30` PLN daje 30 zł zarówno
w progu wydarzenia 47, jak i 67 zł. Ilość mnoży tę cenę, a bumpy zachowują cenę,
niezależnie od `exclude_order_bumps`. Wyższa cena ustalona nigdy nie podnosi bieżącej.
Cena zero korzysta z istniejącej ścieżki darmowego dostępu; embed odsyła wtedy do
standardowego checkout. JPY wymaga liczb całkowitych. Kupony nie zmieniają historii
najniższej ceny Omnibus. Typ dostępny dla wszystkich sprzedawców.

`GET /coupons` pomija kupony z ofert jednorazowych, które wygasły niewykorzystane ponad godzinę temu.
Część z nich Sellf przechowuje, wyłączone, jako zapis, że oferta była już pokazana.

`GET /coupons/{id}/stats` liczy rabat, który zamówienie faktycznie dostało: suma cen katalogowych
zapisanych pozycji zamówienia minus suma po rabacie (razem z dodatkami). Zamówienia zakończone, zanim
Sellf zapisywał ceny pozycji po rabacie, mają tylko zapłaconą cenę, więc ich realizacje pokazują `discount_amount: 0`.
Kwoty są sumowane osobno dla każdej waluty zamówienia, bo kupon bez waluty działa w kilku:
`summary.total_discount_by_currency`, `daily_usage[].amount_by_currency` i `usage_by_product[].amount_by_currency`
to listy `{ currency, amount }`, a każda pozycja `recent_redemptions` ma swoje `currency`. `total_discount_amount`
i `amount` zawierają tę samą sumę tylko wtedy, gdy wszystkie zamówienia są w jednej walucie; przy kilku walutach mają `null`.

## Wystawca dokumentu płatności

`GET /api/v1/payments` i `GET /api/v1/payments/{id}` zwracają tryb zapisany przy zamówieniu.
**Własną fakturę wystawiaj tylko, gdy `document_issuer` = `shop`** (w webhooku `documentIssuer` = `shop`).

Przeliczone zamówienie (kupujący zapłacił w innej walucie niż waluta produktu) ma też `base_amount` (wartość w walucie produktu, najmniejsze jednostki, po kursie zamówienia, przed zwrotami), `base_currency`, `exchange_rate`, `exchange_rate_mid`, `exchange_margin_bps`, `exchange_rate_source` i `exchange_rate_at`; w pozostałych mają `null`. `amount` i `currency` to nadal kwota obciążenia. Endpointy analityki przychodów liczą przeliczone zamówienia w walucie produktu.

| `sales_mode` | `document_issuer` | `tax_liability` | `presentment_amount`, `presentment_currency` |
| --- | --- | --- | --- |
| `direct` (także starsze zamówienia) | `shop` | `null` | oba `null` |
| `managed` (Managed Payments) | `link` | `stripe`, `shop` albo `review` po rozliczeniu | kwota i waluta kupującego albo oba `null` |

W trybie `managed` dokument wystawia Link, także gdy podatek rozlicza sklep.
`amount` i `currency` nadal dotyczą zamówienia, np. `50000` i `PLN` przy płatności kupującego
`9836` i `GBP`. Obie kwoty są w najmniejszych jednostkach danej waluty.

## Zwroty

**Ciało żądania zwrotu.** Bez ciała (puste) `POST /payments/{id}/refund` zwraca całą pozostałą kwotę. Wysłane ciało
musi być obiektem JSON, np. `{"amount": 1000}`. Każde inne ciało (sama liczba, np. `1000`, tablica, tekst, `null`
albo JSON z błędem składni, np. przecinkiem na końcu) kończy się odpowiedzią `400 INVALID_INPUT` i niczego nie
zwraca; przed 2026.12.1 takie ciało zwracało całą płatność. `refund.currency` w odpowiedzi to kod ISO 4217 wielkimi
literami (`PLN`) dla zwrotu w Stripe i przelewem, tak jak w webhookach.
Płatność już zwrócona w całości kończy się odpowiedzią `400 INVALID_INPUT` z `details.reason = ["already_refunded"]`
i niczego nie zwraca, także gdy zwrot zrobiono bezpośrednio w Stripe (np. w panelu Stripe), zanim Sellf go zapisał;
przed 2026.12.2 ten przypadek wyglądał jak nieudany zwrot. Sellf zapisuje zwrot ze Stripe, gdy dotrze webhook `charge.refunded`.

Ciało każdego żądania API to obiekt JSON. Endpointy, które czytają ciało, na inne ciało (sama liczba, tablica,
tekst, `null`) odpowiadają `400`, tak jak na niepoprawny JSON, i niczego nie zmieniają.

**Zestawy i zamówienia grupowe po zwrocie** (od 2026.12.6). Zwrot całości przelicza zestaw przed jego składnikami, więc
okres nadany przez Ciebie ręcznie zostaje dla obu. Uczestnicy zamówienia grupowego tracą produkty, które dało im
zamówienie, także składniki, które od tego czasu usunięto z zestawu; to, co kupili sami, zostaje. Gdy zwrot całości
później się nie powiedzie albo zostanie cofnięty, a zamówienie ma spór, którego nie wygrałeś (otwarty lub przegrany), wraca do `disputed`.

**Spory, logowanie i decyzje w tej samej chwili** (od 2026.12.6). Zwrot częściowy, nieudany albo anulowany zapisany na
spornym zamówieniu zostawia status `disputed` do rozstrzygnięcia sporu w Stripe; zwrot całej kwoty daje `refunded`.
Zwrot całości kończy dostęp tego, kto ma w tej chwili zamówienie, także gościa, który właśnie loguje się pierwszy raz.
Prośba o zwrot dostaje jedną decyzję: drugie zatwierdzenie albo odrzucenie wysłane w tym samym czasie dostaje `409`
`request_not_open`. Prośba zachowuje całe `admin_response` (do 2000 znaków), które kupujący czyta w **Moich zakupach**; zamówienie jego pierwsze 1000.

**Płatności czekające na Twoją decyzję.** Zwrot płatności bez zamówienia jest dopisywany do jej wpisu i widoczny jako
zwrócona kwota. Po każdym zwrocie taka płatność nie jest już kończona automatycznie: zwrot całości usuwa ją z listy,
po częściowym zostaje do oznaczenia jako rozstrzygnięta. Zwrot albo spór płatności online za przelew, który dotrze
przed zapisaniem płatności, dostaje błąd, więc Stripe dostarczy go ponownie.

**Powtórzone żądania zwrotu.** `POST /payments/{id}/refund` przyjmuje nagłówek `Idempotency-Key` (1–255 drukowalnych
znaków ASCII). Klucz należy do klucza API, który go wysyła: inny klucz API z tym samym nagłówkiem wykona własny zwrot.
Żądanie powtórzone z tym samym kluczem, np. po przekroczeniu czasu po stronie klienta, dostaje w odpowiedzi zwrot
wykonany przy pierwszym żądaniu, z `idempotent_replay: true`, i pieniądze nie wracają drugi raz. Ten sam klucz z inną
kwotą `amount` kończy się odpowiedzią `409 CONFLICT` (`details.reason = ["idempotency_key_reused"]`). Bez nagłówka tak
samo traktowane jest to samo żądanie (ta sama `amount`, ten sam klucz API) powtórzone w ciągu 10 minut; jeśli w tym
czasie celowo zwracasz drugi raz tę samą kwotę, wyślij je z własnym kluczem. Zwrot, który w Stripe się nie udał albo
został anulowany, nie jest wtedy brany pod uwagę. Dwa takie żądania wysłane w tej samej chwili też dają jeden zwrot:
to, które skończy się później, dostaje ten sam zwrot z `idempotent_replay: true` (przed 2026.12.2 odpowiedź `409 CONFLICT`).
Powtórzona odpowiedź podaje `payment_status` i `total_refunded` po tym zwrocie, tak jak pierwsza, także gdy zamówienie
od tego czasu się zmieniło.
Tylko gdy pierwsze żądanie wciąż trwa w Stripe, a drugie przestanie na nie czekać, drugie dostaje `409 CONFLICT`
z `details.reason = ["request_in_progress"]`; ono niczego nie zwraca, więc powtórz je z tym samym kluczem, żeby odczytać wynik.
Powtórzenie pełnego zwrotu kończy też to, czego przerwane pierwsze żądanie mogło nie zrobić: ponownie odbiera dostęp
z zamówienia i kończy jego subskrypcję (gdy to już zrobione, nic się nie zmienia; dostęp nadany ręcznie po zwrocie zostaje).

Jeśli kupon jest przypisany do zamówienia (także nieopłaconego) lub partnera, wyłącz go zamiast usuwać.
`DELETE /coupons/{id}` → `409 CONFLICT`, `error.details.reason` zawiera `order_linked` lub `affiliate_bound`.

**Zwrot a użycie kuponu.** Zwrot (pełny lub częściowy, w Stripe albo przelewem) ani przegrany spór **nie** oddają
użycia kuponu: `current_usage_count` i realizacja kuponu w zamówieniu zostają, więc `usage_limit_global`
i `usage_limit_per_user` liczą zwrócone zamówienie jako użycie. Użycie zwalnia tylko anulowanie albo zwolnienie
nieopłaconego zamówienia (np. przelewu, który nie dotarł) albo upływ jego terminu płatności. Żeby kupujący mógł znów użyć kuponu, podnieś limit
przez `PATCH /coupons/{id}`.

**Zamówienie opłacone przelewem.** Odeślij pieniądze ze swojego banku i wywołaj endpoint z `bank_transfer_sent: true`
(bez `amount` Sellf zapisze całą pozostałą kwotę; powtórzenie z tym samym kluczem zwraca ten sam zwrot). Sellf zapisze
zwrot (`refund.method: "bank_transfer"`) z tymi samymi skutkami dla dostępu, licencji i webhooków co zwrot w Stripe.
Bez tej flagi odpowiedź to `400` z `details.reason = ["bank_transfer_not_confirmed"]`. Zatwierdzenie prośby o zwrot
(`PATCH /refund-requests/{id}`) dla takiego zamówienia też wymaga `bank_transfer_sent: true`.

**Zamówienie opłacone poza Sellf** (z [importu historii](/pl/import-history/)) zwracasz tak samo: oddaj pieniądze
poza Sellf i wywołaj endpoint z `bank_transfer_sent: true`. Sellf zapisze zwrot (`refund.method: "external"`) i nigdy
nie wyśle pieniędzy przez Stripe. Bez tej flagi odpowiedź to `400` z `details.reason = ["external_refund_not_confirmed"]`;
tak samo odpowiada zatwierdzenie prośby o zwrot (`PATCH /refund-requests/{id}`) dla takiego zamówienia.

**Zatwierdzanie próśb o zwrot.** Kwotę zatwierdzenia wyznacza ta sama reguła dla Stripe i przelewu: podana `amount`
(w najmniejszych jednostkach; może być wyższa niż w prośbie), a bez niej kwota z prośby (`requested_amount`), najwyżej
tyle, ile zostało do zwrotu; prośba o całe zamówienie zwraca całą pozostałą kwotę. Kwota `amount` wyższa niż to, co
zostało do zwrotu, kończy się odpowiedzią `400` z `details.reason = ["amount_exceeds_refundable"]`; odczytaj prośbę
ponownie i zdecyduj o aktualnej kwocie. Każda pozycja `GET /refund-requests` zawiera dane potrzebne do decyzji:
`refund_method` (`stripe`, `bank_transfer` albo `external` dla zamówienia opłaconego poza Sellf, np. z importu), `refundable_amount` (ile w najmniejszych jednostkach zostało do
zwrotu), `approval_amount` (ile zwróci zatwierdzenie bez `amount`), `failed_refund_id` (ustawione, gdy ostatni zwrot
zamówienia nie powiódł się w Stripe albo został tam anulowany) i `payment_status` (bieżący status zamówienia).
Jeśli zamówienie zmieniło się w międzyczasie (zwrot, spór), zatwierdzenie kończy się odpowiedzią `409` z
`details.reason = ["payment_not_refundable"]`; panel wtedy odczytuje listę ponownie i podaje bieżący status zamówienia.
Jeśli między odczytem a zatwierdzeniem ktoś zapisał zwrot albo podjął decyzję, odpowiedź to `409` z
`amount_exceeds_refundable` (do zwrotu zostało mniej; panel pokazuje nową kwotę) albo `request_not_open` (prośba jest
już rozpatrzona; panel podaje jej status). Decyzja, na którą bieżący status już nie pozwala (zatwierdzenie prośby `approved` albo `cancelled`, odrzucenie
prośby innej niż `pending`), zwraca `400` z `request_not_open`; `expected_status` inny niż bieżący status zwraca `409` z `request_not_open`. Gdy zwrot w Stripe tego samego zatwierdzenia jeszcze trwa, odpowiedź to `409` z `request_in_progress`,
a prośba zostaje `approved` (od 2026.12.2; wcześniej `500` i powrót prośby do `pending`). Gdy Stripe na pewno nie dostał zlecenia zwrotu, prośba wraca do `pending` i można ją zatwierdzić ponownie. Gdy Stripe nie potwierdzi zwrotu (np. przerwane połączenie), odpowiedź to `500` z `refund_outcome_unknown`, a prośba zostaje `approved`: sprawdź płatność, zanim zwrócisz pieniądze ponownie. Pole `expected_status` z ostatnio odczytanym
statusem (np. `"pending"`) sprawia, że gdy inny admin rozpatrzył prośbę w międzyczasie, odpowiedź to `409` z
`request_not_open` i nic się nie zmienia. Panel zawsze je wysyła, więc okno otwarte za długo nie zatwierdzi prośby,
którą ktoś inny odrzucił. Gdy zwrot w Stripe zatwierdzonej prośby później się nie uda, prośba wraca do `pending` (zdarzenie
`refund.requested` ze `statusBefore: "approved"`) i czeka na ponowną decyzję.

**Limit zwrotów.** Poza limitem klucza każdy administrator (klucz API liczy się jako jego właściciel) może wykonać
najwyżej **10 zwrotów na godzinę** przez `POST /payments/{id}/refund` i przez zatwierdzanie próśb o zwrot
`PATCH /refund-requests/{id}` (od 2026.12.2). Limit API zeruje się o każdej pełnej godzinie, więc można wykonać 10 zwrotów tuż przed nią i kolejne 10 zaraz po niej. Zwroty, które administrator robi w panelu Sellf (przycisk zwrotu, zatwierdzenie
prośby o zwrot oraz panelowe `POST /api/admin/payments/refund` z sesją administratora), mają osobny limit **50 na godzinę**; po jego przekroczeniu panel podaje, za ile minut spróbować ponownie. Liczą się tylko wykonane zwroty: powtórzenie
(`idempotent_replay: true`), odrzucone żądanie (`400`) ani konflikt (`409`) nie zużywają limitu (przed 2026.12.2 liczyło się
każde żądanie). Po przekroczeniu żądanie niczego nie zwraca i dostaje `429 RATE_LIMITED` z nagłówkiem `Retry-After`
(liczba sekund do chwili, gdy limit znów dopuści zwrot). Zatwierdzenie odrzucone przez limit zostawia prośbę w stanie
`pending` (`details.reason: ["rate_limited"]`).

## Przelewy tradycyjne

Z uprawnieniem `payments:write`: `POST /payments/{id}/mark-paid` (zaksięgowanie przelewu: `amount`, `paidAt`), `POST /payments/{id}/cancel` (`reason`) i `POST /payments/{id}/invoice-issued`. Przelew, który doszedł po anulowaniu, przyjmujesz przez `mark-paid` z `acceptCancelled: true` i `reason`. Najpierw sprawdź `GET /payments/{id}/late-transfer-preview` (`payments:read`): gdy `seats.oversold` jest prawdą, przyjęcie przekroczy limit miejsc w terminie albo w progu cenowym i wymaga `acceptOversold: true`. Bez tego odpowiedź to **409** `CONFLICT` z `error.details.code: ["oversold_confirmation_required"]` (inne odmowy, np. zła kwota, zostają 400 `VALIDATION_ERROR`). Szczegóły: [Przelewy tradycyjne](/pl/bank-transfers/).

Aby wystawić fakturę przez Sellf, wyślij `POST /payments/{id}/invoice` bez treści żądania z uprawnieniem `payments:write`. Otrzymasz numer (`number`) i link (`view_url`). Ponowne wywołanie zwróci tę samą fakturę. Jeśli wystawianie trwa (409 `CONFLICT`), spróbuj później. Jeśli brakuje dostawcy (503 `SERVICE_UNAVAILABLE`), skonfiguruj go w panelu. Użyj `invoice-issued` tylko wtedy, gdy fakturę za przelew wystawiono poza Sellf i zamówienie ma nie wygasnąć.

`GET /payments` i `GET /payments/{id}` zwracają też `subscription_id` (identyfikator subskrypcji w Sellf, do której należy zamówienie, w innym wypadku `null`), `cancel_note` (powód podany przez administratora przy anulowaniu zamówienia na przelew, w innym wypadku `null`) i `provider_payment_ref` (numer płatności u operatora płatności, np. identyfikator transakcji Tpay zamówienia przeniesionego z poprzedniego sklepu, w innym wypadku `null`; widoczny też w szczegółach zamówienia w panelu).

## Zakresy szablonów

Szablony witryny używają `templates:read`, `templates:write` (szkice i dodanie klucza szablonu) oraz `templates:activate` (publikacja, przywracanie i od 2026.12.6 podmiana klucza szablonu, który teraz działa; bez tego zakresu odpowiedź to `403`).

## Licencje (Pro)

Pole `tier` w liście i szczegółach licencji pochodzi z zapisanego tokenu wystawionej licencji. Zachowuje wartość z chwili wystawienia także po zmianie poziomu produktu lub jego trwałym usunięciu; brak poziomu w licencji daje `null`. Lista nie zwraca tokenów. W szczegółach licencji pole `token` ma wartość `null`, jeśli klucz nie ma uprawnienia `users:read` ani `payments:read`.

Klucz API z uprawnieniem `licenses:write` wydaje licencję przez `POST /api/v1/licenses`
(`{ productId, email, domain?, customFieldValues?, sendEmail? = true, locale? }`) i odwołuje ją
przez `DELETE /api/v1/licenses/{id}`. Klucz licencji niesie numer zamówienia, a nie pojedynczą licencję, więc cofnięcie jednej licencji cofa **wszystkie licencje tego zamówienia** (także dodatki order bump i składniki płatnego pakietu; w darmowym pakiecie odebranym od 2026.12.7 każdy składnik to osobne zamówienie); odpowiedź wymienia zmienione identyfikatory w `revokedLicenses`, a każda licencja ma własne `license.revoked` i wpis w dzienniku. `domain` działa tylko wtedy, gdy produkt ma pole
**Domena licencji**; bez tego pola Sellf je pomija i licencja nie ma domeny. `licenses:read` daje listę `GET /api/v1/licenses`
(filtry `product_id`, `email`, `status`, `source`, bez tokenów) i pojedynczą licencję
`GET /api/v1/licenses/{id}`; e-mail, zamówienie i token wymagają też `users:read` albo `payments:read`. Wydanie wysyła `license.issued` i, o ile nie podasz `sendEmail: false`,
mail do kupującego z kluczem i linkiem do produktu.
Odpowiedź zawiera `emailSent` i `emailPending`. `emailPending: true` oznacza, że licencja jest
wydana, a dostawca poczty chwilowo odmówił wysyłki (np. limit Supabase Auth na odbiorcę). Sellf
ponowi ją automatycznie, więc nie wydawaj licencji drugi raz.

Skrypt `admin-panel/scripts/issue-license.ts` wydaje licencję przez to API (`SELLF_URL`,
`SELLF_API_KEY`). Tryb `--offline` podpisuje lokalnie kluczem prywatnym sprzedawcy w tym samym
formacie, ale takiej licencji nie ma w Sellfie: nie da się jej odwołać, nie idzie webhook ani mail.
Licencje samego Sellfa wydaje w ten sam sposób instancja TSA, osobny generator nie istnieje.


## Zgłoszenia PlayerStack

[Formularze potwierdzane mailem i zgoda marketingowa](/pl/playerstack-leads/).

## Licencja przy nadaniu dostępu

`GET /users` sortuje po `created_at` (domyślnie), `email`, `last_sign_in_at`, `total_products`, `total_value` albo `last_access_granted_at`. Każdy użytkownik w odpowiedzi ma `email` i `last_sign_in_at` niezależnie od sortowania (od 2026.12.7; wcześniej sortowanie po jednym z tych dwóch pól usuwało je z odpowiedzi).

`POST /users/{id}/access` przyjmuje `issue_license` (domyślnie `true`) oraz opcjonalne `license: { domain, customFieldValues, locale }`. Produkt z włączonym wystawianiem licencji używa własnego poziomu i czasu ważności; przy dostępie z datą końca (`access_duration_days` lub `access_expires_at`) licencja wygasa najpóźniej razem z dostępem. Klucz trafia mailem do klienta; odpowiedź zawiera `license: { id, status, email_sent, email_pending, email_retry_at, email_pending_reason }`. `email_pending: true` oznacza, że dostęp i klucz są zapisane, a mail czeka w kolejce; Sellf wyśle go sam o `email_retry_at`. `email_pending_reason` to `address_limit`, gdy adres dostał już dzienny limit maili logowania od sklepu (mail czeka, aż limit się odnowi), albo `delivery_retry`, gdy poczta chwilowo odmówiła wysyłki. `false` nadaje sam dostęp. Pakiet wydaje własną licencję, bez kaskady na składniki. Nadanie pakietu nadaje też każdy jego składnik; tak samo działa **Nadaj dostęp** w panelu (od 2026.12.4; wcześniej nadawany był tylko sam pakiet). Gdy dostęp do pakietu nie ma terminu, każdy składnik dostaje własny okres dostępu, jak przy zakupie. Gdy ma termin, składnik kończy się razem z pakietem albo wcześniej, jeśli jego własny okres jest krótszy; dostęp, który kupujący już ma do składnika, nigdy się nie skraca. Odebranie dostępu do pakietu zabiera to, co dało to nadanie: składnik, który kupujący ma też z innego źródła (zamówienie, subskrypcja, inny pakiet, osobne nadanie albo darmowe odebranie sprzed nadania pakietu), zostaje z tamtym terminem. Dopóki składnik daje pakiet, sklep traktuje go jak produkt, który kupujący już ma: darmowe odebranie albo kupon niczego nie dodają, kupon zostaje niewykorzystany, a odebranie pakietu nadal zabiera składnik. Żeby kupujący go zachował, nadaj składnik osobno. Darmowe odebranie w trakcie pakietu, w sklepie albo bezpośrednim wywołaniem funkcji bazy `grant_free_product_access` z sesją kupującego, zapisuje się jako osobne źródło. Dotyczy to tylko składnika, który można teraz odebrać za darmo (produkt jednorazowy w oknie dostępności), i tylko bez kuponu; odebranie poza oknem, składnika, który nie jest produktem jednorazowym, albo z kuponem nic nie dodaje (kupon zostaje niewykorzystany). Gdy subskrypcja kupującego na składnik kończy się przed terminem pakietu, kupujący zachowuje składnik do końca pakietu. Składnika sprzedawanego jako subskrypcja nie da się odebrać za darmo (darmowe odebranie istnieje tylko dla produktów jednorazowych), więc kupujący ma go dzięki pakietowi albo własnej subskrypcji. Zmiana końca dostępu do pakietu przenosi się na te składniki tak samo. Zwrot pieniędzy nigdy nie skraca dostępu nadanego ręcznie. Składniki to te, które pakiet miał w chwili nadania. Odpowiedź `201` wymienia składniki, których nie udało się nadać, w `failed_components` (`[{ "product_id", "name" }]`, puste, gdy nadały się wszystkie): nadaj je ręcznie. Gdy przy darmowym odebraniu pakietu któregoś składnika nie udało się nadać, Sellf zapisuje błąd w dzienniku działań administratora (`bundle_component_grant_failure`); nadaj ten składnik ręcznie. Ponowne odebranie darmowego pakietu, w sklepie albo bezpośrednim wywołaniem `grant_free_product_access`, dodaje brakujące składniki, do 20 razy na godzinę (powyżej jest odrzucane). Dzieje się tak tylko wtedy, gdy sam pakiet można teraz odebrać za darmo (produkt jednorazowy w oknie dostępności i nadal darmowy); poza oknem, z kuponem częściowym albo gdy pakiet stał się płatny, ponowne odebranie nic nie dodaje. Ponowne nadanie produktu, który użytkownik już ma, tylko ponawia oczekującą licencję, z jednym wyjątkiem: gdy licencję z tego nadania cofnięto ręcznie, ponowne nadanie ustawia podany koniec dostępu i wydaje nową licencję (nowe `license.order`, więc cofnięty klucz zostaje na liście cofniętych). `PATCH /users/{id}/access/{accessId}` przyjmuje `extend_days` (dni dodawane do obecnego końca, a gdy dostęp już się skończył, do chwili obecnej; 1–3650), `access_expires_at` albo `access_duration_days` (okres liczony od teraz, 1–3650); koniec dostępu dalej niż za dziesięć lat kończy się odpowiedzią `400` (ten sam limit co przy nadawaniu dostępu), a po dodaniu dni lub ustawieniu `access_expires_at` zwracane `duration_days` to pełne dni od ostatniego nadania lub odnowienia do nowego końca albo `null`, gdy to więcej niż 3650 dni (od 2026.12.2; wcześniej zostawała dawna wartość). Nadanie dostępu z datą końca zapisuje `duration_days` tak samo. Zmiana końca takiego nadania przez `PATCH /users/{id}/access/{accessId}` utrzymuje licencję kończącą się razem z dostępem: późniejszy koniec podpisuje licencję na nowo i emituje `license.updated` z nowym `licenseKey`; wcześniejszy koniec odwołuje starą licencję (jej klucz trafia na listę cofniętych) i wydaje nową z krótszym terminem (`license.revoked` oraz `license.issued` z nowym `licenseKey`), a kupujący dostaje nowy klucz mailem. Gdy licencję trzeba podpisać, a sprzedawca nie ma aktywnego klucza podpisu, odpowiedź to `409` z `error.code: "LICENSE_SIGNING_KEY_MISSING"`, a dostęp się nie zmienia. Gdy dwie zmiany końca tego samego dostępu przyjdą w tej samej chwili, odpowiedź na obie przychodzi w kilka sekund: jedna zostaje zapisana, a druga jest nakładana na zapisany stan albo dostaje `409` z `error.code: "CONFLICT"` (odczytaj dostęp ponownie i powtórz zmianę). Ponowne przyznanie dostępu po ręcznym cofnięciu licencji (`POST /users/{id}/access`) zmienia koniec dostępu tak samo i może odpowiedzieć tymi samymi dwoma kodami `409`, `LICENSE_SIGNING_KEY_MISSING` i `CONFLICT`, bez żadnej zmiany. Gdy nowej licencji nie da się wystawić (np. brak aktywnego klucza podpisu), odpowiedź to `409` `LICENSE_ISSUANCE_FAILED` z zapisanym `access`; po usunięciu przyczyny powtórz przyznanie.

Wydanie i cofnięcie klucza wymaga dodatkowo `licenses:write`. Bez tego zakresu zmienia się sam dostęp, a `license_warning` wyjaśnia pominięcie licencji. Dotyczy to też `PATCH /users/{id}/access/{accessId}` (od 2026.12.6): klucz bez `licenses:write` zmienia koniec dostępu, a licencja zostaje bez zmian; gdy klucz z tym zakresem zmieniłby licencję, odpowiedź `200` ma `license_warning`. Licencję nadal ogranicza jej ważność z produktu, więc przesunięcie końca dostępu poza nią niczego nie zmienia i nie daje ostrzeżenia. Taka zmiana nie wymaga aktywnego klucza podpisującego. Błąd wystawienia albo mail, którego nie udało się ani wysłać, ani odłożyć do ponowienia, zwraca `LICENSE_ISSUANCE_FAILED` wraz z zapisanym dostępem. Ponowienie POST kontynuuje to samo nadanie i klucz.

`DELETE /users/{id}/access?product_id={uuid}` i `DELETE /users/{id}/access/{accessId}` przyjmują `revoke_license=true|false` (domyślnie `true`). Cofają tylko licencję z tego nadania albo licencję darmowego odbioru tego produktu (od 2026.12.6); klucze z zakupu zostają. `false` świadomie zachowuje klucz. Zwykłe powodzenie to 204; brak zakresu licencji zwraca 200 z `license_warning`.

### Walidacja słowników i analityki

W formularzach kategorii i tagów błędny slug oraz za długa nazwa lub opis wyświetlają komunikat w języku panelu przy polu i przenoszą fokus do pierwszego błędu. Popraw wartość i zapisz ponownie; odmowa nie zmienia zapisanych danych. Walidacja API nadal obowiązuje.

`GET /api/v1/analytics/dashboard` i `/api/v1/analytics/revenue` przyjmują opcjonalny UUID `product_id`; brak lub pusty filtr oznacza wszystkie produkty. Błędny UUID zwraca HTTP 400 z `error.code: INVALID_INPUT` przed odczytem raportu. Raport przychodów odrzuca też nieprawidłowy `period` lub `group_by`, nierozpoznawalne daty oraz początek po końcu zakresu. Poprawne filtry, uwierzytelnianie i zakresy uprawnień działają jak dotąd.

Jeden raport przychodu ma najwyżej **3660 pozycji** (dni, tygodni albo miesięcy zależnie od `group_by`, czyli dziesięć lat po dniach). Dłuższy zakres zwraca HTTP 400 `INVALID_INPUT`: wybierz krótszy okres albo `group_by=week|month`.

Nazwa klucza jest wymagana i może mieć najwyżej 100 znaków. Etykiety formularza są powiązane z polami, a błąd nazwy pojawia się przy polu w języku panelu. Edycja zmienia nazwę. Aby zmienić uprawnienia lub limit zapytań, utwórz nowy klucz.

Otwarty formularz klucza zachowuje wpisaną nazwę podczas odświeżania panelu. Otwarcie innego klucza usuwa błąd poprzedniego pola.

Zakresy importu historii: `imports:read` (lista partii importu, raport partii i wyniki pozycji) i `imports:write` (import klientów, zamówień i dostępów z innego sklepu; zakłada konta bez wysyłania maili). Klucze utworzone przed 2026.12.2 zachowują swoje zakresy, więc dawny klucz z pełnym dostępem nie ma uprawnień importu: utwórz nowy klucz z tymi zakresami. Import zakłada konta i dopisuje przychód, dlatego nigdy nie trafia do klucza przypadkiem.

## Import historii

Przenosi zamówienia, klientów i dostępy z innego sklepu do Sellf; cała procedura jest w
[Import historii sprzedaży](/pl/import-history/). Wszystkie kwoty podajesz w najmniejszych jednostkach.

| Metoda | Ścieżka | Zakres | Opis |
|--------|---------|--------|------|
| POST | `/imports` | `imports:write` | Otwiera partię (`source_system`, opcjonalnie `label`) |
| POST | `/imports/{id}/items` | `imports:write` | Importuje do 100 pozycji `customer`, `order` albo `access`; `?dry_run=true` wszystko sprawdza i niczego nie zapisuje |
| GET | `/imports` | `imports:read` | Lista partii, od najnowszej |
| GET | `/imports/{id}` | `imports:read` | Raport partii: wyniki według rodzaju, sumy według waluty, zakres dat, `revert_blockers`; dla cofniętej partii raport z chwili cofnięcia oraz `removed` |
| GET | `/imports/{id}/items` | `imports:read` | Wyniki pozycji (`?outcome=`, `?kind=`) |
| POST | `/imports/{id}/complete` | `imports:write` | Zamyka partię i wysyła jeden webhook `import.completed` |
| POST | `/imports/{id}/revert` | `imports:write` | Usuwa wszystko, co partia utworzyła, albo odpowiada `409` z `details.blockers` |

Zamówienie z importu ma w `GET /payments` i `GET /payments/{id}` pola `source_system`, `source_ref` i `source_gateway`
(poprzedni sklep, numer zamówienia w nim i bramka, która przyjęła płatność, np. `woocommerce`, `4512`, `przelewy24`);
dla zamówień złożonych w Sellf mają wartość `null`. Parametr `search` w `GET /payments` znajduje takie zamówienie także
po numerze z poprzedniego sklepu, wpisanym z `#` albo bez (dokładne dopasowanie, wielkość liter bez znaczenia).

## Integracje (śledzenie i zgody)

`GET /api/v1/integrations` (zakres `integrations:read`) zwraca konfigurację bez sekretów. `PATCH /api/v1/integrations` (zakres `integrations:write`) zmienia tylko przesłane pola. Ustawienie `umami_script_url`, `umami_website_id`, `gtm_container_id`, `gtm_server_container_url`, `facebook_pixel_id`, `ga4_measurement_id`, `google_ads_conversion_id` lub `external_consent` wymaga klucza z pełnym dostępem (inaczej 403).

Obsługiwane pola: `gtm_container_id`, `gtm_server_container_url`, `gtm_ss_enabled`, `ga4_measurement_id`, `google_ads_conversion_id`, `google_ads_conversion_label`, `facebook_pixel_id`, `facebook_capi_token`, `facebook_test_event_code`, `fb_capi_enabled`, `conversion_tracking_mode`, `umami_website_id`, `umami_script_url`, `cookie_consent_enabled`, `consent_logging_enabled`, `consent_provider`, `external_consent`.

`facebook_capi_token` jest tylko do zapisu: trafia do bazy zaszyfrowany, a `GET` podaje `facebook_capi_token_set`. Pominięte pole zachowuje token, `null` go usuwa.

`consent_provider` to `sellf` (wbudowany baner) albo `external` („Baner z Twojej strony”). `external_consent` to jego ustawienia: `adapter` (`auto` albo nazwa systemu), `snippet` (kod banera wklejony jako tekst, zapisywany jako lista skryptów, albo ta lista z odczytu) oraz opcjonalnie `mapping`, `origins` (dodatkowe adresy `https://` potrzebne banerowi; razem z `sgtmOrigins` i `umami.src` TrackStacka najwyżej 10) i `trackstack`. Nieznane pola są odrzucane. Przejście na `external` i zmiana ustawień wymagają Pro (403); powrót na `sellf` jest zawsze dostępny, a działający baner zewnętrzny działa dalej bez Pro. Odpowiedź `PATCH` zawiera `changed_fields` i `detected_consent_adapter`.

### Lista oczekujących

`POST /api/waitlist/signup` przyjmuje `application/json` (inny typ treści dostaje 415). Żądanie zalogowanej osoby bez
pola `email` używa adresu konta i przechodzi tylko ze stron samego sklepu (inaczej 403). Jeden adres przechodzi 5 razy
na dobę z jednej sieci i łącznie 20 razy na dobę (potem 429).

## Uprawnienia kluczy API i eksport CSV

**Limit zapytań.** Każdy klucz ma własny limit (domyślnie 60 żądań na minutę, zakres 1–1000). Osobno wszystkie żądania API
z jednego adresu IP mają wspólny limit **60 na minutę**, niezależnie od tego, których kluczy używają. Po jego przekroczeniu
API odpowiada `429 RATE_LIMITED` z komunikatem „Too many API key verification attempts. Try again in a minute.”
Limit klucza powyżej 60 pomaga więc tylko wtedy, gdy żądania przychodzą z kilku adresów. Większe zadania rozłóż w czasie,
a po odpowiedzi 429 odczekaj minutę.

Klucz powstaje z uprawnieniami, które wybierzesz. W panelu musi być zaznaczone co najmniej jedno; przez API pusta lista `scopes` jest odrzucana kodem 400, a brak pola daje pełny dostęp. Gdy rotacja nie zdoła wyłączyć starego klucza, panel mówi, że nadal działa: unieważnij go na liście.

Przy wąskich kluczach: `GET /products/{id}/deletion-impact` oddaje liczby z `products:write`, a z samym `products:read` tylko `hasHistory`; `GET /products/{id}/offer/config` oddaje `productName` i `productSlug` z `products:read` (albo w sesji panelu).

**Eksporty CSV** (płatności, uczestnicy, lista produktów) zawierają wyłącznie tekst: wartość, która w arkuszu zaczęłaby formułę, także po średniku, tabulatorze lub końcu wiersza w środku, dostaje na początku apostrof.

## Zasady subskrypcji

Wznowić (`POST /api/subscriptions/{id}/resume`) można tylko anulowanie zaplanowane przez kupującego
(`cancel_scheduled_by_buyer` na liście); zakończenie zaplanowane przez sprzedawcę daje **409**. Subskrypcja gościa
pojawia się na liście po pierwszej płatności lub próbie.

- **Jeden okres próbny na produkt i kupującego** (to samo konto, e-mail lub klient Stripe). Wracający kupujący płaci od
  razu, a kasa pokazuje kwotę do zapłaty dziś. Odpowiedź kasy niesie `trialDays` (`null` = bez próby). Próba porzucona
  przed płatnością się nie liczy. O usuniętych kontach nic nie jest zapamiętywane.
- **Płacisz cenę z kasy:** kasa otwarta przed zmianą ceny kończy się na starej cenie.
- **„Zapłać, ile chcesz”:** kwota sięga Twojego minimum i najmniejszej płatności Stripe; nie ma okresu próbnego.
- **`payment_grace_days`** (0–90, domyślnie 14, osobno dla produktu, także istniejących): ile dni po ostatnim opłaconym
  okresie działa dostęp, gdy odnowienie jest `past_due` lub `paused`. `0` kończy dostęp przy odrzuconej płatności.
  Udana płatność przywraca dostęp. Dostęp z innego źródła zostaje.

## Historia szablonów i ofert

Historia szablonu sklepu i oferty każdego produktu trzyma 50 ostatnich zapisów szkicu i resetów. Starsze znikają przy zapisie. Opublikowane wersje, przywrócenia i każda wersja, z której coś przywrócono, zostają, więc wrócisz do każdej wersji, która była publiczna.
