---
title: "Webhooki"
description: "Trwałe dostarczanie zdarzeń Sellf, identyfikatory dostaw i deduplikacja."
---

Sellf wysyła zdarzenia do skonfigurowanych endpointów HTTPS. Każda dostawa jest
zapisywana przed wysłaniem żądania HTTP. Nieudane próby trafiają do kolejki ponowień.


Pełny zwrot płatności za subskrypcję kończy ją od razu. Inne aktywne subskrypcje, osobne zakupy jednorazowe oraz niezależne darmowe nadania i nadania administratora tego samego produktu zachowują swój dostęp. Nowy płatny okres zakończonej subskrypcji wymaga nowego zakupu. Wygrany spór albo zapytanie banku zamknięte bez chargebacku przywraca pierwotne uprawnienie, także gdy gość potwierdził adres email w trakcie sporu.

## Sekret podpisujący

Sellf pokazuje pełny sekret podpisujący tylko raz: w odpowiedzi na utworzenie
endpointu (`POST /api/v1/webhooks`) i w odpowiedzi na rotację sekretu. Od razu
skopiuj go do magazynu sekretów odbiornika. Panel pokazuje go w oknie z przyciskiem
**Kopiuj**; po zamknięciu okna wartość znika.

Każdy inny odczyt zwraca sekret w skrócie: prefiks i 4 ostatnie znaki, np.
`"secret": "whsec_…a1b2"`. Dotyczy to `GET /api/v1/webhooks`,
`GET /api/v1/webhooks/{id}`, odpowiedzi na `PATCH`, listy i formularza edycji
webhooka w panelu oraz narzędzi MCP. Skrót pozwala sprawdzić, którego sekretu używa
odbiornik, bez ujawniania wartości, którą da się podpisać fałszywą dostawę. Dostawy,
ponowienia i wysyłki testowe nadal są podpisywane pełnym sekretem. Jeśli nie
zapisałeś sekretu, wykonaj rotację i zapisz nową pełną wartość.

Gdy `PATCH /api/v1/webhooks/{id}` nie może odczytać webhooka po zmianie, odpowiada
`500` (albo `404`, gdy webhook w tym czasie usunięto) zamiast `200` bez części pól
(od 2026.12.7). Po `500` zmiana może być już zapisana: odczytaj webhook, żeby to
sprawdzić.

Sellf przechowuje każdy sekret podpisujący zaszyfrowany kluczem `APP_ENCRYPTION_KEY`
instancji, więc kopia zapasowa ani kopia bazy nie zawiera wartości, którą da się
podpisać dostawę. Sekrety zapisane przez wersje sprzed 2026.12.2 są szyfrowane przy
pierwszym uruchomieniu po aktualizacji i zachowują wartość: odbiorniki nie wymagają
zmian. Jawny sekret wpisany później bezpośrednio do bazy zostaje zaszyfrowany w ciągu
ok. 30 sekund. Przechowuj `APP_ENCRYPTION_KEY` razem z kopiami bazy. Jeśli odtworzona baza
działa z innym kluczem, dostawy kończą się błędem `Signing secret decryption failed`,
dopóki nie wykonasz rotacji sekretu każdego endpointu.

Jeśli cofniesz Sellf do 2026.12.1 na bazie zaktualizowanej już do 2026.12.2,
istniejące endpointy nadal dostarczają webhooki, ale utworzenie nowego endpointu
kończy się błędem do czasu ponownej aktualizacji do 2026.12.2.

## Rotacja sekretu podpisującego

W **Webhooki → Edytuj** wybierz **Wygeneruj nowy sekret** i potwierdź. Możesz też
wywołać `POST /api/v1/webhooks/{id}/rotate-secret` z sesją administratora lub kluczem
API z uprawnieniem `webhooks:write`. Treść żądania nie jest wymagana. Odpowiedź po
sukcesie: `{ "data": { "id": "…", "secret": "whsec_…" } }`.

Zmiana i wpis audytu są zatwierdzane atomowo. Nowy sekret jest szyfrowany w bazie
i zwracany w całości tylko w tej odpowiedzi; panel pokazuje go do zamknięcia okna
edycji. Skopiuj go teraz do magazynu sekretów odbiornika. Późniejsze odczyty zwracają
go w skrócie (`whsec_…a1b2`). Jeśli go utracisz, wykonaj kolejną rotację.

**Stary sekret jest unieważniany natychmiast, bez okresu przejściowego.** Uzgodnij
zmianę z odbiornikiem i natychmiast podmień jego sekret weryfikacyjny. W trakcie
zmiany dostawy mogą się nie powieść. Żądania już w drodze mogą nadal mieć poprzedni
podpis; dostawy pobierane po zmianie, także ponowienia i wysyłki testowe, używają
aktualnego sekretu. Rotacja nie zmienia podpisu już wysłanego żądania HTTP. Po
aktualizacji odbiornika wyślij test i w razie potrzeby ponów nieudane dostawy.
Identyfikatory i payloady dostaw pozostają bez zmian: nadal deduplikuj po `id`.

Jeśli odpowiedź zaginie po zatwierdzeniu operacji, stary sekret i tak przestaje
działać. Wygeneruj kolejny sekret i zainstaluj wartość z nowej odpowiedzi. Nie
ponawiaj żądań rotacji automatycznie: każde udane wywołanie ponownie zmienia sekret.

## Identyfikator dostawy

```json
{
  "id": "5cb0a355-840e-4d73-8ab9-34137a763c39",
  "event": "purchase.completed",
  "timestamp": "2026-10-02T12:34:56.789Z",
  "data": {}
}
```

Nagłówek `X-Sellf-Delivery-Id` zawiera ten sam UUID co pole `id` na najwyższym
poziomie payloadu. Każdy endpoint otrzymuje własny identyfikator dostawy.
Automatyczne oraz ręczne ponowienia używają tego samego identyfikatora i zapisanych
danych zdarzenia. Personalizacja payloadu nie może zmienić ani usunąć pola `id`.
To dodatkowe pole koperty: `event`, `timestamp`, `data` oraz format podpisu pozostają
bez zmian.

**Deduplikuj po tym identyfikatorze (deduplicate on this id).** Sellf stosuje
semantykę „co najmniej raz”: po timeoutcie lub przerwaniu działania nadawcy ten sam
webhook może dotrzeć ponownie, nawet jeśli odbiorca obsłużył wcześniejsze żądanie.

1. Sprawdź `X-Sellf-Signature` na oryginalnej treści żądania.
2. Sprawdź zgodność `X-Sellf-Delivery-Id` z podpisanym polem `id`.
3. Zapisz identyfikator i wynik obsługi w jednej transakcji bazy odbiorcy.
4. Dla wcześniej obsłużonego identyfikatora zwróć 2xx bez ponownego wysyłania e-maila
   lub powtarzania innych czynności.

Nagłówki `X-Sellf-Event` i `X-Sellf-Signature` nadal obowiązują. Podpis ma postać
`t=<sekundy_unix>,v1=<HMAC-SHA256>` i obejmuje `<t>.<oryginalna_treść>`, w tym pole
`id`. Przy ponowieniu podpis jest obliczany ponownie. Pole `timestamp` w zapisanym
payloadzie pozostaje stałe.

Dostarczenie wysyła nagłówek `User-Agent: Sellf-Webhooks/<wersja>` (od 2026.12.2; własny nagłówek `User-Agent` go zastępuje). Przekierowania nie są śledzone: endpoint odpowiadający `3xx` kończy dostarczenie komunikatem, że odpowiedział przekierowaniem; zapisz docelowy adres URL. Inne błędy transportu (DNS, odmowa lub zamknięcie połączenia, certyfikat TLS, przekroczenie czasu) są nazywane tak samo, także dla zdarzeń z danymi kupującego.

## Darmowe pakiety

Gdy kupujący odbierze pakiet za 0 zł lub użyje kuponu 100%, zdarzenie `lead.captured` zawiera
w `data.licenses[]` wszystkie wydane klucze, w tym klucz samego pakietu, jeśli jest włączony.
Każdy wpis ma te same pola co w `purchase.completed` (`productId`, `token`, `kid`, `jwksUrl`, `expiresAt`).
Jeśli Sellf nie wydał żadnego klucza, pomija tablicę. Pole `data.license` nadal dotyczy wyłącznie
odebranego produktu. Gdy klucze mają tylko składniki, tego pola nie ma. Pojedynczy darmowy
produkt nadal korzysta tylko z `data.license`.

## Kto wystawia dokument?

**Własną fakturę wystawiaj tylko, gdy `documentIssuer` = `shop`.** W zdarzeniu `purchase.completed`
odczytaj poniższe pola z `order`, a w `refund.issued`, `refund.updated`, `dispute.created` i
`dispute.closed` z `payment`.

| Pole | Zwykła sprzedaż | Managed Payments |
| --- | --- | --- |
| `salesMode` | `direct` (także starsze zamówienia) | `managed` |
| `documentIssuer` | `shop` | `link` |
| `taxLiability` | `null` | `stripe`, `shop` albo `review` |
| `presentmentAmount` | `null` | Kwota kupującego w najmniejszych jednostkach waluty albo `null` |
| `presentmentCurrency` | `null` | Waluta kupującego albo `null` |

Gdy `salesMode` ma wartość `managed`, sprzedawcą jest Stripe pod marką Link, również gdy podatek rozlicza sklep.
Zamówienie za 500 zł zachowuje `amount: 50000` i `currency: "PLN"`, nawet gdy kupujący zapłacił
98,36 GBP (`presentmentAmount: 9836`, `presentmentCurrency: "GBP"`). Kwotę pojedynczego zwrotu
odczytaj z `refund.amount`.

### Pola przeliczenia waluty

`order` w `purchase.completed` oraz `payment` w zdarzeniach zwrotów i sporów mają poniższe pola. Gdy kupujący zapłacił w walucie produktu, wynoszą `null`. `amount`, `grossTotal`, `netTotal`, `taxTotal` i `refund.amount` to nadal kwoty obciążenia w walucie zapłaty.

| Pole | Przykład | Znaczenie |
|---|---|---|
| `baseAmount` | `10004` | Wartość zamówienia w walucie produktu (najmniejsze jednostki) po kursie zamówienia, przed zwrotami |
| `baseCurrency` | `"PLN"` | Waluta produktu |
| `exchangeRate` | `"0.2298162"` | Ile jednostek waluty zapłaty to 1 jednostka `baseCurrency`, z marżą |
| `exchangeRateMid` | `"0.22531"` | Kurs bez marży |
| `exchangeMarginBps` | `200` | Marża w punktach bazowych |
| `exchangeRateSource` | `"ecb"` | `ecb`, `exchangerate-api`, `fixer` albo `fixed` |
| `exchangeRateAt` | `"2026-12-18T15:00:00.000Z"` | Data kursu |

Automatyzacja, która sumuje przychód w walucie produktu, czyta `baseAmount` (a gdy jest `null`, `amount`). Udział zwrotu to `baseAmount × refund.totalRefunded / amount`, zaokrąglone.

## Zakupy i subskrypcje

Przy zakupie ze Stripe Tax na stronie produktu webhook `purchase.completed`
przekazuje ostrzeżenie w polu `data.order.taxMismatch` dla zakupu jednorazowego,
a `invoice.paid` w polu `data.invoice.taxMismatch` dla pierwszej faktury nowego
abonamentu. Pole pojawia się tylko wtedy, gdy dane z opłaconej sesji różnią
się od przyjętych do obliczenia podatku. Wartość `country` oznacza kraj
nabywcy, `tax_id` numer VAT, a `both` oba pola. Oznacz zamówienie do sprawdzenia.
Zachowaj pobraną kwotę i dostęp kupującego. Odnowienia nie zawierają tego pola.

Każda pozycja `purchase.completed.licenses[]` zawiera `expiresAt`: datę ISO 8601 UTC
albo `null` dla licencji bezterminowej. Odbiorca nie musi dekodować tokenu.

Dla zakupów `purchase.completed` istnieje jedna logiczna dostawa na
zamówienie/zdarzenie/endpoint. Nowy zakup otrzymuje nowy identyfikator dostawy.
Subskrypcje wysyłają `invoice.paid`; każda faktura stanowi osobne zamówienie.
Błąd wystawiania licencji lub przerwana realizacja mogą zostać uzupełnione przez
kolejne zdarzenie lub weryfikację zakupu. Zapis zakończonej transakcji nie oznacza,
że wszystkie dostawy już się zakończyły.

Zamówienie przelewem opłacone kartą ze strony zamówienia (tylko póki czeka na płatność, nigdy po anulowaniu) wysyła `purchase.completed` z
`order.settledVia: "stripe"` i `order.paymentIntentId` Stripe (do uzgodnienia płatności i zwrotu);
przelew zaksięgowany przez sprzedawcę ma `settledVia: "bank_transfer"` i `paymentIntentId: null`.
Zakup kartą też ma `settledVia: "stripe"`. `order.currency` to kod ISO 4217 wielkimi literami (`"PLN"`), tak jak w `refund.issued` i zdarzeniach przelewu.
`customer.firstName` / `lastName` są uzupełniane z kupującego zapisanego w `orderDetails.buyer`.

`purchase.completed` zawiera `attribution`, gdy zamówienie ma zapisane źródło
([Źródła zakupów](/pl/purchase-attribution/)): kanał, ostatni i pierwszy kontakt, urządzenie,
kraj i typ identyfikatora kliknięcia — nigdy sam identyfikator.

Pełny katalog zdarzeń, przykłady danych VAT i licencji oraz konfiguracja ponowień
znajdują się w [dokumentacji webhooków po angielsku](/webhooks/).

## Potwierdzenie zwrotu i opłaconego okresu

Obiekt `invoice` w `purchase.completed` i `invoice.paid` zawiera obok `nip` pola
`taxIdType` (`pl_nip`, `eu_vat`, `other`) i `taxIdCountry`, wyznaczane z kraju firmy;
bez identyfikatora oba mają wartość `null`. Koszyk z profilem zapisuje też w
`orderDetails.buyer` pola `tax_id_type`, `tax_id_country` i, przy włączonym VIES, `tax_id_vies`.

Zwykły koszyk (bez profilu): `invoice` pojawia się, gdy kupujący zaznaczył „Chcę fakturę na firmę”.
`needsInvoice` ma wtedy wartość `true` także bez identyfikatora — organizacja bez NIP albo firma
spoza UE wysyła `nip: null` z nazwą i adresem. Gdy sklep zbiera osobnego odbiorcę faktury
(Ustawienia → Sklep → Odbiorca faktury albo `PATCH /api/v1/settings/checkout`), `invoice.recipient`
zawiera go w zapisanym formacie snake_case (`v`, `differs: true`, `company_name`, `nip`, `address`,
`postal_code`, `city`, `country`, `tax_id_type`, `tax_id_country`); w innym przypadku pola nie ma.
Zmiana jest addytywna: dotychczasowe pola się nie zmieniają.

`invoice.paid` podaje w `vatRate` procent stawki podatkowej Stripe zastosowanej na fakturze. Gdy Stripe
jej nie podaje, stawka wynika z zaokrąglonych `net` i `tax`; przy braku podatku lub kilku jego składnikach
ma wartość `null`.

`invoice.paid` wiąże `data.invoice.stripeInvoiceId` z
`data.subscription.stripeSubscriptionId`, `data.product.id` i `data.customer.userId`.
`data.subscription` zawiera też `status` i `stripeCustomerId`, jak w `subscription.created`.
`invoice.orderId` i `invoice.orderNumber` wskazują zamówienie Sellf przypisane do tej
faktury; `invoice.stripeInvoiceId` pozostaje identyfikatorem Stripe.
Faktura zawiera `amountPaid` (główna jednostka waluty), `currency` i `paidAt`.
`subscription.currentPeriodStart` oraz `subscription.currentPeriodEnd` (ISO 8601 UTC)
pochodzą z konkretnej opłaconej pozycji subskrypcyjnej tej faktury. Jeśli nie ma
jednoznacznej pozycji bez proporcjonalnego rozliczenia z prawidłowym okresem,
pola są pomijane. Odbiorca nie powinien wyliczać opłaconego dostępu z daty dostawy
ani z późniejszej aktualizacji subskrypcji.

`payment.orderNumber` to numer zamówienia Sellf zwracanej płatności (`null`, gdy nie
jest dostępny); `payment.id` pozostaje identyfikatorem transakcji Sellf.

Zwrot **płatności subskrypcji** dodaje `subscription` (`id` subskrypcji Sellf,
`stripeSubscriptionId`, `stripeCustomerId`) i `payment.stripeInvoiceId` (opłacona faktura).
Jego `payment.sessionId` ma wartość `null`: `sessionId` wskazuje tylko sesję Stripe Checkout.
Płatności jednorazowe się nie zmieniają. `refund.vatRate` to stawka zapisana na pozycjach
zamówienia, gdy wszystkie mają tę samą (np. `23`); zamówienie z różnymi stawkami podaje stawkę
uśrednioną, a zamówienie bez pozycji ze stawką (faktury subskrypcji) najprostszą stawkę zgodną
z zaokrąglonymi kwotami, więc `23`, a nie `22.99`.

`refund.source` wskazuje, kto zlecił zwrot: `admin` (panel), `api` (`POST /api/v1/payments/{id}/refund`),
`refund_request` (zatwierdzona prośba kupującego), `duplicate_payment` (Sellf sam zwrócił drugą płatność
za zamówienie już opłacone albo anulowane) albo `stripe_webhook` (zwrot spoza Sellf, np. z panelu
Stripe). Sellf zapisuje zlecającego na zwrocie w Stripe, więc źródło jest poprawne także wtedy, gdy
webhook zwrotu od Stripe zostanie obsłużony pierwszy. Zwrot zlecony przez administratora albo kluczem API ma też
`initiatedByAdminId`, czyli identyfikator konta tego administratora; służy tylko do Twojej ewidencji.

`refund.issued` przekazuje `data.refund.stripeRefundId` i rzeczywisty `status`
Stripe: `pending`, `requires_action`, `succeeded`, `failed` albo `canceled`.
Potwierdzenie pełnego zwrotu wymaga statusu `succeeded`, `isFullRefund: true`
i `totalRefunded >= payment.amount` przy dodatniej kwocie płatności.
Kwoty są w najmniejszych jednostkach waluty. `refund.issued` powstaje dokładnie raz
na ID zwrotu, z pełną kwotą tego zwrotu i rzeczywistym statusem. `refund.method` to `"stripe"`,
`"bank_transfer"` albo `"external"` (zamówienie opłacone poza Sellf, np. z [importu historii](/pl/import-history/):
sprzedawca oddał pieniądze poza Sellf i zapisał zwrot w Sellf; poza tym jak zwrot przelewem): zwrot zamówienia opłaconego przelewem (sprzedawca odsyła pieniądze
i potwierdza to w Sellf) ma `stripeRefundId: null`, identyfikator Sellf `transferRefundId`,
`status: "succeeded"`, `statusVersion: 1` i nie dostaje później `refund.updated`. Przy obu metodach `reason`
to powód wybrany z listy (`duplicate`, `fraudulent`, `requested_by_customer`; zatwierdzona prośba kupującego
wysyła `requested_by_customer`), a własna notatka sprzedawcy zostaje przy zamówieniu i prośbie. Przy zwrocie
w Stripe z powodem `fraudulent` Stripe dopisuje też kartę i e-mail kupującego do listy blokad Radar, dlatego panel
ostrzega przed wyborem tego powodu. Każda późniejsza
zmiana statusu wysyła osobne `refund.updated`: `stripeRefundId`, `previousStatus`,
`status`, `statusVersion`, pełne `amount`, `currency`, `totalRefunded`, `isFullRefund`
oraz `payment.statusAfter`. Zmiana statusu nie oznacza kolejnej korekty faktury;
dane VAT dotyczą `refund.issued`. Rejestr zmian i unikalny klucz dostawy na
endpoint/wersję eliminują identyczne potwierdzenia. Odbiorca powinien zachować
najwyższe `statusVersion` dla ID zwrotu i pomijać starsze wersje, ponieważ dostawy
i ponowienia mogą nadejść w innej kolejności. Statusy `failed` i `canceled` są
ostateczne, tak jak w Stripe: po nich nie przychodzi już żadne `refund.updated` dla tego
zwrotu, nawet gdy starsze zdarzenia Stripe dotrą z opóźnieniem; `succeeded` może jeszcze
zmienić się na `failed` albo `requires_action`. Gdy pełny zwrot skończy się statusem
`failed` albo `canceled`, Stripe oddaje pieniądze na saldo sprzedawcy, a Sellf oddaje
zamówieniu to, co zwrot zabrał: płatność znów ma status `completed` (`payment.statusAfter`),
kupujący odzyskuje dostęp z pierwotnym terminem (przychodzi `access.granted`), zakup gościa
znów można przypisać do konta, a licencje cofnięte przez ten zwrot wracają (`license.restored`).
Zamówienia subskrypcji zostają anulowane, bo pełny zwrot anulował subskrypcję w Stripe;
**Płatności** opisują to przy zamówieniu (opłacone, subskrypcja anulowana, dostęp odebrany).
**Płatności** pokazują nieudany zwrot przy zamówieniu, a `GET /api/v1/payments` zwraca
`refund.status`. Sellf oddaje zamówienie raz na każdy nieudany zwrot: powtórzone powiadomienie
Stripe zachowuje dostęp albo licencje, które sprzedawca odebrał potem ręcznie. Zatwierdzona
prośba o zwrot, z której powstał nieudany zwrot, wraca raz do `pending` (`refund.requested` ze
`statusBefore: "approved"`) i czeka na ponowną decyzję; inne prośby zamówienia, a także prośby
przy zwrocie zrobionym ręcznie bez prośby, zostają bez zmian. Częściowy zwrot ustawia
`partially_refunded` w DB, API płatności, panelu i payloadzie.
`GET /api/v1/payments/{id}` zwraca `refund.id`, `refund.status` (null, jeśli nie
został zaobserwowany) i łączną kwotę `refund.amount`.

Dla `subscription.canceled` i `subscription.updated` pole `endedAt` oznacza faktyczne
`ended_at` Stripe, a `canceledAt` — moment anulowania lub złożenia takiego żądania.
`endsAt` oznacza termin dostępu: przy anulowaniu bez zwrotu jest to koniec okresu
potwierdzonego pozycją **opłaconej faktury**, również gdy Stripe kończy subskrypcję od razu.
Nieopłacone odnowienie nie przedłuża terminu. Bez potwierdzonego okresu natychmiastowe
anulowanie używa `ended_at` lub `canceled_at`, a zaplanowane podaje null. Aktualizacje
zakończonej subskrypcji lub zaplanowanego anulowania przekazują ten sam termin
w `currentPeriodEnd`. Zwrot kończy dostęp od razu; `endedAt` nadal opisuje moment zakończenia
subskrypcji w Stripe, niezależnie od terminu dostępu.

Pełny zwrot płatności subskrypcji kończy subskrypcję w Sellf także wtedy, gdy Stripe już jej nie ma
(np. została usunięta razem z zegarem testowym), więc Stripe nigdy nie zgłosi jej końca. Od
2026.12.2 Sellf wysyła wtedy sam `subscription.canceled`, jeden raz, z `subscription.reason:
"not_in_stripe"`; `canceledAt`, `endedAt` i `endsAt` to chwila zakończenia w Sellf. Każde inne
`subscription.canceled` pochodzi od Stripe i nie ma pola `reason`.

Od wersji 2026.12.7 niezmienione ilości, identyfikatory cen i daty okresu rozliczeniowego odczytuj z bieżącej subskrypcji. Nie pojawiają się już w `previousAttributes` ani `changedFields`.

`subscription.updated.previousAttributes` zawiera wyłącznie **poprzednie wartości znormalizowanych
pól, które się zmieniły**: `status`, `cancelAtPeriodEnd`, `cancelAt`, `canceledAt`, `endedAt`,
`trialEnd`, `currentPeriodStart`, `currentPeriodEnd`, `quantity`, `stripePriceId` (camelCase, daty
ISO 8601 UTC), a `changedFields` wymienia ich nazwy. Surowe obiekty Stripe (`items`, `plan`, faktury)
nie są przekazywane. Aktualizacja Stripe zmieniająca tylko pola spoza tej listy (np. ostatnią fakturę
albo metodę płatności zaraz po zakupie) nie wysyła `subscription.updated`, więc `changedFields`
zawsze wymienia co najmniej jedno pole.

`subscription.renewal_upcoming` przychodzi **3 dni przed odnowieniem** (`invoice.nextPaymentAttempt`
albo koniec okresu). Stripe zapowiada nadchodzącą fakturę, gdy tylko odnowienie wejdzie w okno konta,
na wielu kontach zaraz po zakupie, również przy 7-dniowej próbie, dlatego Sellf zapisuje zapowiedź
i wysyła ją w terminie. Subskrypcja anulowana, ustawiona na anulowanie z końcem okresu albo już
nieaktywna nie dostaje zapowiedzi. Gdy do odnowienia zostały najwyżej 3 dni, zapowiedź idzie od razu.

Gdy subskrypcja kończy się **bez zwrotu**, istniejący dostęp i licencje jej faktur wygasają
z końcem opłaconego okresu, emitując `access.expired` i `license.expired`. Zmiana terminu
licencji emituje `license.updated`. Wydane tokeny zachowują podpis: odbiorca musi odświeżać
CRL, która uwzględnia zamówienia po upływie terminu z rejestru. Pełny lub częściowy zwrot
po anulowaniu kończy dostęp z tej subskrypcji i odwołuje licencje jej faktur od razu, również gdy zwrot przychodzi później. Tylko licencja zwróconej płatności ma `revocationReason: "refund"`; licencje pozostałych, opłaconych faktur tej subskrypcji kończą się z `subscription_cancelled`. Dostęp kupiony osobno i nadania administratora zostają.
Saldo kredytowe lub oczekujące rozliczenie proporcjonalne samo nie potwierdza zwrotu pieniędzy;
rejestr zwrotów aktualizują webhooki Stripe. Spór nadal zawiesza dostęp od razu.
Subskrypcje zakończone **bez zapłaty** (`unpaid` albo `incomplete_expired`) zachowują
`access.revoked` / `license.revoked` z `revocationReason: "expired"`.

Koniec subskrypcji zabiera tylko to, co dała ta subskrypcja: dostęp z innej trwającej subskrypcji, osobnego zakupu,
zestawu albo od administratora zostaje. Zdarzenia kończące działają na zapisanego kupującego także po zmianie ceny
w Stripe i po usunięciu klienta w Stripe.

Gdy odbierzesz dostęp ręcznie (panel albo API), trwająca subskrypcja już go nie przywraca: odnowienie, anulowanie
i wznowienie zostawiają go odebranym, dopóki nie nadasz dostępu ponownie. Subskrypcja kupiona później działa
normalnie. Sama subskrypcja nadal pobiera opłaty w Stripe. Gdy odbierasz dostęp w panelu, **Usuń** pyta, czy [zakończyć też opłaty](/pl/custom-checkout/#odbieranie-dostępu-subskrybentowi); po odebraniu go przez API anuluj subskrypcję w Stripe, jeśli kupujący ma przestać płacić.

## Spory płatnicze

Podpisane `dispute.created` i `dispute.closed` działają dla wszystkich produktów,
niezależnie od licencji i `license.revoked`. Na istniejącym endpoincie Stripe włącz
`charge.dispute.created` oraz `charge.dispute.closed`; nowe endpointy Sellf zawierają je automatycznie.

`data.dispute` zawiera `stripeDisputeId`, `stripeChargeId`, rzeczywisty `status`
Stripe (m.in. `needs_response`, `won`, `lost`), `reason`, `amount` w najmniejszych
jednostkach, `currency` i `createdAt` (ISO 8601 UTC). `data.payment` zawiera `id`
transakcji Sellf, `orderNumber` (od 2026.12.2), `sessionId`, `paymentIntentId`, `stripeInvoiceId`, `subscriptionId`,
kwotę i walutę zakupu. `data.product.id` i `data.customer.userId` / `email` wiążą
zdarzenie z produktem i klientem. Dla subskrypcji dochodzi `data.subscription.id`
oraz `stripeSubscriptionId`, jeśli jest dostępny.

`accessRevoked` i `accessRestored` opisują wynik zapisanej obsługi sporu.
Otwarcie i przegrany spór zawieszają dostęp dany przez tę płatność. `accessRevoked: true` oznacza
rzeczywiście zawieszone uprawnienie; wartość `false` oznacza, że kupujący zachowuje każdy produkt
zamówienia z innego źródła (na przykład z drugiego opłaconego zamówienia tego samego produktu; zwrócone,
anulowane lub sporne zamówienie z tego samego adresu e-mail się nie liczy), a także wtedy, gdy zamówienie
już przed sporem nie dawało dostępu (było w całości zwrócone albo anulowane). Zapytanie banku
(`warning_needs_response`, `warning_under_review`) zawiesza dostęp tak jak spór; gdy kończy się bez chargebacku, `dispute.closed`
ma `status: "warning_closed"`, pieniądze zostają u Ciebie i dotyczy go wszystko, co niżej opisano dla `won`
(od 2026.12.2; wcześniejsze wersje zostawiały dostęp zawieszony).
`prevented` liczy się jako zamknięty spór przegrany przez Ciebie, a `appeal_needs_response` i
`appeal_under_review` jako spór otwarty. Subskrypcja ze sporną albo w całości zwróconą płatnością nie otwiera nowego
dostępu, także po potwierdzeniu adresu e-mail; wygrany spór go otwiera. Przywrócona licencja anulowanej subskrypcji
kończy się razem z opłaconym okresem.
Zapytanie, które przeszło w chargeback, zostawia dostęp
zawieszony do rozstrzygnięcia chargebacku, także gdy zapytanie zamknęło się już jako `warning_closed`: chargeback
ponownie zawiesza dostęp i licencje i wysyła `dispute.created` albo `dispute.closed` ze swoim stanem
(z polem `dispute.reopenedAt`). Przegrany spór o dodatek do zamówienia kupiony przy opłaconym czasie anulowanej
subskrypcji odbiera tylko okres z tego zamówienia. Po `won` albo `warning_closed` płatność wraca do wcześniejszego
stanu (`completed` lub `partially_refunded`), a uprawnienie wraca z zachowanym terminem.
`accessRestored: true` oznacza rzeczywiście przywrócony dostęp; pełny zwrot,
ręczne usunięcie grantu, upływ terminu lub zakończenie subskrypcji blokują odtworzenie.
Gość odzyskuje oryginalny nieodebrany zakup. Zapisany termin obowiązuje również przy
późniejszym odebraniu, także po zmianie czasu dostępu w produkcie. Ponowienie zdarzenia nie przedłuża terminu.
Jeśli inny spór o tę płatność trwa lub sprzedawca go przegrał, `payment.statusAfter` pozostaje `disputed`, a licencje wstrzymane przez którykolwiek ze sporów wracają dopiero po wygraniu wszystkich.
`licenseRestored` i `restoredLicenses` opisują faktycznie zmienione licencje, z tym samym
tokenem i terminem. Ręczne cofnięcie lub zwrot blokują przywrócenie. Licencje cofnięte
przed wprowadzeniem zapisu pochodzenia nie są przywracane automatycznie. Odbiorca powinien używać flagi
`accessRestored` oraz `payment.statusAfter`, a nie samego wyniku `won` lub `warning_closed`.
`dispute.restoredAccess` wymienia faktycznie przywrócone uprawnienia: `productId`,
`userId` (null dla gościa), `grantedAt` i `expiresAt` (null dla dostępu bezterminowego).
Dla gościa dochodzi `guestPurchaseId`. Odbiorca powinien zastosować tę listę:
ręcznie usunięty grant głównego produktu może pozostać nieobecny, gdy dostęp do dodatku wróci.
Dostęp, który po wygranej otwiera się pierwszy raz, nie jest powrotem: gdy gość potwierdzi konto w trakcie sporu o
płatność za subskrypcję, `dispute.closed` ma `accessRestored: false` i puste `restoredAccess`, a o dostępie
informuje `access.granted`.
Dla subskrypcji kupionej przez gościa, który nie potwierdził konta, źródłem są `subscription.*` i `invoice.paid` (opłaty subskrypcji nie wysyłają `purchase.completed`); zdarzenia `access.*` przychodzą dopiero po potwierdzeniu konta (przejęciu zakupu gościa).

Gość (zakup jeszcze nieodebrany) dostaje te same zdarzenia `access.updated` co zalogowany kupujący, z
`customer.userId: null` i `access.id` = `guestPurchaseId`: zawieszenie (`reason: "stripe_dispute"`,
`revocationReason: "dispute"`, `statusBefore: "active"`, `statusAfter: "revoked"`, od 2026.12.2), raz na spór,
produkt i zakup, tylko dla zakupu w terminie, którego nie podtrzymuje inny nieodebrany zakup, oraz powrót po
wygranej lub zamknięciu zapytania (w obu przypadkach `reason: "dispute_won"`, `statusAfter: "active"`). Oba wskazują zamówienie w `sourceOrder`.
Po pełnym zwrocie za nieodebrany zakup jednorazowy gość traci możliwość jego odebrania bez dodatkowego zdarzenia `access.*`, również po zamknięciu zapytania.

Gdy po nieudanym zwrocie Sellf przywraca aktywność istniejącego dostępu na koncie, wysyła `access.updated` z `access.statusAfter: "active"`. Jeśli odtwarza usunięty wpis, wysyła `access.granted`. Przy zwykłym zakupie `reason: "purchase"` nie oznacza więc nowej sprzedaży. `sourceOrders` zawiera pasujące zamówienia. Jeśli pasuje dokładnie jedno, znajdziesz je też w `sourceOrder`, w przeciwnym razie to pole ma wartość `null`.

## `license.issued` / `license.expired` / `license.updated` — Pro

`license.issued.customer` zawiera `email` oraz `userId` (`null` dla gościa).

`license.issued` przychodzi raz dla każdej licencji zapisanej w Sellfie, niezależnie od
ścieżki: zakup, darmowy produkt, ręczne wydanie w panelu albo `POST /api/v1/licenses`
(`license.issuanceSource`: `purchase`, `manual` lub `api`). `license.expired` przychodzi raz,
gdy aktywna licencja minie `expiresAt` (sprawdzane co 30 sekund w cyklu zdarzeń);
licencja odwołana nie wygasa drugi raz. Licencja, która po wygaśnięciu dostanie nowe
`expiresAt` (np. po przedłużeniu nadanego dostępu), wyśle `license.expired` ponownie,
gdy minie nowy termin. `license.issued` zawiera dodatkowo `licenseKey`,
czyli podpisany klucz do przekazania kupującemu. `license.updated` też zawiera `licenseKey`: klucz ważny w tej chwili. Pozostałe zdarzenia cyklu licencji nie zawierają tokenu.
Nie zapisuj klucza w logach aplikacji. Subskrypcja i wysyłka zdarzeń licencji nadal wymagają Pro.
Opcja `sendEmail` przy ręcznym wydaniu lub wydaniu przez API uwzględnia przełącznik sklepu.
Zobacz [Maile do kupujących](/pl/buyer-emails/) dla zasad wysyłki.

Licencja wydana dla zamówienia z otwartym albo przegranym sporem zapisuje się jako
odwołana przez ten spór: dostajesz `license.issued`, a po nim `license.revoked`
z `dispute.stripeDisputeId`; `purchase.completed.licenses[]` jej nie zawiera. Wygrany
spór albo zamknięte zapytanie ją przywraca (`license.restored`).

W `license.issued` i `license.updated` pole `license.expiresAt` to termin zapisany przy licencji w chwili
wysyłki, razem z `licenseKey`: przedłużenie dostępu przed dostawą daje już nową datę.

`license.updated` informuje o zmianie terminu wygaśnięcia, również przy anulowaniu bez
zwrotu. Pole `license.expiresAt` podaje termin z rejestru, a `licenseKey` klucz ważny w tej chwili.
Przy subskrypcji podpisany token pozostaje ten sam. Licencja wydana z ręcznym nadaniem dostępu
po przesunięciu końca dostępu na później (np. przedłużeniu o kilka dni) dostaje klucz podpisany na nowo z nowym terminem
(to samo zamówienie, data wydania i dane), więc `licenseKey` to nowy klucz do przekazania
kupującemu; poprzedni klucz działa offline do swojego terminu. Przy skróceniu dostępu Sellf wymienia
licencję: stara zostaje odwołana (`license.revoked`, `revocationReason: "manual"`, jej zamówienie trafia
na listę cofniętych, więc stary klucz przestaje działać, gdy weryfikator odświeży CRL), a nowa licencja
z krótszym terminem i kolejnym zamówieniem nadania (`access_<nadanie>.<n>`) przychodzi jako
`license.issued` z nowym `licenseKey`.

## `license.reissued` — Pro

Przychodzi raz dla każdej licencji podpisanej od nowa po tym, jak sprzedawca unieważnił jej klucz
podpisujący i wybrał wysyłkę nowych licencji. Dane jak w `license.updated`, z `licenseKey` (nowy klucz
do przekazania, dokładany przy wysyłce) i `previousKid`, czyli identyfikatorem unieważnionego klucza.
Stary klucz nie przechodzi już weryfikacji. Przy wyłączonych mailach do kupujących przekaż nowy klucz
z tego webhooka.

## `license.revoked` / `license.restored` — Pro

Pełny zwrot, anulowanie zamówienia i chargeback cofają wszystkie licencje zamówienia, także dodatków order bump i składników zestawu. Każda cofnięta licencja ma własne zdarzenie `license.revoked`. Ręczne cofnięcie jednej licencji (panel albo `DELETE /licenses/{id}`) cofa tak samo wszystkie licencje jej zamówienia, bo klucz licencji niesie numer zamówienia, a nie pojedynczą licencję; panel przed potwierdzeniem wymienia produkty. Dotyczy to również quick-pay i przelewów rozliczonych offline. Częściowy zwrot pozostawia licencje aktywne. Podpisane wartości `license.order` i ich hashe w CRL pozostają bez zmian.

Każda rzeczywista zmiana stanu odwołania tworzy trwałe powiadomienie. Powtórzenie
niezmienionego statusu nie dodaje zdarzenia. Subskrypcja i wysyłka obu typów wymagają
funkcji Pro; sam stan licencji zmienia się niezależnie od bieżącego planu sklepu.

Dane obejmują `license.id`, `order`, `email`, `tier`, `domain`, `issuanceSource`,
`issuedAt`, `expiresAt`, `revokedAt`, produkt i `crlUrl`. `license.order` to surowy identyfikator
podpisany w tokenie (płatność `pi_…`, sesja checkoutu, faktura odnowienia `in_…`, ID zamówienia
offline albo `api_…`); `license.orderId` i `license.orderNumber` wskazują zamówienie Sellf (null przy
ręcznym lub API wydaniu bez zamówienia). Pola te mają wszystkie zdarzenia `license.*`.
`revocationReason` (na górze danych i w `license.revocationReason`) mówi, dlaczego licencja przestała
działać: `refund` (pełny zwrot), `dispute`, `manual` (panel albo `DELETE /api/v1/licenses/{id}`),
`order_cancelled` (zamówienie anulowano; od 2026.12.2, wcześniej było `manual`), `subscription_cancelled` lub `expired` (subskrypcja zakończona bez zapłaty); dla aktywnej licencji ma wartość null. Wygaśnięcie to osobne `license.expired`. Przywrócenie dodaje
`license.restoredAt`, a powiązany spór — `dispute.stripeDisputeId`. Token nie jest
wysyłany. Po usunięciu odwołania można używać tego samego tokenu; wygasły pozostaje wygasły.

Po każdym zdarzeniu usuń lokalny cache odpowiedniego zakresu CRL, pobierz aktualną
listę i sprawdź podpis oraz pierwotny termin tokenu. Endpoint CRL zwraca
`Cache-Control: no-store`. Przywrócenie nie przedłuża terminu. Aby licencja pozostała
cofnięta także po wygraniu sporu, wybierz **Pozostaw licencję cofniętą** w ustawieniach
wydanych licencji. Cofnięcia ze starszych wersji nie mają zapisanego powiązania ze
sporem i wymagają osobnej decyzji sprzedawcy.

### Własny kształt payloadu endpointu — Pro

Endpoint może wysyłać tylko wybrane sekcje `data` i dodawać własne pola najwyższego poziomu.

- **Wybór pól** (`payload_field_selection`) to lista kluczy najwyższego poziomu w `data`, na przykład
  `["customer", "order"]` dla `purchase.completed` albo `["payment", "refund"]` dla `refund.issued`.
  `null` wysyła całe `data`. Każde zdarzenie zachowuje te z wymienionych kluczy, które ma. Zapis
  odrzuca pustą listę i nazwy, które nie są kluczem najwyższego poziomu żadnego zdarzenia (np.
  `customer.email`), odpowiedzią `400 INVALID_INPUT` z `details.payload_field_selection`. W panelu pola
  wyboru pokazują sekcje zdarzeń endpointu; odznaczenie jednej zostawia sekcje pozostałych zdarzeń.
- **Dodatkowe pola** (`custom_payload_fields`) trafiają obok `id`, `event`, `timestamp` i `data`
  i nie mogą ich zastąpić. Wartości tekstowe mogą zawierać podstawienia: `{{email}}`, `{{first_name}}`,
  `{{last_name}}`, `{{amount}}` (jednostki najmniejsze), `{{amount_major}}`, `{{currency}}`,
  `{{product_name}}`, `{{product_slug}}`, `{{order_id}}` i `{{custom_<id>}}`. W `refund.issued`
  i zdarzeniach sporów dane zamówienia pochodzą z `data.payment` (`{{order_id}}` to ID płatności,
  `{{amount}}` i `{{currency}}` to zapłacona kwota). Ścieżka z kropkami czyta tekst lub liczbę wprost
  z `data`, na przykład `{{refund.amount}}` albo `{{customer.locale}}`. Podstawienie bez wartości daje
  pusty tekst.

Limity dodatkowych pól, sprawdzane przy ich zapisie: obiekt JSON do **16 KB**, **50 pól**, **5 poziomów** zagnieżdżenia i **100** wystąpień `{{…}}`. Błąd mówi, który limit przekroczono. Wcześniej zapisane endpointy działają dalej, a zmiana innych ich ustawień nie sprawdza pól ponownie.

## Szablony n8n

Gotowe workflowy z katalogu `n8n/` przyjmują dostawę tylko z sekretem Twojego endpointu i wykonują każdą dostawę raz, więc ponowienie lub Replay z Sellfa nic w nich nie zrobi. Gdy krok w n8n się nie uda, otwórz nieudany bieg w n8n i kliknij **Retry**; **Retry** wysyła ponownie odrzucone żądanie faktury. Fakturę przyjętą bez wystawienia albo z błędnymi danymi kupującego wystaw w programie księgowym. Klucze API trafiają do poświadczeń n8n Header Auth. Aby te zasady działały w zaimportowanym wcześniej workflow, zaimportuj szablon ponownie (n8n 1.64.0 lub nowszy); `n8n/README.md` wymienia ustawienia do uzupełnienia.

## Automatyczne ponowienia

Sellf zapisuje dostawę przed pierwszą próbą i wysyła ją od razu. Dotyczy to również
przycisku **Wyślij test**: test ma jedną próbę, bez automatycznych ponowień.
Historia dostaw domyślnie pokazuje wszystkie statusy. Filtr nieudanych dostaw
obejmuje również oczekujące ponowienia i dostawy po wyczerpaniu prób.

Po błędzie (sieć, odpowiedź inna niż 2xx, blokada adresu) Sellf czeka coraz dłużej:

| Próba | Przerwa przed następną |
|------:|-----------------------:|
| 1 → 2 |                  1 min |
| 2 → 3 |                  5 min |
| 3 → 4 |                 30 min |
| 4 → 5 |                    2 h |

Po 5. nieudanej próbie dostawa jest trwale nieudana (`permanently_failed`) i czeka na ręczne **Replay**.

Ponowienia nieudanych lub przerwanych zwykłych dostaw wymagają osobnego zadania
uruchamianego co minutę. Samo uruchomienie aplikacji przez PM2 go nie ustawia.
Ustaw `SELLF_URL` i `CRON_SECRET` w środowisku harmonogramu, a następnie dodaj:

```cron
* * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" "$SELLF_URL/api/cron?job=webhook-deliveries-retry" > /dev/null
```

To osobne zadanie od `affiliate-sync`. Kontroluj błędy wywołań w logach
harmonogramu. Brak harmonogramu wstrzymuje ponowienia, ale nie pierwszą próbę
ani zapis logów. Ręczne ponowienie starej dostawy o statusie `failed` aktualizuje
ten sam wpis, zachowując identyfikator dostawy.

Strona **Dostawy webhooków** otwiera listę dostaw trwale nieudanych. Wybierz status i użyj przycisków **Następna strona** lub **Poprzednia strona**. Lista pokazuje do 50 wpisów na stronę, od najnowszego według czasu utworzenia. Zmiana filtra statusu przywraca pierwszą stronę.

### Zdarzenia porzucone przed wysyłką

Zmiany zamówień, dostępów, licencji i katalogu najpierw trafiają do kolejki zdarzeń
biznesowych, a dopiero z niej do kolejki dostaw webhooków. Jeśli nie uda się samo
przekazanie (np. zmiana z niepełnymi danymi, z której nie da się zbudować treści
webhooka), zdarzenie czeka między próbami 1, 5, 15, 30, 60, 120 i 240 minut, a po
**8. próbie zostaje porzucone** (po ok. 8 godzinach). Nowe zdarzenia nie czekają za
tymi, które odczekują przerwę. Porzucone zdarzenia widać na górze stron
`/dashboard/webhooks` i `/dashboard/webhooks/deliveries`, z ostatnim błędem i przyciskiem
**Ponów**, który daje zdarzeniu nowe próby i ustawia je w kolejce na najbliższy przebieg.
API: `GET /api/v1/webhooks/events?status=abandoned` (`webhooks:read`, bez treści
zdarzenia) i `POST /api/v1/webhooks/events/{id}/retry` (sesja administratora w panelu; `409`, jeśli
zdarzenie nie jest porzucone).

## Wygaśnięcie checkoutu Stripe

Włącz `checkout.session.expired` na endpoincie Stripe wysyłającym zdarzenia do
`/api/webhooks/stripe`, obok zdarzeń zakończenia płatności. Nowe endpointy tworzone
w ustawieniach Sellf mają je automatycznie. Dla istniejącego endpointu dodaj to
zdarzenie w Stripe Dashboard → Workbench → Webhooks → endpoint → Edit events.

Po zmianie koszyka w checkoucie na stronie (liczba sztuk, dodatek, kod rabatowy,
kwota) Sellf aktualizuje otwartą Checkout Session i jej oczekującą transakcję: ten
sam identyfikator sesji, nowe pozycje, kwota, metadane (także w PaymentIntent)
i zapisane pozycje zamówienia, więc `checkout.session.completed` przychodzi dla
tej jednej sesji. Każdy koszyk, który sesja może mieć w Stripe, zostaje zapisany
do czasu płatności, więc płatność rozlicza się według koszyka, który Stripe
faktycznie pobrał, także gdy aktualizacja się nie uda, przekroczy czas albo
zbiegnie z płatnością. Nową sesję Sellf tworzy tylko wtedy, gdy Stripe nie pozwala
zmienić obecnej: inny e-mail, język lub adres powrotu, wydarzenie (miejsca są
zarezerwowane na zamówioną liczbę), płatność już w toku albo nieudana lub niepewna
aktualizacja. Sesji innej instalacji Sellf na tym samym koncie Stripe Sellf nigdy
nie zmienia ani nie wygasza. Po opuszczeniu checkoutu przed potwierdzeniem płatności albo przy
zastąpieniu sesji Sellf wygasza poprzednią Checkout Session i zmienia status jej
oczekującej transakcji na `abandoned`. Powrót przyciskiem „Wstecz” przywraca pierwszy krok; nowa sesja
powstaje dopiero po wybraniu „Przejdź do płatności”. Przekierowanie podczas
potwierdzania płatności zachowuje aktywną sesję. Naturalne wygaśnięcie uruchamia tę samą
zmianę przez zdarzenie Stripe. Zakończone transakcje pozostają bez zmian,
a powtórne zdarzenia można obsłużyć ponownie. Błąd zapisu zwraca HTTP 500, aby
Stripe ponowił dostawę.

Jeśli przeglądarka zamknie stronę przed otrzymaniem odpowiedzi tworzącej sesję,
nie może później wysłać żądania jej zamknięcia — nawet z opcją `keepalive`.
Zdarzenie wygaśnięcia musi być włączone, aby rozliczyć takie próby. Gdy strona
nadal działa, kolejka czeka z zamknięciem na zakończenie tworzenia sesji. Sellf
zachowuje też sesje, których PaymentIntent jest przetwarzany, czeka na pobranie
środków lub dodatkowe działanie klienta albo zakończył się powodzeniem.

## Jedno konto Stripe dla kilku instalacji

Kilka instalacji Sellf (na przykład produkcja, serwer testowy i kopia lokalna)
może korzystać z tego samego konta lub sandboxa Stripe. Stripe wysyła wtedy
każdemu endpointowi zdarzenia wszystkich instalacji. Sellf rozróżnia je znacznikiem:
każda tworzona przez niego Checkout Session, PaymentIntent, subskrypcja i zwrot
ma w `metadata.sellf_instance` stały identyfikator instalacji. To nie jest domena
i nie zawiera danych osobowych.

Po sprawdzeniu podpisu Stripe `/api/webhooks/stripe`:

- zawsze obsługuje zdarzenie z własnym znacznikiem;
- odpowiada HTTP 200 i pomija zdarzenie z każdym innym znacznikiem
  (log: `foreign instance, skipped`), nawet jeśli ta baza ma kopię zamówienia
  albo subskrypcji, której dotyczy. Za własne uznaje tylko obecny znacznik
  i znaczniki wpisane w `SELLF_INSTANCE_ALIASES` (patrz niżej);
- zdarzenie bez znacznika (utworzone przed tą wersją albo ręcznie w Stripe)
  obsługuje jak dotąd, z dwoma wyjątkami: płatność jednorazowa za produkt,
  którego ta baza nie zna, i płatność z linku dla próby, której ta baza nigdy
  nie miała, dostają HTTP 200 i są pomijane (logi:
  `unmarked event for an unknown product, skipped`,
  `unmarked quick pay attempt unknown here, skipped`);
- przy zwrocie albo sporze, którego nie da się dopasować do lokalnej płatności,
  odczytuje znacznik samej płatności w Stripe: płatność innej instalacji dostaje
  200.

Stripe wyłącza endpoint, który długo zwraca błędy, dlatego pominięcia odpowiadają
200, a nie błędem. Chwilowy błąd przy obsłudze własnego zdarzenia albo przy
ustalaniu, czy zdarzenie jest nasze (na przykład niedostępna baza), nadal zwraca
5xx i Stripe ponawia dostawę. Dotyczy to też
`checkout.session.async_payment_succeeded`, czyli zdarzenia kończącego płatności
odroczone.

Jeśli własne opłacone zdarzenie wskazuje produkt usunięty z tej bazy, nie da się
nadać dostępu, a ponawianie nic nie zmieni. Sellf zapisuje wtedy płatność (kwota,
identyfikator płatności Stripe, kupujący, identyfikator produktu) i pokazuje ją
administratorowi w **Płatnościach** jako opłaconą płatność czekającą na decyzję
(zwrot w Stripe albo odtworzenie produktu i ręczne nadanie dostępu), po czym
odpowiada 200. Produkt, który istnieje, ale jest nieaktywny, jest obsługiwany
jak dotąd.

### Skąd się bierze identyfikator

Domyślnie identyfikator pochodzi z bazy (`telemetry_state`), więc przetrwa
restarty i aktualizacje. Zmienna środowiskowa `SELLF_INSTANCE_ID` (od 8 do 64
znaków: litery, cyfry, `_`, `-`) zastępuje to źródło. Wartość w złym formacie
zatrzymuje płatności z błędem, zamiast zgadywać.

**Kopia odtworzona z kopii zapasowej bazy ma ten sam identyfikator bazy co
oryginał.** Są dwa przypadki i każdy załatwia się inaczej.

**Kopia do prób** (próba wydania, lokalna kopia produkcji) z dostępem do tego
samego konta Stripe ma być oddzielną instalacją:

1. Odtwórz kopię bazy.
2. Dopisz `SELLF_INSTANCE_ID=<unikalna wartość, np. proba-2026-11-15>` do
   `.env.local` kopii (albo do środowiska kontenera). **Nie** ustawiaj
   `SELLF_INSTANCE_ALIASES`.
3. Dopiero wtedy uruchom kopię.

Taka kopia nie realizuje płatności oryginału, nawet dla zamówień skopiowanych
z jego bazy, a oryginał pomija zdarzenia kopii. Bez kroku 2 kopia i oryginał
przyjmowałyby nawzajem swoje zdarzenia.

**Przeniesienie instalacji** (nowy serwer albo nowa baza, ta sama instalacja):

- Jeśli przenosisz całą bazę razem z wierszem `telemetry_state` (zwykły zrzut
  i odtworzenie), nic nie musisz robić: identyfikator zostaje ten sam.
- Jeśli identyfikator się zmienił (nowa baza bez tego wiersza albo nowe
  `SELLF_INSTANCE_ID`), wpisz poprzedni znacznik do `SELLF_INSTANCE_ALIASES`.
  Znacznik widać w Stripe, w metadanych dowolnej płatności tej instalacji
  (`sellf_instance`). Można też podać poprzednią wartość `SELLF_INSTANCE_ID`
  albo poprzedni identyfikator z `telemetry_state`. Kilka wartości oddziel
  przecinkami. Dzięki temu otwarte płatności i odnowienia istniejących
  subskrypcji nadal są realizowane. Wartość w złym formacie zatrzymuje płatności
  z błędem.

Nie ustawiaj `SELLF_INSTANCE_ID` na oryginale tylko po to, żeby go odróżnić od
kopii: to zmienia jego identyfikator i bez aliasu pominąłby własne wcześniejsze
płatności i odnowienia.

## Kontrakt zamówienia i dostępu

Każdy `purchase.completed` zawiera `data.order.orderId` (trwały UUID płatności Sellf) i `orderNumber`,
zarówno dla Stripe, jak i przelewu. `sessionId` i `paymentIntentId` pozostają identyfikatorami
operatora; nie zastępują UUID obsługiwanego przez `GET /api/v1/payments/{id}`. Szczegóły płatności
zawierają również operatora, numer zamówienia, termin, instrukcje przelewu, dane zamówienia,
pozycje oraz podsumowanie kuponu i faktury dostępne na liście płatności.

`purchase.completed` oraz `order.placed`, `order.cancelled`, `order.overdue`, `order.abandoned`
mają `data.amountUnit = "minor"`. Wszystkie zdefiniowane kwoty są w najmniejszych jednostkach waluty:
`order.amount/grossTotal/netTotal/taxTotal`, `price/net/tax/gross` produktu, dodatków i składników
pakietu oraz `lines[].unit_price/total_price/discounted_total/net_amount/tax_amount/gross_amount`.
Cena jednostkowa nadal opisuje jedną sztukę; snapshot VAT i suma zamówienia uwzględniają ilość.
Dla PLN/USD mnożnik wynosi 100, a JPY nie ma części ułamkowej. Ilość i procent VAT nie są kwotami.
Te jednostki webhooków różnią się od zapisanych cen pozycji zwracanych przez API płatności v1.

Zamówienie zawsze podaje `taxSnapshotStatus`: `none`, `captured`, `partial`, `unavailable` lub `local`.
Nieznane netto/VAT mają wartość `null`, zamiast zmyślonego zera. `grossTotal` to zapisana kwota
płatności. `vatRate` jest procentem albo `null`; `unavailable` nie oznacza zwolnienia z VAT.

Zdarzenia przelewu `order.*` zawierają `access.policy` (`on_placement` albo `after_payment`)
i `access.grants[]`: `productId`, `status`, `grantedAt`, `expiresAt`. Stany to `granted`,
`pending_confirmation`, `pending_payment`, `expired` albo `revoked`. Daty pochodzą z zapisanego dostępu;
dla oczekującego grantu nie zostały jeszcze nadane. `null` końca nadanego dostępu oznacza dostęp bezterminowy.

| Zdarzenie | Dane potrzebne odbiorcy |
|---|---|
| `order.abandoned` | Porzucona oczekująca płatność: ID zamówienia i operatora, stary/nowy stan, klient, kwota i VAT. `customer.email` ma wartość `null`, gdy kupujący nie podał adresu. |
| `seats.held` | Rezerwacja miejsc: ID rezerwacji, zamówienia, produktu, terminu/progu cenowego, data i liczba miejsc. |
| `seats.confirmed` | Potwierdzenie miejsc: te same identyfikatory oraz poprzedni i nowy stan. |
| `seats.released` | Zwolnienie miejsc: te same dane i powód (`order_abandoned`, `order_cancelled`, `payment_refunded`, `hold_expired`, `reservation_released`). |
| `access.granted` | Nadanie dostępu, również darmowego, po zakupie oraz po przejęciu zakupów gościa. |
| `access.updated` | Zmiana zapisanych dat lub źródła dostępu, również ręczne przedłużenie. |
| `access.revoked` | Usunięcie grantu wraz z faktycznym czasem odebrania i `revocationReason`. |
| `access.expired` | Upłynięcie zapisanego końca dostępu: jeden komunikat na grant/datę końca, także po odnowieniu. |

### Nieopłacone zamówienia przelewem: cykl życia

Każde zdarzenie przelewu `order.*` ma w `data.order` dodatkowo: `status`, `payUrl` (podpisany link do strony
zamówienia: stan, dane przelewu, przycisk „Wysłałem przelew”, ważny do `payUrlExpiresAt`), `reservation`
(`timed` — rezerwacja czasowa, `invoice` — faktura wystawiona, czeka na płatność bez wygasania (miejsce z automatyczną fakturą to `timed` do terminu płatności), `none`),
`reminderAt`, `releaseAt`, `invoiceHoldAt`, `transferDeclaredAt`, `transferDeclaredNote`, `cancelReason`,
`cancelReasonText`, `reopenedAt`, a `data.customer.locale` podaje język kupującego (`pl`/`en`). Z tych pól integrator wystawia
u siebie proformę, fakturę lub własny mail (n8n, Listmonk). Każde zdarzenie jest dostarczane raz na zamówienie.

| Zdarzenie | Kiedy | Co odbiorca może zrobić |
|---|---|---|
| `order.placed` | Złożenie zamówienia na przelew. | Potwierdzenie z `payUrl`; `releaseAt` to termin rezerwacji wydarzenia. |
| `order.payment_reminder` | Minął `reminderAt` (domyślnie 24 h) bez wpłaty i bez faktury. | Przypomnienie „zapłać do `releaseAt`” z linkiem. |
| `order.transfer_declared` | Kupujący kliknął „Wysłałem przelew” (raz). | Sprawdzenie wyciągu; `releaseAt` jest już przedłużone (domyślnie o 72 h). Zgłoszenie w chwili terminu rezerwacji lub później go nie przedłuża: `releaseAt` zostaje na terminie (`releaseAt <= transferDeclaredAt`), a zamówienie jest anulowane o czasie. Jeśli w chwili wysłania zdarzenia zamówienie jest już anulowane (cron zdążył je anulować albo zdarzenie wysłało odzyskiwanie), `releaseAt` ma wartość `null` i spóźnienia nie da się odczytać z treści — zgłoszenie dla anulowanego zamówienia traktuj jako spóźnione. |
| `order.invoice_issued` | Dla nieopłaconego zamówienia wystawiono fakturę (w Sellf albo `POST /api/v1/payments/:id/invoice-issued`). | Status „faktura wystawiona, czeka na płatność”. Miejsce na wydarzeniu z automatyczną fakturą: `reservation = timed`, `releaseAt` = termin płatności. W pozostałych przypadkach `reservation = invoice`, `releaseAt = null`, brak wygasania. |
| `order.cancelled` | Anulowanie: `cancelReason = payment_window_expired` (automatycznie po `releaseAt`) albo `admin` z tekstem administratora w `cancelReasonText`. `reservation = none`, `reminderAt`/`releaseAt` mają wartość `null`. `customer.userId` jest taki sam jak w `seats.released`. | Informacja dla kupującego, korekta faktury; `lateTransferPolicy = admin_decision`: kupujący nie może już opłacić zamówienia (`payUrl` pokazuje je jako anulowane), spóźniony przelew może przyjąć tylko administrator. |
| `order.overdue` | Minął termin płatności zamówienia bez rezerwacji czasowej. | Ponaglenie. |
| `order.reopened` | Administrator przyjął przelew, który doszedł po anulowaniu (po cenie z zamówienia, także ponad limit miejsc). | Powiązanie wpłaty: `previousStatus = cancelled`; zaraz po nim `purchase.completed`. |
| `order.participants_updated` | Kupujący uzupełnił listę uczestników po zapłacie (opcja produktu „uzupełnię później”). Wysyłane raz na zamówienie. | `orderDetails.participants.people` zawiera pełną listę (`first_name`, `last_name`, `email`), `orderDetails.quantity.value` liczbę; `purchase.completed` miało pustą listę. |

Rezerwacja czasowa dotyczy wydarzeń i jest ustawiana przez sprzedawcę (Ustawienia → Płatności → Przelew
tradycyjny). Zwykłe produkty nie wygasają. Zaplanuj `/api/cron?job=transfer-reservations` co 5 minut.

Zdarzenie dostępu podaje `customer`, `product`, `access.id`, `grantedAt`, `expiresAt`,
`statusBefore/statusAfter`, `reason` i `actor` (`user`, `api_key` albo `system`; dla systemu ID jest null).
`access.granted` i `access.updated` podają też `grantSource`: skąd pochodzi dostęp, zapisane raz przy
nadaniu (`purchase`, `bundle`, `bank_transfer`, `subscription`, `free`, `manual` albo `unknown` dla nadań
starszych niż to pole). Używaj `grantSource` zamiast `reason`: `reason` zostaje bez zmian dla istniejących
integracji, ale bywa wywnioskowane (np. `free_product` z ceny), więc płatny produkt odebrany z kuponem
100% ma `grantSource: "free"`.
`grantedAt` to pierwsze nadanie tego rekordu dostępu: odnowienie, ponowny zakup i zmiana administratora go nie
zmieniają (przed 2026.12.2 `access.updated` podawało czas ostatniego ponownego nadania). `access.updated` podaje też
`access.updatedAt`, czyli czas zmiany (`null` w pozostałych zdarzeniach dostępu). Pola główne
`accessGrantedAt/accessExpiresAt` zawierają te same daty.
`access.granted` i `access.updated` podają też `accessEndsAt`: zapisany koniec dostępu, a dla
subskrypcji koniec bieżącego opłaconego okresu (null przy dostępie bezterminowym). Subskrypcja wysyła
`access.updated` (`reason: "subscription_renewed"`) **raz na odnowiony okres**; powtórzone zdarzenia
Stripe dla tego samego okresu nie dają kolejnych aktualizacji. Gdy zwrot lub anulowanie przelewu zmienia zachowany dostęp, jedno `access.updated` zawiera końcowy termin i pozostałe powiązanie z subskrypcją lub przelewem; nie ma pośredniego zdarzenia samego odpięcia.
Takie `access.updated` wskazuje w `sourceOrder` zamówienie, które je spowodowało (także gdy dostęp utrzymują inne
zamówienia), i ma `reason: "payment_refunded"` z `revocationReason: "refund"` przy zwrocie albo `reason: "order_cancelled"`
(lub własny powód anulowania, np. `payment_window_expired`) przy anulowaniu przelewu. `access.updated`, które skraca
dostęp z powodu sporu, ma `reason: "stripe_dispute"` i `revocationReason: "dispute"`.
`access.revoked` i `access.expired` (oraz opisane wyżej `access.updated` skracające dostęp po zwrocie lub sporze; przy anulowaniu przelewu go nie ma) podają `revocationReason`: `refund`, `dispute`, `manual`,
`subscription_cancelled` albo `expired` (subskrypcja zakończona bez zapłaty lub naturalny koniec).
`reason` zachowuje dotychczasowe znaczenie (skąd był dostęp: `purchase`, `subscription`…).
`sourceOrders` zawiera powiązane opłacone zamówienia (zrealizowane, częściowo zwrócone, zwrócone albo
sporne), od najnowszego; porzucone i nieopłacone koszyki się tu nie pojawiają. `sourceOrder` jest
wypełnione tylko przy jednym jednoznacznym zamówieniu; język kupującego pochodzi wtedy z niego,
a w innym przypadku z najnowszego zamówienia w `sourceOrders`. Dla składnika pakietu powiązane są zamówienia,
które ten składnik nadały (każde zamówienie zachowuje własną listę składników), więc po zwrocie `access.revoked`
wskazuje zwrócone zamówienie i `revocationReason: "refund"` także po późniejszej zmianie składu pakietu.
Tak samo jest z pakietem kupionym jako dodatek do zamówienia: składnik dodany do pakietu po zakupie
nie wskazuje tego zamówienia.
Ręczne lub niepowiązane granty mogą nie mieć zamówienia. `occurredAt`
opisuje zmianę, a timestamp koperty przygotowanie dostawy. Nie należy wyliczać dostępu ze stanu
płatności ani z chwili odebrania webhooka — służą do tego jawny stan i zapisane daty.

Gdy produkt ma włączone płatne przedłużanie, pełny zwrot za trwający okres może zostawić wcześniejszy, wygasły okres.
Sellf zachowuje wtedy wpis dostępu: dostajesz `access.updated` z `reason: "payment_refunded"` i
`access.statusAfter: "expired"`, bez `access.revoked` i bez `access.expired`. Integracja, która wypisuje klientów,
powinna patrzeć na `statusAfter`, nie tylko na `access.revoked`.

Zmiany są zapisywane transakcyjnie i trafiają do podpisanej kolejki ze stabilnym kluczem.
Ponowienie zachowuje ID dostawy — odbiorca deduplikuje po tym ID. Długotrwały proces produkcyjny
obsługuje zmiany i wygaśnięcia co 30 sekund; build i testy nie uruchamiają tego harmonogramu.
W środowisku serverless trzeba zaplanować uwierzytelniony `/api/cron?job=business-events`.
Dotychczasowe zadanie `access-expired` korzysta z tego samego producenta. Zadanie ponowień dostaw
webhooków nadal powinno być skonfigurowane na wypadek przejściowych błędów HTTP.

Kolejność dostaw pomiędzy workerami i ponowieniami nie jest gwarantowana. Stan grantu aktualizuj według `occurredAt`, pomijając starszą zmianę odebraną później.

Podstawienie `{{order_id}}` preferuje wewnętrzny UUID, gdy jest dostępny; identyfikatory operatora i dotychczasowe klucze dostaw pozostają bez zmian.

### Własne pola darmowego checkoutu

Darmowy checkout waliduje wartości według tych samych definicji produktu co płatny. Przed
wysłaniem linka wartości trafiają do prywatnego kontekstu żądania. Link zawiera losowy UUID,
a nie domenę ani inne odpowiedzi. Po potwierdzeniu kontekst jest powiązany ze zweryfikowanym
adresem klienta i produktem. Pending grant przy innym logowaniu korzysta z tego samego zapisu;
nie zależy od edytowalnego user_metadata ani nie umieszcza odpowiedzi w tokenie uwierzytelnienia.

Dostęp zachowuje `custom_field_values`, a `access.*` i `lead.captured` podają znormalizowany
snapshot jako `customFieldValues`. Zapis trafia do wystawiania licencji, także dla
`_sellf_license_domain`. Ponowne potwierdzenie zachowuje klucz `free_<userId>_<productId>`
i dotychczasowy token licencji. Konteksty oczekujące mają ważność 30 dni; przejęte są czyszczone
po jednym dniu, lecz snapshot w grancie pozostaje.

Ręczne wystawianie również respektuje definicję produktu: pole domeny wymagane musi być
wypełnione, opcjonalne może zostać pominięte, a produkt bez takiego pola otrzymuje token bez
`claims.domain`. Brak wymaganych wartości zwraca HTTP 400 przed podpisaniem.

## Faktury, partnerzy, prośby o zwrot i katalog

Te zdarzenia zapisują się w tej samej transakcji co zmiana (jak zdarzenia dostępu) i idą tą samą
podpisaną kolejką. Każde ma `actor`, `occurredAt` i (poza wypłatami) `product`. Kwoty są w
jednostkach mniejszych (`amountUnit = "minor"`, czyli grosze dla PLN). Ponowione z kolejki zdarzenie
ma ten sam klucz dostawy, więc odbiorca dostaje je raz; mimo to deduplikuj po `id` koperty.

| Zdarzenie | Kiedy | Pola do decyzji odbiorcy |
|---|---|---|
| `invoicing.issued` | Dostawca (Fakturownia) wystawił fakturę sprzedaży. | `invoice.id/number/providerInvoiceId/viewUrl/attempt/paymentSynced`, `order` (ID, numer, kwota, waluta), `customer`. |
| `invoicing.failed` | Próba wystawienia się nie udała. Raz na próbę. | `invoice.attempt`, `invoice.error` (komunikat dostawcy), `invoice.willRetry` (`false` po 5. próbie). |
| `invoicing.corrected` | Wystawioną fakturę oznaczono jako skorygowaną. | `invoice.number`, `statusBefore/statusAfter`, `order`. |
| `commission.accrued` | Partner (kupon) albo współtwórca (stały udział w produkcie) zarobił prowizję od opłaconego zamówienia. | `partner` (memberId, code, displayName, status), `commission.kind` (`referral` = partner przez kupon, `cocreator` = udział współtwórcy), `commission.amount/currency/baseAmount/eligibleAt/paidAt/livemode`, `order`. Jeden zakup może wysłać oba rodzaje; sumują się. |
| `commission.reversed` | Zwrot cofnął (część) prowizji. | `commission.amount` jest ujemne; te same identyfikatory. |
| `payout.reserved` | Właściciel zatwierdził prowizje do wypłaty (rezerwacja). | `payout.id/amount/currency/cutoff/payeeReference/commissionIds`, `partner`. `product` = `null`. |
| `payout.paid` | Wypłatę oznaczono jako zapłaconą. | `payout.bankReference/invoiceReference/bankAmount/paidAt`. |
| `payout.cancelled` | Zarezerwowaną wypłatę anulowano; prowizje wracają do salda. | `payout.statusBefore = "reserved"`. |
| `refund.requested` | Kupujący złożył prośbę o zwrot. | `refundRequest.id/requestedAmount/currency/reason`, `order`, `customer`. |
| `refund.request_approved` / `refund.request_rejected` / `refund.request_cancelled` | Prośbę rozpatrzono albo wycofano. | `refundRequest.statusBefore/statusAfter/adminResponse/processedAt`. Sam zwrot pieniędzy to `refund.issued`. |
| `product.published` / `product.unpublished` | Zmienił się `is_active` albo utworzono/usunięto aktywny produkt. | `product` (id, slug, isActive, availableFrom/Until, productType), `availability.before/after`, `deleted`. |
| `product.price_changed` | Zmieniła się cena, cena promocyjna, koniec promocji, cena cykliczna albo waluta. | `price.before/after`: `price`, `salePrice`, `salePriceUntil`, `recurringPrice`, `currency` w jednostkach mniejszych. |
| `product.sold_out` | Miejsca wstrzymane (niewygasłe) i potwierdzone osiągnęły pojemność terminu wydarzenia. | `session.id/label/startsAt/capacity/taken/remaining`, `reservation`, która go wypełniła. Zwolnione później miejsca zgłasza `seats.released`. |

`actor` to zalogowany administrator (`user`) albo klucz API (`api_key`) przy zmianach z panelu lub API v1, a `system` przy zmianach automatycznych (synchronizacja, zadania cykliczne; działania kupującego zgłaszają `user`). Prośba o zwrot cofnięta do `pending` po nieudanym zwrocie w Stripe, który zatwierdziła, jest ogłaszana ponownie jako `refund.requested` ze `statusBefore = "approved"`.

Gdy Sellf obciążył kupującego w jego walucie (cena przeliczona z waluty sklepu), `commission.*` podaje prowizję w walucie
sklepu, a blok `order` zostaje w walucie, którą zapłacił kupujący. `commission.baseAmount` to kwota netto pozycji
przeliczona po kursie zapisanym w zamówieniu, a nie kwota netto z `order`. Przykład: zakup za 22,99 € przy regule 20 zł
wysyła `commission.amount = 2000`, `commission.currency = "PLN"`, `commission.baseAmount = 8133` (81,33 zł netto) oraz
`order.amount = 2299`, `order.currency = "EUR"`.

Prowizja partnera staje się wypłacalna, gdy minie `eligibleAt`; Sellf nie wysyła osobnego zdarzenia
na ten moment, punktem zatwierdzenia jest `payout.reserved`. Okna publikacji (`availableFrom/Until`)
są w treści, ale sam upływ czasu nie generuje zdarzenia.

## Import historii: `import.completed`

Import historii (zamówienia, klienci i dostępy przeniesione przez API z innego sklepu) nie wysyła
webhooków za to, co importuje: ani `purchase.completed`, ani `access.granted`, ani zdarzeń zamówienia.
Gdy sprzedawca zakończy partię (`POST /api/v1/imports/{id}/complete`), Sellf wysyła za nią **jedno**
`import.completed` do endpointów zapisanych na to zdarzenie. Ponowne zakończenie nic nie wysyła.
Późniejsze cofnięcie partii nie wysyła zdarzenia i nie odwołuje tego. Jeden wyjątek od cichego importu:
konto, które import zakłada dla e-maila z wcześniejszym zakupem gościa w Sellf, przejmuje ten zakup jak
przy każdej rejestracji, więc za ten wcześniejszy zakup wychodzi `access.granted`. Cała procedura: [Import historii sprzedaży](/pl/import-history/).

| Pole | Znaczenie |
|---|---|
| `import.id`, `sourceSystem`, `label` | Partia i sklep, z którego pochodzi. |
| `import.counts.{customer,order,access}` | Wyniki pozycji (`created`, `unchanged`, `conflict`, `invalid`), każda pozycja raz. |
| `import.unidentified` | Odrzucone pozycje bez rozpoznawalnego rodzaju. |
| `import.totals[]` | Zaimportowane zamówienia w każdej walucie: `orders`, `amount` i `refunded` w jednostkach minor. |
| `import.placedFrom`, `import.placedTo` | Zakres dat zamówień ze źródła (`null`, gdy partia nie ma zamówień). |
| `actor` | Administrator, który zakończył partię (klucz API działa w imieniu swojego administratora). `product` to `null`. |

```json
{
  "amountUnit": "minor",
  "actor": { "type": "user", "id": "6f1c…" },
  "occurredAt": "2026-12-17T09:41:12Z",
  "product": null,
  "import": {
    "id": "3a7e…",
    "sourceSystem": "woocommerce",
    "label": "Woo orders 2024–2026",
    "status": "completed",
    "createdAt": "2026-12-17T09:02:44Z",
    "completedAt": "2026-12-17T09:41:12Z",
    "counts": {
      "customer": { "created": 120, "unchanged": 3, "conflict": 0, "invalid": 0 },
      "order": { "created": 310, "unchanged": 0, "conflict": 1, "invalid": 2 },
      "access": { "created": 40, "unchanged": 0, "conflict": 0, "invalid": 0 }
    },
    "unidentified": 0,
    "totals": [{ "currency": "PLN", "orders": 310, "amount": 6169000, "refunded": 39800 }],
    "placedFrom": "2024-01-05T08:00:00Z",
    "placedTo": "2026-12-14T19:30:00Z"
  }
}
```

## Zgłoszenia PlayerStack

[Formularze potwierdzane mailem i zgoda marketingowa](/pl/playerstack-leads/).


### Dane do maili kupujących

Zobacz [Maile do kupujących](/pl/buyer-emails/). Kwoty są w najmniejszych jednostkach waluty.

| Zdarzenie | Dane do zbudowania maila |
| --- | --- |
| `order.placed`, `order.payment_reminder` | `customer.email/locale`, `order.transfer` (odbiorca, konto, bank, tytuł), `order.amount/currency`, `order.paymentDeadline`, `order.payUrl`, terminy rezerwacji i pozycje zamówienia. |
| `order.cancelled` | Identyfikator zamówienia, `order.cancelReason` i `order.cancelReasonText`. |
| `purchase.completed` | Kupujący, produkty, kwota, zamówienie i `order.settledVia`; potwierdzenie płatności Stripe lub przelewu. `customer.locale` i `buyerMail.event_date/event_online_url` odpowiadają danym maila Supabase; adres wydarzenia tylko przy aktywnym dostępie. |
| `order.participants_needed` | Email i język kupującego, produkt (id/nazwa/slug), zamówienie (id/numer/kwota/waluta/status), `orderDetails`, `reminder.stage` (1: po 24 h; 2: dwa dni przed wydarzeniem), `reminder.participantsUrl` (osobisty link). Stały identyfikator dostawy na zamówienie i etap. Standardowe zasady rejestracji webhooków, bez dodatkowej bramki Pro. |
| `license.issued` | `licenseKey`, kupujący, produkt, wariant, ważność i zamówienie. Dotychczasowa bramka Pro pozostaje. |

Link uczestników i klucz licencji przekazuj wyłącznie właściwemu kupującemu. Sprawdzaj podpis webhooka i nie zapisuj tych danych w logach aplikacji. Kolejka szyfruje treść wydania licencji i powiadomienia o uczestnikach kluczem APP_ENCRYPTION_KEY instancji; widok logów pokazuje zaszyfrowany zapis.

### Język kupującego i potwierdzone leady

`data.customer.locale` jest zawsze obecne (`pl` lub `en`) w `purchase.completed`, `license.issued`, `order.placed`, `order.payment_reminder`, `order.cancelled`, `order.participants_needed`, `refund.issued`, `lead.captured`, `waitlist.signup`, `access.expired` oraz zdarzeniach subskrypcji zawierających kupującego. Język pochodzi z danego zamówienia, transakcji, subskrypcji lub leada, a nie z innego zakupu pod tym samym adresem email. Zdarzenie `access.*` nadania bez zamówienia (ręcznego lub przez API) używa języka, w którym wydano jego licencję, więc zgadza się ze zdarzeniami `license.*` tego nadania, a bez licencji języka ostatniego zamówienia lub konta kupującego (od 2026.12.2). Starsze dane bez zapisanego języka korzystają z języka sklepu: `shop_config.custom_settings.default_locale` (`pl` lub `en`, ustawiane przez API konfiguracji sklepu). Przy braku ustawienia obowiązuje domyślny język aplikacji. Żądanie zapisu na listę oczekujących przyjmuje opcjonalne `locale` o tych samych wartościach. Ponowienie dostawy zachowuje pierwotny język. Wybór pól w konfiguracji endpointu może celowo pomijać pola kupującego. Potwierdzenie leada produktu emituje jedno `lead.captured`: identyfikator leada, źródło, zgoda i daty potwierdzenia trafiają do tego samego zdarzenia co szczegóły produktu, daty dostępu, własne pola oraz wydana licencja. Ponowne potwierdzenie tego samego leada zachowuje klucz dostawy. Zapis na samą listę zachowuje pola leada i zgody bez dostępu do produktu.

## Utworzenie, zmiana i usunięcie produktu

Od wersji 2026.12.0 istniejące subskrypcje `product.created`, `product.updated` i
`product.deleted` automatycznie zaczną otrzymywać zdarzenia. Nie trzeba ich konfigurować ponownie.
Zdarzenie zapisuje się w tej samej transakcji co produkt: obejmuje panel, API v1, MCP,
import i duplikowanie. Nieudany lub wycofany zapis nie tworzy zdarzenia.

| Zdarzenie | Kiedy jest wysyłane | Stan produktu |
|---|---|---|
| `product.created` | Utworzono rekord produktu, także nieaktywny szkic. | Publiczne pola po utworzeniu; rewizja 1. |
| `product.updated` | Rzeczywiście zmieniono przynajmniej jedno pole publicznego stanu. | Publiczne pola po zapisie; posortowane `changedFields` używa nazw camelCase z obiektu produktu. |
| `product.deleted` | Usunięto rekord produktu. | Publiczne pola bezpośrednio sprzed usunięcia; kolejna rewizja. |

Jeden zapis wielu pól rekordu produktu tworzy jedno zdarzenie tej rodziny. Zapis bez zmian,
zmiana tylko chronionych treści, identyfikatorów operatora płatności lub dat technicznych
nie tworzy zdarzenia. Dotychczasowe `product.published`, `product.unpublished` i
`product.price_changed` działają osobno. Subskrypcja obu rodzin celowo dostarcza oba rodzaje powiadomień.

Kontrakt jest wspólny dla produktów jednorazowych, subskrypcji, pakietów, wydarzeń,
produktów darmowych i z własną ceną. `productType` ma wartość `one_time` lub `subscription`;
`isBundle`, `eventMode` i `allowCustomPrice` określają pozostałe rodzaje. `price` równe zero
oznacza produkt darmowy. Stan obejmuje rekord produktu: sama edycja powiązań kategorii i tagów,
składników pakietu, terminów wydarzenia lub ofert sklepu nie zmienia tego stanu.

`data.eventId` identyfikuje zapisane zdarzenie niezależnie od endpointu, a `id` koperty —
konkretną dostawę. `data.revision` rośnie przy każdej publicznej zmianie produktu, także
usunięciu. Istniejące produkty zaczynają od rewizji 0 po aktualizacji; historia nie jest
wysyłana wstecz. Odbiorca usuwa duplikaty po `eventId` i porządkuje zmiany po rewizji:
dostawa może zostać ponowiona lub dotrzeć w innej kolejności. Ponowienie zachowuje zapisany
stan, również po zmianie lub usunięciu produktu. Filtr wybranych produktów jest zapisywany
razem ze zdarzeniem i działa po usunięciu produktu; endpoint nadal musi być aktywny i mieć
subskrypcję zdarzenia w chwili wysyłki. `occurredAt` to czas zmiany w bazie, `timestamp`
koperty to czas przekazania do dostawy. `schemaVersion` wynosi 1. `operation` ma wartość
`insert`, `update` lub `delete`; `changedFields` jest puste przy utworzeniu i usunięciu.

Publiczne pola: `id`, `name`, `slug`, `description`, `longDescription`, `icon`, `imageUrl`,
`thumbnailUrl`, `previewVideoUrl`, `features`, `marketingFields`, `price`, `salePrice`,
`salePriceUntil`, `recurringPrice`, `currency`, `productType`, `isBundle`, `eventMode`,
`isActive`, `isListed`, `isFeatured`, `archivedAt`, `availableFrom`, `availableUntil`, `allowCustomPrice`,
`customPriceMin`, `billingInterval`, `billingIntervalCount`, `trialDays`, `priceIncludesVat`,
`vatRate`, `vatExempt`, `isRefundable`, `refundPeriodDays`, `autoGrantDurationDays`,
`allowRepeatPurchase`, `enableWaitlist`, `saleQuantityLimit`, `issueLicenseOnPurchase`,
`licenseDurationDays`. Pola opcjonalne zachowują null. Kwoty (`price`, `salePrice`,
`recurringPrice`, `customPriceMin`) są w najmniejszych jednostkach waluty, także dla obsługiwanych walut
bez części dziesiętnej; stawka VAT jest procentem.
Zdarzenie nie zawiera konfiguracji chronionych treści, kluczy licencji, kluczy operatorów ani danych klientów.

Przykład dostawy `product.updated` (obiekt produktu skrócony dla czytelności):

```json
{
  "event": "product.updated",
  "id": "00000000-0000-4000-8000-000000000201",
  "timestamp": "2026-11-11T10:00:01Z",
  "data": {
    "schemaVersion": 1,
    "eventId": "00000000-0000-4000-8000-000000000101",
    "revision": 2,
    "operation": "update",
    "amountUnit": "minor",
    "occurredAt": "2026-11-11T10:00:00Z",
    "actor": {
      "type": "system",
      "id": null
    },
    "changedFields": [
      "name",
      "price"
    ],
    "product": {
      "id": "00000000-0000-4000-8000-000000000001",
      "name": "Advanced course",
      "slug": "course",
      "price": 2135,
      "salePrice": null,
      "salePriceUntil": null,
      "recurringPrice": null,
      "currency": "PLN",
      "productType": "one_time",
      "isBundle": false,
      "eventMode": false,
      "isActive": true,
      "isListed": true,
      "allowCustomPrice": false
    }
  }
}
```

`product.created` ma ten sam kształt z `operation: "insert"`, `revision: 1`, `changedFields: []`.
`product.deleted` ma `operation: "delete"`, kolejną rewizję i `changedFields: []`; `product` to ostatni zapisany publiczny stan.

**Archiwum.** Usunięcie produktu, który ma zamówienia, licencje lub dostępy kupujących, przenosi go do archiwum
(zob. [API: usuwanie produktów](/pl/api/#usuwanie-produktów-i-archiwum)). Archiwizacja wysyła `product.updated` z ustawionym
`archivedAt`, `isActive: false` i `archivedAt` w `changedFields` (aktywny produkt wysyła też `product.unpublished`);
przywrócenie wysyła `product.updated` z `archivedAt: null`. Trwałe usunięcie z archiwum wysyła dokładnie jedno
`product.deleted`. Archiwizacja nie odbiera dostępu kupującym (brak zdarzeń `access.*`); trwałe usunięcie go odbiera.
Zamówienia, faktury, licencje i zakończone subskrypcje zostają: późniejsze zdarzenia o nich (np. `refund.issued`) mają
`product.id: null` i nazwę produktu z chwili zakupu.
Lista zdarzeń w panelu opisuje wszystkie trzy; **Testuj endpoint** pokazuje pełny przykład każdego z nich.

### Zmiana adresu i ponawianie dostaw

Zmiana URL webhooka zapisuje czas zmiany i zamyka oczekujące dostawy utworzone wcześniej. Nie można ich ponowić (HTTP `409`), także po przywróceniu poprzedniego adresu. Worker ponownie sprawdza adres przed wysyłką. Nowe dostawy pozostają dostępne do ponowienia. `GET /api/v1/webhooks/logs` oznacza starsze polem `endpoint_url_changed: true`; panel pokazuje je jako „Zamknięte: zmiana adresu” bez Replay i wymuszonej próby oraz pomija w akcjach zbiorczych. Replay jest dostępny w **View all DLQ** i w oknie **Delivery Logs** endpointu. Zdarzenia biznesowe zachowują pierwotny czas utworzenia przy przekazaniu do kolejki dostaw.

Operacje `/api/v1/webhooks/logs/{logId}/retry`, `/replay`, `/force-retry` oraz `/api/v1/webhooks/events/{id}/retry` wymagają sesji administratora w panelu. Klucz API, również z zakresem `webhooks:write`, otrzyma HTTP `403`. Anulowanie i archiwizacja nadal korzystają z `webhooks:write`.

Utworzenie lub edycja endpointu z nieistniejącym lub usuniętym produktem w `product_ids` zwraca HTTP **400**, `VALIDATION_ERROR` i `error.details.product_ids`. Popraw wybór produktów i ponów zapis. Podczas edycji pola endpointu i zakres produktów są zapisywane razem; niepoprawna edycja zachowuje poprzednie ustawienia, także gdy wybrany produkt zostanie usunięty w trakcie aktualizacji.

Przy edycji webhooka w panelu zakres produktów jest wysyłany tylko wtedy, gdy go zmienisz. Bez zakresu produktów w Twoim planie edytowany webhook zachowuje produkty, do których był ograniczony.

W logach dostaw przejdź klawiszem Tab do przycisku z nazwą zdarzenia. Enter lub Spacja rozwija i zwija payload oraz odpowiedź. Przycisk udostępnia stan rozwinięcia i zachowuje fokus klawiatury.

### Walidacja formularza webhooka i dane w logach dostaw

Formularz wymaga co najmniej jednego zdarzenia i przyjmuje opis do 500 znaków. Komunikat o błędzie pojawia się przy odpowiednim polu.

Nazwa własnego nagłówka musi być [tokenem HTTP](https://www.rfc-editor.org/rfc/rfc9110.html#section-5.6.2) (bez spacji, dwukropków i znaków spoza ASCII), a wartość mieścić się w jednym wierszu nagłówka HTTP. Nagłówki transportowe (`Host`, `Content-Type`, `Content-Length`, `Content-Encoding`, `Connection`, `Transfer-Encoding`, `TE`, `Trailer`, `Upgrade`, `Expect`) i `X-Sellf-*` są zastrzeżone bez względu na wielkość liter. Panel i API v1 odrzucają błędne wpisy przed zapisem. Możesz używać `Authorization` i nagłówków takich jak `X-Tenant`; ich wartości pozostają dostępne wyłącznie do zapisu. Tam umieszczaj dane logowania: adres endpointu z nazwą użytkownika lub hasłem (`https://user:pass@…`) jest odrzucany przy zapisie z **400** `INVALID_INPUT` i `error.details.url_reason: ["credentials_in_url"]` (endpointy zapisane wcześniej nadal dostają zdarzenia), a spacje wokół adresu są usuwane.

Panel logów endpointu i widok dostaw pokazują czytelne dane zdarzenia przez `GET /api/v1/webhooks/logs`. Klucze licencji, tokeny kupującego, linki do płatności i listy uczestników, linki do wydarzeń online (`event_online_url`) oraz linki do faktur (`viewUrl`, `hostedInvoiceUrl`, `invoicePdfUrl`) są szyfrowane i zastępowane przez `[REDACTED]`, także w starszych logach. Tak samo działa pole dodatkowe, którego wzór sięga po którąś z tych wartości, np. `{{order.payUrl}}`. Gdy zapisanych danych nie da się odczytać, payload ma wartość `null`. Dostęp przez sesję wymaga administratora, a klucz API zakresu `webhooks:read`; `payload` i `response_body` mają wartość `null`, gdy klucz nie ma też `users:read` albo `payments:read`. Maskowanie dotyczy widoku logów. Podpisana dostawa zawiera dane określone w konfiguracji endpointu.

Przy zapisie możesz podać najwyżej 20 własnych nagłówków: nazwa do 64 znaków, wartość do 2048 znaków. Nazwy muszą być unikalne bez względu na wielkość liter (`Authorization` i `authorization` to duplikat). Panel pokazuje błąd przy polach nagłówków; API v1 POST/PATCH zwraca `INVALID_INPUT` ze szczegółem `custom_headers`. Limity obowiązują wyłącznie przy zapisie nowych wartości nagłówków. Wcześniej zapisane konfiguracje nadal są używane do dostaw; edycja innych pól bez przesłania `custom_headers` zachowuje je bez ponownej walidacji.

## Sprawdzanie adresu i wysyłka próbna

Każda próba dostawy ma 5 sekund razem ze sprawdzeniem adresu (DNS). Adres wskazujący na nazwę prywatną lub bezużyteczną jest odrzucany; administrator w panelu widzi powód, a klucz API dostaje jeden wspólny: „Hostname could not be resolved to a public address”. Wewnętrzne adresy IP trafiają tylko do logu serwera.

Okno testu za każdym razem otwiera się z wybranym zdarzeniem `test.event`, więc aby wysłać przykładowy zakup, trzeba go wybrać z listy.

**Wyślij test** stosuje personalizację (pola i własne nagłówki) na tej samej zasadzie licencji co prawdziwe dostawy; bez tej licencji test wysyła zwykłe zdarzenie.

## Nieudane płatności subskrypcji

`invoice.payment_failed` wychodzi przy każdej próbie: o tożsamości wysyłki decydują faktura, `attemptCount` i status
subskrypcji, więc ponowne dostarczenie tej samej próby przez Stripe daje jedną wysyłkę. Dostęp w Sellf kończy się
według ustawienia produktu `payment_grace_days`.

## Kiedy wychodzi zdarzenie o nowej subskrypcji

`subscription.created` oznacza, że subskrypcja działa: wychodzi raz, gdy po raz pierwszy ma status `active` albo `trialing` (przy okresie próbnym od razu, bez niego po pierwszej płatności). Późniejszy powrót z `past_due` wysyła tylko `subscription.updated`.

Gość, który otworzy kasę subskrypcji i nie zapłaci, nie dostaje konta w Twoim sklepie, a Ty nie dostajesz zdarzeń o tej subskrypcji.

## Zmiana adresu, limity i zakres produktów

- **Własne nagłówki są przypisane do adresu.** `PATCH`, który zmienia `url` (także samą ścieżkę) webhooka z zapisanymi nagłówkami, musi podać `custom_headers` od nowa albo `custom_headers: null`, żeby je usunąć (usunięcie nie wymaga licencji Pro). Inaczej zwraca `400 INVALID_INPUT` z `details.custom_headers: ["required_on_url_change"]`.
- Sklep mieści najwyżej 50 webhooków; kolejny dostaje `409`.
- Webhook ograniczony do wybranych produktów dostaje tylko zdarzenia tych produktów. Zdarzenia bez produktu trafiają do webhooków dla wszystkich produktów. Zdarzenia całego sklepu (`payout.reserved`, `payout.paid`, `payout.cancelled`, `import.completed`) docierają do każdego zasubskrybowanego webhooka.
- Archiwizować można tylko dostawy `failed` i `permanently_failed`.

## Zapisy na listę oczekujących i niepotwierdzone adresy

`waitlist.signup` wychodzi przy każdym zapisie. `data.customer.emailConfirmed` ma wartość `true` tylko wtedy, gdy zalogowany kupujący zapisuje adres swojego konta. Każdy może wpisać dowolny adres, więc decyduje Twoja automatyzacja: przy `false` najpierw wyślij prośbę o potwierdzenie (double opt-in) i dodaj adres do listy dopiero po kliknięciu, a przy `true` dodaj go od razu. W n8n lub Make to jeden warunek na `data.customer.emailConfirmed` za wyzwalaczem webhooka. Tam też usuwaj powtórzone zapisy.

`order.deliveryConsent` w `purchase.completed` to zgoda kupującego na natychmiastową dostawę: `{ "required": false }` albo `{ "required": true, "acceptedAt", "locale", "items": [{ "text", "version", "productIds", "productNames" }] }`; `null`, gdy nie ma zapisu.
