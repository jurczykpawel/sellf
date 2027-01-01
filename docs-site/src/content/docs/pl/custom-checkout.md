---
title: Własny koszyk
description: Dane nabywcy, odbiorcy, telefon i uczestnicy zakupów jednorazowych.
---

Profil koszyka określa dane zbierane dla produktu. W edycji produktu wybierz
**Dane w koszyku** i włącz **Własny koszyk dla tego produktu**.
Produkty bez profilu zachowują dotychczasowy formularz oraz format webhooka.

Przy płatności kartą zalogowany kupujący widzi adres e-mail konta, nawet jeśli link do kasy zawiera inny adres. Aby zapłacić z innym adresem, wybierz **Zmień konto**. Gość może edytować pole e-mail.

## Moduły

- **Nabywca:** osoba prywatna, organizacja lub oba typy. Organizacja wypełnia tę samą sekcję
  faktury co w zwykłym koszyku: jedno pole „NIP lub numer VAT UE” (numer ustala kraj firmy,
  polski NIP pobiera dane z GUS) albo „Nie mam NIP albo firma jest spoza UE” z wyborem kraju;
  adres zawsze w osobnych polach.
- **Odbiorca:** nabywca będący organizacją może wskazać innego odbiorcę — placówkę z polskim
  NIP-em (np. szkołę) — w tej samej sekcji faktury. Nie zaznaczaj innego odbiorcy, jeśli jest
  nim nabywca.
- **Telefon:** opcjonalny lub wymagany; zapis w formacie E.164 (np. `+48500100200`).
- **Ilość:** minimum i maksimum miejsc (1–100). Wybierz ukrytą stałą ilość równą minimum,
  wybór w koszyku albo wybór na stronie produktu.
- **Uczestnicy:** wymaga modułu Ilość. Dla każdego miejsca zbierane są imię, nazwisko
  i unikalny e-mail. Opcjonalną listę można pozostawić całkiem pustą. Przy jednym miejscu
  można wstępnie wypełnić uczestnika danymi nabywcy.

Osadzony checkout sprzedaje jedną sztukę i nie zbiera danych modułów. W przypadku płatnego wydarzenia skrypt kieruje kupującego do pełnego formularza na stronie produktu, gdzie może wybrać termin i zarezerwować miejsce. Moduły kupującego, telefonu i odbiorcy pozostają zgodne; zakończone zamówienie oznacza brak wymaganych danych przez `details_missing`. Moduł ilości jest zgodny, gdy zakres obejmuje 1 w trybie `checkout`, gdy `hidden` ustala ilość na 1 (`min=1`, także przy większym `max`) lub gdy `product_page` ma `min=max=1`. Uczestnicy, możliwość wyboru innej ilości na stronie produktu, minimum powyżej 1 i niepoprawny profil wymagają koszyka na stronie produktu. API zwraca `422 STANDARD_CHECKOUT_REQUIRED` z `productUrl`; skrypt pokazuje klikalny link, a odmowa zapisuje się w logu embedu.

Przed zapisaniem blokującego profilu wyłącz embed samodzielnie. Formularz zgłasza konflikt, ale nie zmienia ustawień. Okno generowania kodu pokazuje wtedy link do ustawień profilu. Edytor profilu ostrzega, gdy embed jest włączony lub był używany; ostatni zapisany origin i datę widzi tylko administrator.

Dla produktu z ceną zero, bez trybu wydarzeń, subskrypcji i własnej ceny, embed działa jak zwykły darmowy formularz: oba nie zbierają modułów profilu i nie wymagają ich przed nadaniem dostępu. Profil nie blokuje więc tego darmowego dostępu. Produkty z ceną bazową zero, które korzystają ze standardowego formularza płatności (np. wydarzenia), zachowują blokadę niezgodnej ilości i uczestników. Serwer nadal sprawdza ilość przy przygotowaniu płatnego koszyka, także z kuponem 100%.

Profil obsługuje domyślny szablon koszyka i produkty jednorazowe. Subskrypcje, napiwki,
płatność własną kwotą, zestawy i OTO nie są obsługiwane. Produkt wydający licencje nie może
mieć ilości większej od jednego. Nieprawidłowe kombinacje są odrzucane przy zapisie.

## Darmowe produkty, „zapłać, ile chcesz” i dodatki do zamówienia

Gdy kupujący po wybraniu **Za darmo** wpisze kwotę, usunie kupon na 100% albo wróci z darmowego terminu na płatny, kasa ponownie pokaże pola karty. Nie trzeba odświeżać strony ani ponownie wpisywać adresu e-mail.

### Odliczanie przy dodatku

Dodatek z ceną niższą niż cena produktu może mieć odliczanie. Czas rusza, gdy kupujący pierwszy raz zobaczy dodatek; odświeżenie strony ani powrót go nie cofają. Po zerze licznik znika, a dodatek kosztuje cenę regularną, także przy przelewie. Rozpoczęta płatność zachowuje pokazaną cenę. Bez osobnej ceny dodatku licznika nie ma. Czasu nie wiąże logowanie, więc kupujący, który wyczyści dane przeglądarki (albo użyje innej), może zobaczyć nowe odliczanie.

### Lista oczekujących poza oknem sprzedaży

Aktywny produkt z włączoną listą oczekujących pokazuje przed datą **Dostępny od** zapowiedź, a po dacie **Dostępny do** informację o wygaśnięciu oferty, w obu przypadkach z formularzem zapisu, na stronie produktu i w kasie. Nie można go wtedy kupić i nie widać go w sklepie, wyszukiwarce, mapie strony ani publicznym API.

Produkt jest darmowy, gdy nie jest wydarzeniem i albo kosztuje 0 bez własnej kwoty, albo jest „zapłać, ile
chcesz” z minimum 0. Tylko taki produkt można odebrać bez płatności: na stronie produktu, przez formularz leadów
PlayerStack (cena 0) i w embedzie (cena 0). Kupon kwotowy daje produkt za darmo, gdy pokrywa i cenę, i minimum.

- Produkt „zapłać, ile chcesz” nie jest sprzedawany poniżej minimum (bez minimum: najmniejsza płatność kartą w
  walucie), także gdy zapytanie nie niesie kwoty. Napiwek z ceną 0 i minimum 5 sprzedaje się od 5.
- Embed nie sprzedaje wydarzeń ani produktu „zapłać, ile chcesz” z ceną poniżej minimum. Odpowiada
  `422 STANDARD_CHECKOUT_REQUIRED` z adresem strony produktu.
- Dodatek bez ceny specjalnej kosztuje więcej z dwóch: cenę lub minimum. Wpisana cena specjalna, także 0,
  obowiązuje bez zmian.
- Odwiedzający widzą dodatek tylko wtedy, gdy oba produkty są aktywne, poza archiwum i w okresie sprzedaży.
- Link z e-maila daje nowy darmowy dostęp tylko z prośbą zapisaną przez darmowy formularz. Kto otworzy adres bez
  niej, trafia na stronę produktu i odbiera go tam. Produkt z przekierowaniem podaje adres tylko przy czynnym
  dostępie.
- Produkt z wymaganymi polami formularza można odebrać dopiero po ich wypełnieniu. Konto ma 20 prób kuponu na
  godzinę przy darmowym odbiorze.

## Napiwki: lista wspierających

Szablon napiwków pokazuje ostatnich wspierających z kwotą i dniem wpłaty. W kasie jest pole,
domyślnie niezaznaczone: **Pokaż moje imię na liście wspierających**. Bez zaznaczenia wspierający
widnieje pod nazwą zastępczą. Wpłaty sprzed dodania tego pola też są pokazywane pod nazwą zastępczą. Licznik nad listą liczy osoby: kilka wpłat z jednego adresu e-mail
to jedna osoba. Podpowiedź pola wiadomości w nowym napiwku jest w języku strony; zmieniona przez Ciebie zostaje.

## Co widzi kupujący w kasie

- **Przetłumaczona nazwa produktu.** Gdy produkt ma tłumaczenie dla języka kupującego, używają go kasa, strona po płatności, pozycja płatności w Stripe i maile zakupowe (kasa osadzona: gdy snippet ustawia język). Zamówienia, faktury, webhooki i zdarzenia analityczne zachowują nazwę podstawową. Faktura wystawiana przez Stripe bierze nazwę z pozycji płatności.
- **Kupon 100%.** Cena jest przekreślona, a obok stoi zero.
- **Najniższa cena z 30 dni** pojawia się przy promocji także na stronie wyboru wariantu.
- **Oszczędność w pakiecie** liczy tylko składniki w walucie pakietu.
- **Wylogowanie w innej karcie.** Po powrocie do kasy lub strony produktu widać widok gościa; rozpoczęta płatność się nie przerywa.

## Pobieranie danych firmy

Klucz GUS ustawiasz raz w **Ustawienia → Integracje**. Przy włączonej integracji dane
nabywcy są pobierane dla poprawnego polskiego NIP-u w zwykłym koszyku i w koszyku
z profilem. Bez klucza dane można wpisać ręcznie; brak konfiguracji nie wyświetla błędu.
Te same reguły i komunikaty obowiązują przy płatności online i przy zamówieniu przelewem
w koszyku z profilem.
Produkt nie ma osobnego przełącznika GUS. Dawne wartości `buyer.gus` w zapisanych
profilach są ignorowane i usuwane przy aktualizacji bazy. W zapisach przez API v1 oraz
MCP pomiń to pole. Jest odrzucane tak jak inne nieznane pola profilu.

## Przykład: pięć miejsc na szkoleniu

Gmina kupuje pięć miejsc dla szkoły. Włącz Nabywcę (organizacja), Odbiorcę, wymagany Telefon,
Ilość (1–20) i wymaganych Uczestników. Gmina jest **nabywcą** i podaje swój NIP oraz adres
fakturowania. Szkoła jest **odbiorcą** i podaje własny NIP oraz adres. Osoba kontaktowa
uzupełnia telefon i dane pięciu uczestników. Przykład nie opisuje rzeczywistego klienta.

Administrator otwiera **Płatności → szczegóły transakcji → Dane z koszyka**, aby odczytać
zapisanego nabywcę, odbiorcę, telefon, ilość i tabelę uczestników. Ta sama sekcja zawiera
odpowiedzi na dodatkowe pola. Ostrzeżenie o niekompletnych danych oznacza, że wymagane dane
nie zostały zebrane; zakończona płatność nadal przyznaje dostęp.

## Webhook zakupu

Dla produktu z profilem `purchase.completed` dodaje `orderDetails` ze stałymi kluczami:
`buyer`, `recipient`, `phone`, `participants`, `quantity`. Brakujące moduły mają wartość `null`.
Obiekty zachowują format zapisu modułów: `buyer` zawiera `v: 1`, `type`, imię/nazwisko lub
`company_name`, `nip`, `address`, `postal_code`, `city`, `country` i opcjonalny e-mail;
`recipient` zawiera `v: 1`, `differs` oraz dane firmy i adres. Telefon i ilość mają postać
`{ "v": 1, "value": ... }`, a uczestnicy
`{ "v": 1, "people": [{ "first_name": "Anna", "last_name": "Przykładowa", "email": "anna@example.com" }] }`.

Dla organizacji blok `invoice` powstaje z zapisanego nabywcy: `needsInvoice`, `nip`,
`companyName`, `address`, `city`, `postalCode`, `country`. Inny odbiorca trafia do
`invoice.recipient` w zapisanym formacie modułu z kluczami snake_case. Zakup osoby prywatnej
bez prośby o fakturę pomija `invoice`. Produkty bez profilu nie otrzymują `orderDetails`
i zachowują istniejący format faktury, z `invoice.recipient`, gdy sklep zbiera odbiorcę ([Webhooki](/pl/webhooks/)). Dotychczasowe `customFields` nadal zawierają odpowiedzi.

Konfigurację adresów i dostarczania opisuje strona [Webhooki](/pl/webhooks/).

## Zmiany podczas płatności Stripe

Zmiana koszyka aktualizuje pozycje w tej samej otwartej sesji Stripe Checkout na stronie sklepu, jeśli sesja spełnia warunki ponownego użycia. Zmiana języka, adresu powrotu lub maila kupującego wymaga nowej sesji. Sellf zapisuje wersje koszyka i realizuje tę, którą Stripe faktycznie obciążył, z zapisanymi cenami i uprawnieniami. Ta funkcja nie wprowadza koszyka wielu produktów.

Jeśli po kliknięciu **Zapłać** połączenie się urwie, kupujący odświeży stronę albo wróci z banku, kasa sprawdzi wynik poprzedniej próby. Gdy widać komunikat **Sprawdzamy płatność**, warto zostawić stronę otwartą. Jeśli bank nadal czeka na zgodę, kupujący może zatwierdzić płatność w aplikacji banku albo wybrać **Zacznij od nowa**.

Zalogowany kupujący płaci naraz za jedno zamówienie danego produktu. Gdy płatność czeka na bank, a on otworzy kasę na innym urządzeniu lub w innej przeglądarce, tam też zobaczy **Sprawdzamy płatność**. Formularz płatności, który tylko otworzył i zostawił, zamyka się po otwarciu nowego. Zajęte w nim miejsce na wydarzeniu, użycie kuponu lub sztuka w promocji zostaje dla tego samego kupującego. Gdy dwie kasy otworzą się w tej samej chwili, opłacić można nowszą. Druga informuje, że sesja płatności wygasła, a jedno kliknięcie otwiera nową kasę. Dopóki kupujący jest gościem, kasa rozpoznaje go tylko w przeglądarce, w której zaczął. Abonamentów nie sprawdza między urządzeniami.

Jeśli zaczniesz jako gość i zalogujesz się na innym urządzeniu, Sellf sprawdzi też płatność gościa za ten sam produkt, o ile w zamówieniu jest już potwierdzony adres e-mail Twojego konta. Gdy bank czeka na zgodę, możesz zatwierdzić płatność na pierwszym urządzeniu albo wybrać **Zacznij od nowa** na drugim. Wtedy kasa poczeka, aż Stripe zamknie pierwszą próbę.

W zwykłej kasie Sellf sprawdza płatność ponownie, gdy klikasz **Zapłać**. Dzięki temu rozpozna też płatność gościa rozpoczętą już po otwarciu formularza na koncie. Dopóki zamówienie gościa jest nieopłacone, na koncie widać tylko stan płatności.

Przy sprawdzaniu miejsca, kuponu lub ceny promocyjnej pierwszeństwo ma rezerwacja w bieżącej karcie przeglądarki. Jeśli jej nie ma, Sellf sprawdza najpierw najnowszą kasę konta, a dopiero potem kasę gościa.

Gdy kupujący wraca do karty w przeglądarce, kasa ponownie sprawdza płatność. Po 90 sekundach prosi Stripe o zamknięcie próby tylko wtedy, gdy kolejne sprawdzenie potwierdzi, że bank nadal czeka na zgodę. Ponowienie po chwilowym błędzie z tym samym koszykiem nie anuluje tej zgody.

Gdy bank czeka na zgodę, zmiana koszyka lub wybranie **Zacznij od nowa** od razu wysyła do Stripe prośbę o anulowanie próby. Podczas anulowania kasa wyświetla komunikat. Kupujący może zapłacić ponownie, gdy Stripe potwierdzi zamknięcie. Jeśli bank już przetwarza płatność, kasa czeka na wynik. Gdy bank odmówi, formularz wróci z informacją, że płatność nie doszła do skutku i pieniądze nie zostały pobrane.

Kasa rozpoznaje wcześniejszą próbę po tym, co pamięta przeglądarka: zwykła kasa pamięta ją w tej samej karcie, a Managed Payments w tej samej przeglądarce. Gdy gość się zaloguje, kasa najpierw sprawdza próbę zapamiętaną dla tego konta i produktu, a potem próbę gościa. Przed zamówieniem na przelew tradycyjny Sellf sprawdza też oczekujące płatności kartą za ten produkt, w tym płatności gościa zapisane na potwierdzony adres konta. Zmiana konta pozostawia poprzedniemu kupującemu możliwość potwierdzenia płatności w banku.

Jeśli pierwsza płatność za subskrypcję się nie uda, kasa sprawdza jeszcze raz, czy bank w międzyczasie pobrał pieniądze. Gdy Stripe potwierdzi odmowę, kasa kończy subskrypcję i unieważnia otwartą fakturę. Dzięki temu Stripe nie pobierze za nią pieniędzy po rozpoczęciu kolejnej próby.

Gdy bank już przetwarza płatność, nawet kupon na 100% zniżki nie uruchomi kolejnej płatności ani nie przyzna darmowego dostępu. Po udanej płatności kupujący zobaczy potwierdzenie. Po nieudanej próbie, także przy subskrypcji, kasa pokaże powód odmowy, jeśli go zna, i pozwoli dokończyć zakup z aktualną zawartością koszyka.

Zastosowanie lub usunięcie kodu rabatowego również zachowuje tę samą sesję spełniającą warunki aktualizacji oraz wpisane dane karty. Sellf uwzględnia rabat w cenach pozycji, zamiast zmieniać rabaty Stripe. Podczas sprawdzania kodu i aktualizacji koszyka przycisk płatności i pola karty są chwilowo nieaktywne. Po kliknięciu przycisku płatności kontrolki koszyka pozostają zablokowane do zakończenia potwierdzania; tuż przed potwierdzeniem formularz ponownie sprawdza koszyk. Aktualizacja ma wspólny limit 15 sekund na żądania, krótszy niż 20-sekundowy limit `runServerUpdate` Stripe. Formularz pozostaje na stronie i odświeża się przez `runServerUpdate` Stripe. Ponowne użycie sesji dotyczy płatności jednorazowych poza wydarzeniami, z co najmniej dwiema minutami do wygaśnięcia; pozostałe koszyki mogą wymagać nowej sesji.

Automatycznie dobrane kupony zachowują zweryfikowany zakres produktów. Rabat OTO ograniczony do produktu głównego nie zmienia cen wybranych dodatków. Kupon jest dobierany automatycznie tylko zalogowanemu kupującemu, którego adres konta jest na liście adresów kuponu. Gość nie dostaje kuponu automatycznie, niezależnie od wpisanego adresu: wpisuje otrzymany kod, a checkout sprawdza, czy kod pasuje do adresu, którym płaci. Wolniejszy dobór nie zastępuje kuponu już wybranego przez kupującego lub zweryfikowanego dla oferty OTO. Potwierdzenie automatycznego doboru zawiera kod zastosowanego kuponu.

Gdy embed zbiera adres e-mail kupującego dopiero w Stripe, limit kuponu na osobę (i jego pozostałe zasady) da się sprawdzić dopiero po płatności. Sellf nigdy nie porzuca takiego opłaconego zamówienia: zapisuje je w kwocie, którą zapłacił kupujący, nie nalicza kuponu, a **Płatności** pokazują je wśród opłaconych płatności czekających na Twoją decyzję (powód „Kod rabatowy nienaliczony”, z odnośnikiem do zamówienia, w którym możesz zrobić zwrot). Jeśli limit ma być sprawdzony przed płatnością, przekaż e-mail kupującego do embedu (`data-email`).

Tak jak wcześniej, Sellf rezerwuje kod rabatowy na 15 minut dla danego adresu e-mail, jeśli zna go przy otwarciu formularza. Wygaśnięcie sesji płatności nie skraca tego czasu.

Od wersji 2026.12.6 Sellf zapisuje zamówienie jako oczekujące już przy otwarciu osadzonego formularza płatności. Po zapłacie rozlicza je według zapisanych wtedy cen. Gdy sesja wygaśnie bez płatności, zamówienie staje się porzucone. Takie próby z osadzenia widać w [lejku porzuconych płatności](/pl/configuration/#lejek-porzuconych-płatności). Sellf wysyła webhook `order.abandoned` (pole `customer.email` ma wartość `null`, jeśli kupujący nie podał adresu), ale sam nie wysyła przypomnień e-mail. Zakupy rozpoczęte przed aktualizacją można dokończyć na dotychczasowych zasadach.

Tak samo jest, gdy produkt zmieni się w trakcie płatności: promocja się skończy albo zmieni się cena, dodatek zostanie usunięty, zmieni się waluta produktu albo wzrośnie minimalna kwota Pay What You Want. Gdy kupujący zapłacił co najmniej aktualną cenę (albo dokładnie cenę promocyjną promocji, która się już skończyła), Sellf zapisuje zamówienie w kwocie pobranej przez Stripe, nadaje dostęp do produktu (i do dodatków, które nadal istnieją), a **Płatności** pokazują je z powodem („Cena zmieniła się w trakcie płatności”, „Dodatek usunięty w trakcie płatności”) i odnośnikiem do zamówienia, w którym możesz je zostawić albo zrobić zwrot. Gdy kupujący zapłacił mniej niż cena z innego powodu, poniżej nowego minimum („Kwota poniżej nowego minimum”) albo w innej walucie („Waluta produktu zmieniona w trakcie płatności”), Sellf niczego nie nadaje automatycznie: płatność pojawia się na liście bez zamówienia, a Stripe dostaje potwierdzenie odbioru, więc jej nie ponawia: decyzja należy do Ciebie. Zwróć ją w Stripe (pełny zwrot usuwa ją z listy) albo nadaj dostęp ręcznie. Spór otwarty przez kupującego dla takiej płatności Stripe też dostaje potwierdzony, gdy Sellf zapisze go przy płatności na liście: lista pokazuje spór (status, kwotę, powód, datę), trzyma płatność, dopóki spór jest otwarty (także po zwrocie), i pozwala oznaczyć ją jako rozstrzygniętą dopiero po zamknięciu sporu w Stripe; jeśli zamówienie zostanie zrealizowane później, zapisany spór zostanie wtedy do niego zastosowany. Jeśli zamówienie i tak zostanie później zrealizowane (np. po przywróceniu ceny ponowisz zdarzenie w Stripe), płatność na liście dostanie odnośnik do zamówienia. Zapisane zamówienie, które nie zgadza się z tym, co pobrał Stripe („Szczegóły zamówienia niezgodne”), Sellf realizuje, gdy pobrana kwota nie jest niższa od zamówienia; w przeciwnym razie pokazuje płatność bez dostępu. Dotyczy to tylko płatności utworzonych przez tę instalację Sellf; każda płatność pojawia się na liście raz, niezależnie od tego, ile razy Stripe ją ponowi. Po decyzji (zamówienie zostaje, zwrot albo ręczny dostęp) **Oznacz jako rozstrzygnięte** usuwa płatność z listy; zapis zachowuje, kto i kiedy ją rozstrzygnął.

Zmiany koszyka wykonane podczas ładowania pól karty czekają na gotowość formularza płatności. Płatność staje się dostępna po odświeżeniu kwoty, z zachowaniem wpisanych danych karty.

Po potwierdzeniu zakupu przez serwer przekierowanie pod ustawiony adres działa także wtedy, gdy przeglądarka chwilowo nie może sprawdzić sesji.

## Wznowienie koszyka i walidacja

Podczas inicjalizacji przy wyłączonym przycisku widać informację o wczytywaniu płatności. Jeśli nie uda się wczytać metod płatności, przy wyłączonym przycisku płatności pojawia się komunikat z prośbą o odświeżenie strony. Brak wymaganej zgody powoduje wyświetlenie trwałego komunikatu, a przeglądarka kieruje fokus na pierwsze błędne pole. Zaznaczenie zgody usuwa ten komunikat.

Serwer zwraca pozostały czas sesji w sekundach. Strona odlicza go od odebrania odpowiedzi, niezależnie od zegara urządzenia kupującego; odpowiedź API `409 checkout_session_expired` rozstrzyga o wygaśnięciu. Lokalny upływ czasu nie przerywa trwającej autoryzacji płatności, np. 3DS.

Po wygaśnięciu sesji pojawia się komunikat **Sesja płatności wygasła** i przycisk **Rozpocznij nowy koszyk**, zamiast zachęty do ponownego zapisywania danych. Nowy koszyk ponownie sprawdza dostępność i ceny; miejsce na wydarzeniu zostanie ponownie zarezerwowane tylko wtedy, gdy jest nadal dostępne. Strona zachowuje dane kupującego, w tym nazwę firmy, NIP, adres i odbiorcę faktury, ale nowy formularz Stripe wymaga ponownego wpisania danych płatności.

Błędy formatu i długości adresu e-mail pojawiają się przy polu w języku strony. Adres może mieć maksymalnie 254 znaki. Poprawienie pola usuwa jego komunikat błędu. Checkout sprawdza adres przy zapisie danych zamówienia, zanim płatność zostanie potwierdzona: błędny lub za długi adres daje HTTP 400 z `code: "invalid_email"` i `detail` (`INVALID_EMAIL_FORMAT` albo `EMAIL_TOO_LONG`), który wybiera lokalny komunikat przy polu; adres jednorazowy daje `detail: "DISPOSABLE_EMAIL"` i komunikat **Disposable email addresses are not allowed**. To sprawdzenie nie ma limitu na adres, więc ponowna płatność na tej samej stronie (np. inną kartą po odrzuceniu) nigdy przez nie nie utknie. Publiczny `POST /api/validate-email` (HTTP 400 z `error.code: "VALIDATION_ERROR"` i tym samym `error.detail` przy błędach formatu, godzinny limit na adres) nie bierze udziału w checkoucie, więc jego limit nie zatrzymuje płatności.

Gdy bank odrzuci płatność na swojej stronie (np. Przelewy24 albo Bancontact) lub kupujący ją tam anuluje, kupujący wraca na ekran **Płatność nieudana** z przyciskiem **Spróbuj ponownie**, który otwiera stronę produktu i kasę. Dopóki Stripe nie rozstrzygnie płatności, strona pokazuje **Przetwarzanie płatności** i sama sprawdza wynik.

Po pełnym zwrocie otwarcie pierwotnego linku statusu płatności pokazuje **Płatność zwrócona**. Weryfikacja zwraca końcowy stan `payment_status: "refunded"`, bez ponownej realizacji zamówienia ani przyznania dostępu. Nie zgłasza awarii przetwarzania płatności ani potrzeby sprawdzania danych zamówienia.

Częściowy zwrot zachowuje ścieżkę weryfikacji zakończonej płatności i pozostały dostęp. Otwarty spór płatniczy pokazuje **Płatność zakwestionowana**, zwraca `payment_status: "disputed"` i nie przyznaje dostępu ani nie realizuje zamówienia ponownie.

Jeśli koszyk zmieni się podczas przygotowywania płatności, Sellf zatrzymuje się przed potwierdzeniem i prosi o sprawdzenie koszyka przed ponowną próbą. Gdy nie da się odczytać podglądu pakietu, checkout pozostaje dostępny bez listy składników i informacji o oszczędności. Powrót na stronę potwierdzenia płatności po częściowym zwrocie zachowuje dostęp zgodnie z zamówieniem, ale nie generuje kuponu oferty po zakupie.

## Wstrzymane i zarchiwizowane produkty

Wyłączenie produktu zachowuje zakup w **Moich produktach**, ale wstrzymuje dostęp do treści, login wall i bramek elementów. Zalogowany posiadacz zapisanego dostępu, także wygasłego, otrzymuje HTTP 200 z `hasAccess: false` i `reason: "inactive"` z `/api/public/products/{slug}/access`; odpowiedź opisuje zapisany zakup i nie przyznaje dostępu. Endpoint treści zwraca HTTP 403. Nieaktywny produkt bez posiadanego dostępu pozostaje niedostępny. Archiwizacja zachowuje treści dla dotychczasowych kupujących, dopóki ich dostęp jest ważny. Po wygaśnięciu dostępu kupujący nadal widzi stronę z informacją o wygaśnięciu; `/access` zwraca HTTP 200 z `hasAccess: false` i `reason: "expired"`, a endpoint treści — HTTP 403. Dla produktu wstrzymanego lub archiwalnego login wall kieruje kupującego z wygasłym dostępem na `/p/{slug}` bez przyznania dostępu do treści. Weryfikacja bramki przez ważny token działa także bez ciasteczek Sellf, również po archiwizacji; nadal sprawdza bieżące uprawnienie kupującego.

Zamknięcie okna sprzedaży (`available_until`) kończy zwykłą sprzedaż. Kupujący z ważnym dostępem zachowują stronę produktu, chronioną treść, bramkę logowania i bramki elementów. Goście, osoby bez dostępu i z wygasłym dostępem nie otworzą zamkniętej oferty. Wstrzymanie i archiwizacja zachowują opisane wyżej działanie.

Na liście produktów **Escape** zamyka menu **Więcej akcji** i przywraca fokus na jego przycisku, również wtedy, gdy fokus był na akcji wewnątrz menu. Jeśli po odświeżeniu listy produkt nadal jest w wynikach, fokus pozostaje na jego przycisku. Gdy produkt znika z wyników, menu się zamyka. Jeśli fokus był w menu lub na jego przycisku, przechodzi do obszaru wyników.

## Przedłużenie wygasłego dostępu

Po wygaśnięciu dostępu zalogowany kupujący może zapłacić za kolejny okres. Przykładowo kurs kosztuje 79 zł za 30 dni, a przedłużenie 49 zł za 14 dni. Kupujący dostaje pełne 14 dni od chwili nadania dostępu, nawet po miesiącu przerwy. Włącz `renewal_after_sale`, żeby umożliwić przedłużenie po zakończeniu zwykłej sprzedaży. Darmowe nagranie może mieć płatne przedłużenie, gdy nie można już odebrać go za darmo.

W kasie Stripe sklepu kupujący płaci za jedną sztukę w walucie produktu. Pomiń kupony, dodatki, własną kwotę i `repurchase`. Przedłużenie zużywa sztukę z puli promocji tylko wtedy, gdy nie ma własnej ceny i przejmuje cenę trwającej promocji. Przedłużenie z własną ceną nie rusza puli, nawet gdy obie kwoty są równe. Klucz licencyjny zachowuje własny okres ważności.

We własnej kasie wyślij w `POST /api/create-payment-intent` oprócz `productId` ofertę, którą zobaczył kupujący.

```json
{"renewal":{"shown_unit_price":49,"currency":"PLN","shown_days":14,"access_version":7}}
```

- Po 401 poproś o zalogowanie. Po 403 `renewal_unavailable` sprawdź `reason`. Przy `free_available` zaproponuj darmowy dostęp. Przy `payment_pending` poczekaj na zaksięgowanie przelewu.
- Po 409 `renewal_changed` pokaż aktualną ofertę z pola `offer` i poproś o ponowne potwierdzenie. Po 409 `renewal_pending` wróć do rozpoczętej płatności.
- Jeśli karta kasy została zamknięta, po zalogowaniu wyślij `{"productId":"…","expireOnly":true,"renewal":true}` na ten sam adres. Sellf sprawdzi ostatnie nieopłacone przedłużenie i zamknie je, jeśli to możliwe. Po 200 zacznij od nowa. Po 409 odczytaj `code`: `CHECKOUT_PAYMENT_PENDING` oznacza, że bank jeszcze przetwarza płatność, więc poczekaj; `CHECKOUT_PAYMENT_ACTION` oznacza, że bank czeka na zgodę, więc zatwierdź płatność albo powtórz żądanie z `"cancelAction":true`; `CHECKOUT_PAYMENT_PAID` oznacza, że płatność przeszła, więc sprawdź dostęp. Płatność przetwarzana przez bank może wstrzymywać przedłużenie do 30 dni.
- Po zapłacie zmiany ustawień produktu nie zmieniają uzgodnionego okresu. Jeśli w trakcie płatności dostęp odebrano, zmieniono lub objęto sporem, sprawdź listę płatności do wyjaśnienia. Sellf wstrzymuje nadanie kolejnego okresu. Pełny zwrot takiej wpłaty zwalnia zamówienie, a kupujący może spróbować ponownie, jeśli jego wygasły dostęp nadal spełnia warunki. Pełny zwrot przedłużenia usuwa tylko okres z tego zamówienia.

## Dostęp z kilku zakupów

Pełny zwrot kończy uprawnienie z danego zamówienia. Kupujący zachowuje produkt, jeśli nadal uprawnia do niego inny zakup, opłacony przelew, pakiet, dodatek do zamówienia lub aktywna subskrypcja. Zwrot ostatniego uprawniającego zamówienia odbiera odpowiadający mu dostęp.

Pakiet kupiony jako dodatek do zamówienia daje kupującemu swoje składniki, tak jak pakiet kupiony jako produkt główny, niezależnie od tego, czy kupujący był zalogowany przy zakupie, czy odbiera zamówienie później jako gość. Zamówienie zapisuje składniki pakietu w chwili zakończenia zamówienia (opłacenia albo złożenia przelewu z dostępem od złożenia): gość, który zarejestruje się później, i przelew opłacony później dostają dokładnie te składniki, składniki dodane do pakietu potem nie należą do tego zamówienia, a pełny zwrot zamówienia odbiera też te składniki (chyba że daje je inny zakup). Czas dostępu ustawiony w dodatku dotyczy samego pakietu; każdy składnik ma własny czas dostępu, tak jak przy pakiecie kupionym jako produkt główny. Produkt, który zamówienie daje przez więcej niż jedną swoją pozycję, na przykład składnik obecny i w pakiecie głównym, i w pakiecie-dodatku, albo sam produkt główny zawarty w pakiecie-dodatku, zamówienie nadaje raz, więc jego termin po zakupie i po przywróceniu dostępu po nieudanym zwrocie jest taki sam. Dla zamówień złożonych przed wydaniem 2026.12.1 skład pakietu-dodatku zapisuje się taki, jaki był w chwili aktualizacji.

Zamówienia w stanie `disputed`, także po przegranym sporze, nie podtrzymują dostępu po zwrocie innego zamówienia. Zwrot lub anulowanie zamówienia grupowego kończy dodatki, które dostali z niego uczestnicy; uczestnik, który kupił ten dodatek także we własnym zamówieniu, zachowuje go do terminu tego zamówienia.

Spór o jedno zamówienie zawiesza tylko dostęp z tej płatności. Kupujący widzi wtedy na stronie produktu **Dostęp wstrzymany do wyjaśnienia płatności**, bez przycisku zakupu; ponowny zakup strona proponuje dopiero, gdy dostęp naprawdę się skończył. Produkt, dodatek lub składnik pakietu, który kupujący ma też z innego opłaconego zamówienia, nadania administratora, darmowego odbioru, subskrypcji albo innego pakietu, pozostaje aktywny do końca terminu tego źródła, niezależnie od tego, czy kupujący kupował zalogowany, czy jako gość (przed odebraniem zakupu i po nim). Licencje spornego zamówienia zostają unieważnione, licencje pozostałych zamówień działają dalej. Przegrany spór niczego więcej nie zmienia. Zapytanie banku działa tak samo: zawiesza dostęp, dopóki jest otwarte, a gdy Stripe zamknie je bez chargebacku (**zapytanie zamknięte**), zamówienie, dostęp z pierwotnym terminem i licencje wracają jak po wygranym sporze. Zwrot tego innego zamówienia w trakcie otwartego sporu zawiesza dostęp do rozstrzygnięcia; wygrany spór przywraca wtedy okres spornego zakupu. Gdy spór dotyczy obu zamówień, dostęp jest zawieszony do wygrania któregoś z nich, niezależnie od kolejności rozstrzygnięć; wygrany spór przywraca okres i licencję swojego zamówienia, a dostęp kończy się dopiero po przegraniu obu sporów. Gdy oba spory zostaną wygrane, w dowolnej kolejności, dostęp wraca do sumy okresów obu zamówień (dwa zamówienia po 30 dni: 60 dni); po jednym wygranym i jednym przegranym sporze zostaje tylko okres wygranego zamówienia. Zwrot trzeciego zamówienia przy obu otwartych sporach tego nie zmienia: przy trzech zamówieniach po 30 dni, dwóch spornych i trzecim zwróconym, dwa wygrane spory przywracają 60 dni, a wygrany i przegrany 30 dni, niezależnie od kolejności sporów, zwrotu i rozstrzygnięć. Po każdym zwrocie i każdym zdarzeniu sporu Sellf liczy termin od nowa z tego, co nadal stoi, więc zakupy zrobione w trakcie otwartego sporu liczą się jak każde inne: przy jednym spornym zamówieniu na 30 dni i trzech kolejnych kupionych w trakcie sporu zwrot jednego z nich zostawia 60 dni, wygrany spór 90, a przegrany 60; zakup bezterminowy zrobiony w trakcie sporu zostawia dostęp bezterminowy.

Dla produktów czasowych inne zamówienie podtrzymuje dostęp tylko do końca swojego okresu. Po pełnym zwrocie pozostałe opłacone zamówienia zachowują sumę swoich okresów, każdy po poprzednim (od własnego początku, jeśli dostęp przed nim wygasł), albo najpóźniejszy niewygasły termin innego źródła, gdy jest późniejszy; pozostałe źródło bezterminowe zachowuje dostęp bezterminowy. Trzy zamówienia po 30 dni dają 90 dni; zwrot dowolnego z nich zostawia 60. Spór o jedno z nich przy dwóch pozostałych też zostawia 60 dni, przegrany spór zachowuje 60, a wygrany przywraca 90; zwrot innego zamówienia w trakcie otwartego sporu zostawia 30 dni trzeciego zamówienia, a wygrany spór dodaje do nich swój okres (60 dni). Każde nowe zamówienie zapisuje czas trwania i początek nadania, także dla dodatków (zero oznacza dostęp bezterminowy), składników pakietu i zakupów odebranych przez gościa. Dwa nadania po 30 dni nadal sumują się przed zwrotem; zwrot jednego pozostawia 30 dni od początku pozostałego nadania, bez przenoszenia zwróconego przedłużenia. Aktywna subskrypcja zachowuje otwarty dostęp zarządzany przez subskrypcję, dopóki jej bieżący okres jest ważny; anulowana może zachować już opłacony okres. Nadania administratora i ręczne zmiany terminu są niezależnymi uprawnieniami: zwrot nigdy ich nie skraca, także przy dostępie bezterminowym. Nadanie administratora sprzed zakupów jest jednym z okresów tej sumy: nadanie na 30 dni i trzy zamówienia po 30 dni dają 120 dni, a zwrot jednego zamówienia zostawia 90. Cofnięcie dostępu kończy go razem ze wszystkimi zamówieniami w nim: gdy dostęp zostanie nadany ponownie, zamówienia kupione przed cofnięciem już się nie liczą (dostęp cofnięty, nadany ponownie na 20 dni, potem zakup na 30 dni i jego zwrot: 20 dni). Termin ustawiony przez administratora po zakupach już je obejmuje, więc zwrot tych zakupów ani spór o nie go nie skraca ani nie wydłuża; tak samo jest z nadaniami i terminami zapisanymi przed 2026.12.2 (zobacz niżej). Późniejszy zakup może przedłużyć dostęp, ale jego zwrot usuwa tylko kupione przedłużenie. Powtórzone lub spóźnione powiadomienia o zwrocie zachowują późniejsze ręczne zmiany. Nadanie darmowe bez zamówienia zapisuje osobno tylko dodane dni, bez opłaconego okresu już obecnego w wierszu dostępu. Zwrot opłaconego zamówienia zachowuje te darmowe dni do ich własnego terminu. Odebranie darmowego produktu, które nie zmieniło wcześniejszego dostępu, nie dodaje nowego okresu. Skończone darmowe nadanie przy już bezterminowym opłaconym dostępie nie dodaje dni; jawne bezterminowe darmowe nadanie pozostaje niezależnym uprawnieniem. Późniejszy zakup nie przesuwa początku tego darmowego okresu. Zmiana terminu aktywnego pakietu nie rozpoczyna na nowo darmowego okresu jego składnika. Otwarty spór zachowuje tożsamość nadania po zwrocie, także gdy inne opłacone źródło nadal daje dostęp; późniejsza wygrana przywraca pozostały okres spornego zakupu bez zwróconego przedłużenia. Ręczne zmiany terminu lub czasu dostępu dokonane po zwrocie mają pierwszeństwo przed takim przywróceniem. Podczas aktualizacji do 2026.12.0 Sellf zapisuje istniejący termin dostępu na starszych uprawniających zamówieniach bez zapisanych warunków, także dla składników pakietów i zakupów odebranych przez gości. Wiersze należące do innego przelewu z wczesnym dostępem lub subskrypcji nie przekazują swojego terminu starszym zamówieniom jednorazowym. Bieżący czas produktu nigdy nie służy do odrzucenia znanego starego terminu: nie dowodzi, jakie były pierwotne warunki zakupu. Późniejsza zmiana czasu produktu nie skraca tego znanego okresu przy zwrocie innego zamówienia. Nie da się wiarygodnie rozdzielić dawnych zakupów składających się na wspólny termin, dlatego aktualizacja do 2026.12.0 zapisała znany termin na każdym pasującym starszym zamówieniu. Aktualizacja do 2026.12.2 traktuje każde wcześniejsze zamówienie jako jego własny okres, taki jak zapisany, więc wszystkie zamówienia sumują się jak nowe (trzy zamówienia po 30 dni, zwrot jednego po aktualizacji: 60 dni; dwa starsze zamówienia, z których każde zapisało termin 60 dni, liczą po 60 dni, razem 120). Niezależne nadania i terminy zapisane w wersjach 2026.12.0 i 2026.12.1, które ustaliły cały termin dostępu (termin zmieniony ręcznie, nowy dostęp ręczny, darmowy lub o nieznanym źródle), stają się terminem ustawionym przez administratora: zwrot zamówienia kupionego przed ustawieniem tego terminu ani spór o nie go nie zmienia, a każde zamówienie kupione później dodaje po nim swój okres, także kupione w wersji 2026.12.0 lub 2026.12.1 (termin skrócony do 10 dni w 2026.12.1, potem zwrot zamówienia kupionego przed nim: 10 dni; zakup na 30 dni po skróceniu, jeszcze w 2026.12.1: 40 dni, a jego zwrot po aktualizacji: znowu 10; nadanie 30 dni w 2026.12.1 i kupione po nim zamówienie na 30 dni: 60 dni, a wygrany spór o to zamówienie zostawia 60). Nadanie bez zamówienia, które tylko dodało swój okres do trwającego dostępu (odebranie darmowego produktu lub pakietu, kupon 100% z dodatkiem), zostaje dodanym okresem, więc nie obejmuje żadnego zamówienia kupionego przed nim (zamówienie na 30 dni, potem darmowe odebranie, które dodało 30 dni: 60 dni; zakup na 30 dni zwrócony po aktualizacji: 60; wygrany spór o pierwsze zamówienie: 60; jego zwrot: 30). Aktualizacja rozpoznaje te zamówienia i nadania po historii dostępu, którą Sellf zapisuje i przechowuje 365 dni. Gdy tej historii już nie ma (instancja zaktualizowana ponad rok po instalacji 2026.12.0 albo historia wyczyszczona ręcznie), nie wiadomo, które zamówienia obejmował termin, więc na korzyść kupującego każde zamówienie dodaje swój okres po nim (zamówienie na 30 dni, potem termin skrócony do 10 dni, historii brak: zakup zwrócony po aktualizacji zostawia 40 dni, nie 10). Gdy w 2026.12.0 jeden zapis połączył termin ustawiony przez administratora z okresem dodanym później, a między nimi było zamówienie, po aktualizacji dodany okres liczy się od początku terminu, więc kupujący może mieć więcej dni (zamówienie na 30 dni, termin ustawiony ręcznie na 30 dni, drugie zamówienie na 30 dni, potem darmowy odbiór, który dodał 30 dni: zwrot drugiego zamówienia zostawia 90 dni, nie 60). Sama aktualizacja nie zmienia żadnego terminu dostępu. Dostęp przeniesiony importem historii liczy się tak samo: dostęp z zaimportowanego zamówienia jest własnym okresem tego zamówienia, a dostęp zaimportowany bez zamówienia dodanym okresem, więc późniejszy zakup i jego zwrot lub spór zmieniają tylko okres tego zakupu (zaimportowane zamówienie na 30 dni, zwrócony zakup na 30 dni: 30 dni; zaimportowany dostęp bez końca zostaje bez końca). Zwrot, którego Stripe później nie zrealizuje, oddaje zamówieniu jego okres w tej samej sumie (dwa zamówienia po 30 dni, nieudany zwrot jednego: 60 dni), a termin ustawiony przez administratora, który obejmował to zamówienie, zostaje bez zmian; po zwrocie może więc pozostać więcej czasu niż przy dokładnym historycznym podziale. Tylko zamówienia bez pasującego zapisu dostępu korzystają z daty odbioru, płatności lub złożenia oraz dostępnego czasu produktu albo dodatku. Historyczne okresy obejmują także składniki pakietów sprzedawanych jako dodatki. Starsze przelewy z dostępem od złożenia, których pierwotnego skutku nie da się odtworzyć po późniejszym zakupie, dostały znany termin jako swój okres, liczony od 2026.12.2 jako ich własny. Próby nadania przy złożeniu, które niczego nie nadały, nie zapisują okresu. Podczas aktualizacji starszy nieopłacony przelew nie przejmuje dostępu ostatnio nadanego przed złożeniem, chyba że ten dostęp jest powiązany z przelewem. Wiersze o nieznanym źródle powiązane obecnie z subskrypcją lub przelewem z dostępem od złożenia podlegają temu źródłu i nie stają się niezależnymi nadaniami.

Komunikaty ładowania i niedostępności filmu są wyświetlane w języku widoku kupującego: polskim lub angielskim.

Anulowanie nieopłaconego przelewu z dostępem od złożenia usuwa okres tego zamówienia, nawet gdy późniejszy zakup przedłużył ten sam produkt. Zwrot faktury subskrypcji kończy uprawnienia z tej subskrypcji, zachowując osobno kupione okresy i nadania administratora.

Potwierdzenie subskrypcji korzysta z zapisanej płatności za fakturę i bieżącego uprawnienia. Pełny zwrot pokazuje **Płatność zwrócona** z `access_granted: false`; anulowanie bez zwrotu zachowuje opłacony okres. Powrót z płatności na innym zalogowanym koncie wyjaśnia, że zakup należy do innego konta, i udostępnia przycisk **Wyloguj się i kontynuuj**, bez ujawniania adresu kupującego. API weryfikacji nadal zwraca HTTP 403 dla obcego konta.

Starsze linki powrotu z parametrem `payment_intent` również uwzględniają zapisany status pełnego zwrotu lub sporu. Kupujący, który zapłacił jako gość, nadal może odebrać zakup po zalogowaniu się na adres użyty przy płatności.

Bramka elementów z kilkoma produktami ustala dostęp do każdego slugu osobno, jeśli przynajmniej jeden produkt jest widoczny dla odwiedzającego, a widoczne produkty należą do jednego sprzedawcy. Niedostępne slugi otrzymują brak dostępu i nie blokują posiadanego drugiego produktu. Żądanie bez widocznych produktów pozostaje niedostępne. Zwracane stany wymagają dozwolonego originu sprzedawcy.

Wyszukiwanie katalogu przyjmuje najwyżej 100 znaków Unicode po usunięciu skrajnych spacji i normalizacji NFC; dłuższa treść pokazuje błąd przy polu. W standardowym koszyku bez profilu imię i nazwisko może mieć najwyżej 200 jednostek UTF-16 po usunięciu skrajnych spacji. Dłuższa wartość wyświetla błąd przy polu i blokuje płatność. Wklejenie lub import listy uczestników od razu ponownie sprawdza pola uczestników, jeśli formularz już pokazywał ich błędy. Częściowy import przed pierwszym wysłaniem nie dodaje błędów i nie przenosi fokusu.

Dialog prośby o zwrot utrzymuje fokus w środku, zamyka się klawiszem Escape i oddaje fokus przyciskowi, który go otworzył.

## Odbieranie dostępu subskrybentowi

W **Użytkownicy → Zarządzaj dostępem** przycisk **Usuń** przy produkcie, za który ta osoba nadal płaci subskrypcją, najpierw pyta **Zakończyć też pobieranie opłat?** Subskrypcja pobiera opłaty, gdy jest w okresie próbnym, aktywna, z zaległą lub nieopłaconą płatnością albo wstrzymana i nie ma zaplanowanego końca.

- **Zakończ opłaty i odbierz dostęp** od razu anuluje w Stripe wszystkie takie subskrypcje tej osoby do tego produktu, bez zwrotu i bez rozliczania części okresu, a potem odbiera dostęp. Okres próbny kończy się bez obciążenia karty. Gdy Stripe nie odpowiada, dostęp zostaje i możesz spróbować ponownie.
- **Odbierz tylko dostęp** odbiera dostęp; Stripe pobiera opłaty dalej.

**Odbierz też licencję** działa jak zwykle. Gdy zostawisz je odznaczone i zakończysz opłaty, licencja z subskrypcji działa do końca opłaconego okresu. Dostęp z pakietu kupionego w subskrypcji usuwa się jednym kliknięciem: opłaty dotyczą wpisu samego pakietu. [API](/api/) tylko odbiera dostęp.

## Sprawdzanie tokenu bramki na Twoim serwerze

Snippet login wall chowa stronę w przeglądarce odwiedzającego; do pobierania plików i płatnych materiałów użyj blokowania elementów, które Twój serwer może zweryfikować.

Twój serwer wysyła token bramki odwiedzającego do `POST /api/loginwall/verify` i działa tylko po `{"access": true}`. W polu `origin` wyślij adres strony, na której działa bramka (na przykład `{"product": "slug", "origin": "https://twoja-strona.example"}`): token wydany dla innej strony dostaje wtedy odmowę. Sprawdzenie w przeglądarce robi to samo. Limit to 120 sprawdzeń na minutę dla każdego zalogowanego kupującego, więc jeden serwer może pytać o wszystkich swoich kupujących. Żądania bez ważnego tokenu zalogowanej osoby dzielą 120 na minutę na sieć. Odpowiedź `429` oznacza, że sprawdzenia nie było: oddaj odwiedzającemu `503` („spróbuj za chwilę”), a nie odmowę. Przykłady w oknie ze snippetem bramki tak robią; wcześniej skopiowany kod zaktualizuj.

## Aktualizacja koszyka przed płatnością

Gdy aktualizacja koszyka trwa lub czeka w kolejce, przycisk płatności jest wyłączony, a koszyk informuje o ustalaniu kwoty. Dotyczy to także zmiany ilości i natychmiastowego powrotu do poprzedniej wartości. Jeśli serwer wykryje zmianę ilości podczas zatwierdzania, koszyk prosi kupującego o sprawdzenie zamówienia przed ponowną próbą płatności.

Wygaszanie poprzedniej sesji ma także limit 15 sekund. Jeśli żądanie wygaszenia nie odpowie w tym czasie lub zakończy się błędem, formularz pokazuje błąd utworzenia sesji i kończy oczekiwanie w kolejce; płatność pozostaje niedostępna zgodnie z obsługą błędu aktualizacji koszyka. Sprzątanie po opuszczeniu strony nie pokazuje błędu.

Jeśli żaden produkt wskazany przez bramkę elementów nie jest widoczny dla odwiedzającego, bramka pokazuje ogólną stronę błędu z linkiem powrotu do sklepu. Widok jest taki sam dla nieznanych i niedostępnych produktów. Nie wykonuje przekierowania na niezweryfikowaną stronę; przy prawidłowym powrocie nadal obowiązują lista dozwolonych domen i podpis tokenu.

## Co zapisuje zamówienie

- Lista uczestników i liczba osób odpowiadają opłaconemu koszykowi. Gdy liczba sztuk zmieni się po zapisaniu listy, a kupujący zapłaci bez ponownego zapisu, zamówienie ma opłaconą liczbę i nie ma listy; zamówienie z listą uzupełnianą później prosi o tyle osób.
- Uczestnik dostaje dodatek do zamówienia na okres, na który dodatek sprzedano, tak jak kupujący.
- Płatność potwierdzona w Stripe z pominięciem przycisku płatności w kasie sklepu nadal daje dostęp. W szczegółach zamówienia widać wtedy **Zapłacono z pominięciem formularza: brak zgody na regulamin i odpowiedzi na wymagane pola**, a `missing_modules` zawiera `form`. Kasa osadzona, subskrypcje, przelewy, import i zamówienia sprzed 2026.12.6 nie są oznaczane.
- Odpowiedzi w dodatkowych polach można zmienić tylko przed zapłatą.

## Kupony i promocje z limitem

Cena promocyjna musi być niższa niż cena regularna. Edytor produktu i API odrzucają zapis z równą lub wyższą; chcąc obniżyć cenę regularną do promocyjnej, w tym samym zapisie usuń cenę promocyjną.

Kupon z limitem użyć i cenę promocyjną z limitem sztuk trzyma jedna sesja płatności od kliknięcia **Zapłać**. Samo otwarcie kasy tylko je sprawdza. Managed Payments i kasa osadzona (embed) nie mają tego kroku, więc trzymają je od otwarcia sesji Stripe. Sesję z kuponem z limitem łącznym albo z ceną promocyjną z limitem sztuk można opłacić najwyżej przez 60 minut od jej utworzenia i tyle trwa jej rezerwacja. Kupon tylko z limitem na osobę nie zmienia sesji (wpisana karta zostaje), a jego rezerwacja trwa najwyżej 60 minut; późniejsza płatność liczy użycia tej osoby jeszcze raz i ponad limit czeka na Twoją decyzję w **Płatnościach**. Zamknięcie sesji, usunięcie kuponu albo zakończona płatność zwalnia rezerwację od razu. Jedna sieć może trzymać najwyżej pięć użyć naraz kuponu z limitem łącznym. Własna rezerwacja kupującego nie liczy się przeciwko niemu, gdy zmienia koszyk tej samej kasy albo gdy strona wraca w tej samej karcie po wyjściu w trakcie płatności. W innej przeglądarce niezalogowany kupujący, którego rezerwacja wyczerpała limit, czeka do jej końca (do 60 minut). Gdy zalogowany kupujący wybiera [przelew tradycyjny](/pl/bank-transfers/), kasa może uwzględnić w zamówieniu jedną rezerwację z jego konta. Gdy kasa osadzona otwiera się ponownie dla tego samego adresu e-mail, sieci i produktu, poprzednia sesja płatności wygasa, a rezerwacja przechodzi do nowej; sesja już opłacona zachowuje swoją rezerwację, a otwarcie bez e-maila niczego nie przejmuje.

Jeśli na stronie widać jeszcze starą cenę, kasa informuje o zmianie i pokazuje kwotę zamówienia w podsumowaniu i na przycisku **Zapłać**. Po zakończeniu promocji znika też jej licznik. Promocja, która skończy się datą przy otwartej kasie, zostawia na ekranie kwotę zamówienia, bez komunikatu. Przy przelewie tradycyjnym po zmianie ceny produktu kupujący widzi nową kwotę i musi ponownie złożyć zamówienie.

Kupujący, który chce więcej sztuk, niż zostało w cenie promocyjnej, widzi ich liczbę. Gdy nie zostało nic, kasa pokazuje cenę regularną przed płatnością. Jeśli w czasie zakupów ktoś wykupi ostatnią sztukę, kliknięcie **Zapłać** zatrzyma płatność przed obciążeniem karty. Kupujący może sprawdzić nową kwotę i ponownie kliknąć **Zapłać**. Nieopłacone przelewy liczą się jako zajęte sztuki do zapłaty albo anulowania. Gdy kupon się skończył, kupujący dowiaduje się o tym przed zapłatą. Płatność potwierdzona bezpośrednio w Stripe bez rezerwacji, po wyczerpaniu limitu, nie daje dostępu i czeka na Twoją decyzję w **Płatnościach**.

Licznik promocji liczy tylko sztuki sprzedane w cenie promocyjnej (cena zapisana w zamówieniu, w walucie produktu; kupon dolicza się do niej), więc zakup w zwykłej cenie nie zużywa limitu; przelew opłacony po zmianie ceny promocyjnej nie jest liczony. Pełny zwrot oddaje sztuki zamówienia do limitu promocji: przy limicie 50, 50 sprzedanych i dwóch pełnych zwrotach licznik pokazuje 48, a dwie kolejne osoby dostają cenę promocyjną. Nieudany zwrot, który przywraca zamówienie, zajmuje sztuki ponownie. Częściowy zwrot i spór zostawiają licznik bez zmian. **Wyzeruj licznik** zaczyna nową pulę: zwroty zamówień sprzed zerowania jej nie zmieniają. Zamówienia opłacone przed wersją 2026.12.7 nie mają zapisu sztuk, więc ich zwrot nie zmienia licznika.

Po pięciu odrzuconych próbach dla jednego kodu albo 30 odrzuconych kodach w godzinę z jednej sieci kasa na pewien czas przestaje sprawdzać kody tego odwiedzającego. Każdy odrzucony kod dostaje tę samą odpowiedź.

## Zgoda na natychmiastową dostawę

W formularzu produktu, w kroku z polami kasy, włącz **Wymagaj zgody na natychmiastową dostawę** i wpisz treść po polsku i po angielsku (do 1000 znaków). Domyślnie pole jest wyłączone. Te same ustawienia są w API v1 i MCP (`delivery_consent_required`, `delivery_consent_text_pl`, `delivery_consent_text_en`). Treść i sposób użycia uzgodnij z prawnikiem.

- Kasa pokazuje pod regulaminem puste, wymagane pole, przy karcie i przelewie, także zalogowanym i przy subskrypcjach. Produkty z tą samą treścią mają jedno pole; w pakiecie liczy się ustawienie pakietu. Zmiana koszyka lub treści czyści zaznaczenie.
- Zamówienie zapisuje treść, którą kupujący widział, jej wersję, język, datę i produkty. Późniejsze zmiany produktu nie zmieniają zapisu. Widzisz go w szczegółach zamówienia, w płatnościach API v1 (`delivery_consent`) i w `purchase.completed` (`order.deliveryConsent`).
- Kupujący dostaje potwierdzenie mailem raz na zamówienie, także przy wyłączonych mailach do kupujących. Po aktualizacji wgraj w Supabase nowe szablony `confirmation.html` i `magic-link.html`, inaczej w mailu nie będzie bloku zgody.
- Pola nie ma przy produktach darmowych i Managed Payments. Kasa osadzona go nie pokazuje, więc taki produkt sprzedajesz przez jego stronę.
