---
title: Konfiguracja środowiska
description: Konfiguracja adresów i usług Sellf w runtime.
---

Ustaw `SITE_URL=https://twoj-sklep.pl` w środowisku uruchomieniowym Sellf (np.
`admin-panel/.env.local`). Podaj publiczny origin bez ścieżki. Ten adres jest używany
w e-mailach, checkout, metadanych i sitemap również w gotowych release’ach.
Restart aplikacji stosuje zmianę; ponowny build nie jest potrzebny.

Kolejność: `SITE_URL`, potem `MAIN_DOMAIN` (HTTPS, localhost HTTP), na końcu legacy
`NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_BASE_URL`, `NEXT_PUBLIC_APP_URL` odczytane w runtime.
Zmienne URL `NEXT_PUBLIC_*` nie są potrzebne przy instalowaniu release’u.
Placeholdery są odrzucane; produkcja nie uruchomi się bez poprawnego adresu.
Przeglądarka otrzymuje konfigurację przez `/api/runtime-config`; walidacja redirectów
w przeglądarce porównuje origin aktualnej strony.

Ustaw `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` i klucze Stripe
w runtime. Gdy Supabase jest dostępny dla serwera pod adresem wewnętrznym, ustaw
`PUBLIC_SUPABASE_URL` na adres osiągalny z przeglądarki. Brak runtime-config oznacza
błąd uwierzytelniania, a nie połączenie z hostem zastępczym.

W Supabase Auth ustaw **Site URL** na adres sklepu i dodaj do **Redirect URLs** tylko
`https://twoj-sklep.pl/auth/callback**` oraz `https://twoj-sklep.pl/pl/auth/callback**`. Sellf gwarantuje absolutny callback
z `?`, ponieważ szablony dopisują `&token_hash`. Nie zmieniaj tego formatu szablonów.
Lista redirectów Supabase jest niezależna od konfiguracji Sellf; aplikacja nie może
jej tanio odczytać przy starcie. Sprawdź rzeczywisty link w dostarczonym e-mailu po
konfiguracji. Odrzucony redirect zostaje zastąpiony Site URL Supabase i może zepsuć link.

CI przed spakowaniem i podpisaniem release’u sprawdza artefakt na obecność placeholderów.
Regresja produkcyjna: `node scripts/run-runtime-url-tests.mjs` z `admin-panel/`.
Buduje z placeholderami, uruchamia na 3777 z prawdziwym runtime, sprawdza Mailpit,
logowanie, darmowy dostęp, embed Stripe, sitemap i metadane. Wymaga działającego
lokalnego Supabase z allowlistą dla 3777 i testowego klucza Stripe; nie resetuje bazy.

> **Sekrety:** podpowiedź, jak wygenerować wartość, pisz w osobnej linii, nigdy za `NAZWA=`. Aplikacja nie startuje, gdy `CHECKOUT_BINDING_SECRET`, `LOGINWALL_SECRET`, `APP_ENCRYPTION_KEY` albo `CRON_SECRET` zaczyna się od `#`.

## Administrator

Ustaw `SELLF_ADMIN_EMAIL` na swój adres przed pierwszym logowaniem (zalecane): wtedy tylko ten adres może zostać administratorem. Gdy zmienna jest pusta, administratorem zostaje pierwsze konto z potwierdzonym adresem.

Rola jest nadawana, gdy to konto się zaloguje (linkiem albo przez GitHub), a sklep nie ma
administratora. W sklepie z administratorem zmienna nic nie zmienia.
Bez zmiennej pierwsze potwierdzone konto dostaje rolę tylko w ciągu godziny od potwierdzenia adresu.
Aby odzyskać administratora w sklepie, który stracił ostatniego, ustaw zmienną na swój adres,
zrestartuj aplikację i zaloguj się. Wielkość liter i spacje na
brzegach nie mają znaczenia. Wpisz jeden adres bez cudzysłowów: przy innej wartości serwer się nie
uruchomi. Po zmianie zrestartuj aplikację; w Docker Compose wpisz ją w `.env`.

## Tożsamość instalacji

Sellf oznacza każdy obiekt, który tworzy w Stripe, polem `metadata.sellf_instance`,
dzięki czemu kilka instalacji może korzystać z jednego konta Stripe. Zwykle nie ustawiasz
żadnej z tych zmiennych: identyfikator pochodzi z bazy i przetrwa restarty i aktualizacje.

| Zmienna | Kiedy ją ustawić |
|---------|------------------|
| `SELLF_INSTANCE_ID` | Kopia odtworzona z kopii zapasowej bazy (próba wydania, lokalna kopia produkcji), która ma dostęp do tego samego konta Stripe. Ustaw unikalną wartość (od 8 do 64 znaków: litery, cyfry, `_`, `-`, np. `proba-2026-11-15`) **przed pierwszym uruchomieniem**. Nigdy na oryginale. |
| `SELLF_INSTANCE_ALIASES` | Przeniesiona instalacja, której identyfikator się zmienił. Poprzednie znaczniki (`sellf_instance` widoczne w Stripe), poprzednie wartości `SELLF_INSTANCE_ID` albo identyfikatory bazy, oddzielone przecinkami. Nigdy na kopii do prób. |

Wartość w złym formacie zatrzymuje płatności z błędem. Szczegóły i oba przypadki
przenosin: [Jedno konto Stripe dla kilku instalacji](/pl/webhooks/#jedno-konto-stripe-dla-kilku-instalacji).

Gdy zalogowany kupujący rozpoczyna nową płatność wymagającą identyfikatora klienta
Stripe, Sellf sprawdza zapisany identyfikator na skonfigurowanym koncie Stripe lub
w sandboxie. Jeśli Stripe zgłosi, że klient nie istnieje lub został usunięty,
albo klient ma znacznik innej instalacji lub identyfikator innego kupującego,
Sellf tworzy klienta dla tej instalacji i zapisuje go na potrzeby kolejnych
płatności. Istniejące subskrypcje i płatności zachowują dotychczasowe identyfikatory
Stripe. Jeśli zmieniasz `SELLF_INSTANCE_ID`, wpisz poprzedni znacznik do
`SELLF_INSTANCE_ALIASES`; inaczej klienci założeni pod starym znacznikiem zostaną
zastąpieni nowymi przy ich najbliższej płatności.

## Uprawnienia ograniczonego klucza Stripe

Użyj klucza ograniczonego (`rk_live_…`, `rk_test_…`) z dokładnie tymi uprawnieniami.
Kreator (Ustawienia → Płatności → Skonfiguruj Stripe) pokazuje tę samą listę. W Stripe
Write obejmuje Read. Bez wymaganego uprawnienia nie działa funkcja z ostatniej
kolumny; bez zalecanego Sellf działa, a ten krok robisz ręcznie.
Nazwy poniżej to etykiety wierszy w panelu Stripe. Część nagłówków kategorii nosi tę samą
nazwę co wiersz w środku (np. Checkout Sessions, Webhook Endpoints); kliknięcie nagłówka
kategorii ustawia wszystkie jej uprawnienia, więc ustaw pojedynczy wiersz.

<!-- stripe-key-permissions:start (generated from admin-panel/src/lib/stripe/key-permissions.ts) -->
| Zasób w panelu Stripe | Dostęp | Uprawnienie API | Poziom | Do czego |
| --- | --- | --- | --- | --- |
| Charges | Write (zapis) | `charge_write` | Wymagane | Płatności i zwroty (Stripe sprawdza zwroty uprawnieniem Charges) |
| Customers | Write (zapis) | `customer_write` | Wymagane | Dane kupujących, ich adres i unijny NIP do podatku |
| Checkout Sessions | Write (zapis) | `checkout_session_write` | Wymagane | Płatność, zmiana koszyka i zamykanie porzuconych płatności |
| Payment Intents | Write (zapis) | `payment_intent_write` | Wymagane | Stan płatności i dane kupującego zapisane przy płatności |
| Subscriptions | Write (zapis) | `subscription_write` | Wymagane | Subskrypcje: start, anulowanie, wznowienie i anulowanie po zwrocie |
| Invoices | Write (zapis) | `invoice_write` | Wymagane | Odnowienia subskrypcji, płatności czekające na potwierdzenie i zamykanie nieopłaconej pierwszej faktury |
| Payment Disputes | Read (odczyt) | `dispute_read` | Wymagane | Spory o płatność (chargebacki) |
| Products | Write (zapis) | `product_write` | Wymagane | Produkty Stripe dla subskrypcji |
| Prices | Write (zapis) | `price_write` | Wymagane | Ceny subskrypcji i ich zmiany |
| Tax Rates | Write (zapis) | `tax_rate_write` | Wymagane | Stawki VAT przy płatności |
| Payment Method Configurations | Read (odczyt) | `payment_method_configurations_read` | Wymagane | Wybór metod płatności w Ustawieniach → Płatności |
| Webhook Endpoints, Event Destinations | Write (zapis) | `webhook_write` | Zalecane | Automatyczna konfiguracja webhooka (bez tego dodasz webhook w Stripe sam) |
| Tax Settings, Registrations | Read (odczyt) | `tax_settings_read` | Zalecane | Status Stripe Tax w Ustawieniach i kraj sprzedawcy, gdy kupujący podaje numer VAT (tylko odczyt) |
<!-- stripe-key-permissions:end -->

Dostęp Read Sellf sprawdza automatycznie: raz odczytuje każdy zasób (lista z jednym
elementem, nic nie tworzy) i nazywa każde brakujące uprawnienie. Dostęp Write Stripe
potwierdza tylko przy tworzeniu obiektów, więc Write potwierdzasz sam: zaznacz na liście pod
kluczem każde uprawnienie ustawione na Write. Sellf uznaje ograniczony klucz za
zweryfikowany dopiero wtedy, gdy przeszły wszystkie sprawdzenia Read i zaznaczone są
wszystkie wymagane uprawnienia Write; w przeciwnym razie pisze „Dostęp Read potwierdzony.
Zaznacz, że te uprawnienia mają poziom Write” i je wymienia. Gdy Stripe odrzuci sam klucz
(nieważny, unieważniony albo wygasły), wynik mówi to raz: utwórz nowy klucz. Zwroty
korzystają z uprawnienia Charges
([lista uprawnień Stripe](https://docs.stripe.com/keys/permissions-reference)).

**Po aktualizacji do 2026.12.2:** jeśli używasz ograniczonego klucza, Ustawienia → Płatności
pokazują „Sprawdź uprawnienia klucza Stripe”, dopóki klucz nie zostanie sprawdzony według tej
listy. Starsze wersje prosiły o mniej uprawnień, więc klucz utworzony wtedy zwykle nie ma
Subscriptions, Invoices, Payment Disputes, Products, Prices, Tax Rates i Payment Method
Configurations, a Payment Intents może mieć Read zamiast Write. Zaznacz uprawnienia Write,
które klucz ma, i kliknij **Sprawdź uprawnienia ponownie**: Sellf wykona to samo sprawdzenie
co kreator (Read sprawdzony, Write tak, jak zaznaczysz) i nazwie brakujące uprawnienia.
Dodaj je do klucza w panelu Stripe i sprawdź ponownie. Ostrzeżenie znika dopiero wtedy, gdy
Read przejdzie i zaznaczone są wszystkie wymagane uprawnienia Write. Sellf sprawdza tylko po
kliknięciu, nigdy przy samym otwarciu strony. Gdy Stripe nie odpowie (limit zapytań, sieć),
wynik brzmi „Nie udało się sprawdzić — spróbuj ponownie” i nic się nie zmienia. Klucze
tajne (`sk_…`) mają wszystkie uprawnienia i nie dostają ostrzeżenia. Gdy kolejna wersja
zmieni tę listę, ostrzeżenie wróci dla kluczy sprawdzonych według poprzedniej.

**Po aktualizacji do 2026.12.8:** w ograniczonym kluczu zmień **Invoices** z Read na Write,
potem zaznacz uprawnienia Write i kliknij **Sprawdź uprawnienia ponownie**. Bez tego otwarta
pierwsza faktura może zablokować ponowną próbę nieudanej płatności za subskrypcję.

## Klucz Stripe ze środowiska

Przy `STRIPE_SECRET_KEY` Ustawienia → Płatności pokazują ten sam stan, co przy kluczu zapisanym:

- **Webhook**: zarejestrowany z Ustawień albo znaleziony w Stripe po adresie sklepu, gdy dodałeś go
  samodzielnie (endpoint jest włączony, a `STRIPE_WEBHOOK_SECRET` ustawiony). „Stan webhooka
  nieznany” oznacza, że Stripe nie odpowiedział na sprawdzenie.
- **Inny klucz w `STRIPE_SECRET_KEY`**: sekret podpisu webhooka zapisany w Sellf należy do klucza, z którym
  go zarejestrowano. Nowy klucz tego samego konta, który może odczytać endpoint webhooka, zachowuje
  sekret. W innym przypadku Sellf używa `STRIPE_WEBHOOK_SECRET` i pokazuje webhook jako
  niezarejestrowany: kliknij **Utwórz webhook** albo wpisz w zmiennej sekret endpointu dodanego w Stripe.
- **Klucz ograniczony (`rk_`)**: ostrzeżenie o uprawnieniach widać, dopóki nie klikniesz
  **Sprawdź uprawnienia ponownie** dla obecnego klucza.

## Zmiana klucza Stripe

Zapisanie nowego klucza w kreatorze (Ustawienia → Płatności → Skonfiguruj Stripe) wymienia klucz
danego trybu (testowego albo produkcyjnego) w jednym kroku: nie ma chwili bez aktywnego klucza, a
zmiana trafia do dziennika audytu.

- **To samo konto Stripe** (nowy albo zrotowany klucz konta, którego już używasz): webhook
  zarejestrowany z Ustawień zostaje. Jego sekret podpisu jest zachowany, więc webhooki dalej
  przechodzą weryfikację, a opłacone zamówienia dalej odblokowują dostęp. Ostatni krok kreatora
  pokazuje „Webhook zachowany”.
- **Inne konto Stripe**: webhook starego konta nie działa na nowym, więc klucz startuje bez niego,
  a kreator pokazuje „Skonfiguruj webhook na nowym koncie Stripe”. Kliknij **Utwórz webhook** w
  Ustawienia → Konfiguracja Stripe (wymaga uprawnienia Webhook Endpoints) albo dodaj endpoint w
  panelu Stripe i ustaw `STRIPE_WEBHOOK_SECRET`. Do tego czasu opłacone zamówienia nie odblokują
  dostępu.

Każdy tryb ma własny sekret webhooka: Sellf weryfikuje webhooki sekretem trybu, w którym działa,
więc zapisanie klucza drugiego trybu ich nie zmienia.

Sellf działa w trybie klucza `STRIPE_SECRET_KEY` (`sk_test_`/`rk_test_` = testowy, `sk_live_`/`rk_live_`
= produkcyjny); bez tej zmiennej build produkcyjny działa w trybie produkcyjnym, a deweloperski w
testowym. Zapisany klucz zawsze należy do trybu swojego prefiksu. Aktualizacja z 2026.12.1 przypisuje
webhook zarejestrowany dla klucza ze środowiska do trybu tego klucza, więc klucz testowy na buildzie
produkcyjnym dalej weryfikuje webhooki.

- **„Skonfiguruj webhook” przy tym samym koncie**: webhook zarejestrowany, zanim Sellf zapisywał ID
  konta, rozpoznajemy tylko wtedy, gdy nowy klucz może go odczytać w Stripe. Klucz bez uprawnienia
  Webhook Endpoints tego nie może, więc kreator prosi o konfigurację nawet na tym samym koncie. Kliknij
  raz **Utwórz webhook**; nic więcej się nie psuje.
- **Zapisany klucz, którego nie da się odszyfrować** (zmieniony `APP_ENCRYPTION_KEY` albo uszkodzony
  wiersz): Ustawienia → Płatności pokazują „Zapisanego klucza Stripe nie da się odszyfrować”, a log
  serwera kod `STRIPE_DB_KEY_UNREADABLE`. Sellf używa wtedy `STRIPE_SECRET_KEY`, jeśli jest ustawiony.
  Wpisz klucz ponownie w kreatorze. Sekret webhooka, którego nie da się odszyfrować, nie jest
  zachowywany: kreator prosi o konfigurację webhooka.
- **Dwa zapisy w tej samej chwili** (dwie karty albo dwóch adminów): jeden wygrywa, drugi to zgłasza i
  niczego nie zmienia. Sprawdź, który klucz jest aktywny, i w razie potrzeby zapisz ponownie.

## Adres wewnętrzny endpointu MCP

`/api/mcp` przekazuje każde wywołanie narzędzia do tego samego serwera pod `/api/v1`,
domyślnie `http://127.0.0.1:$PORT` (`PORT` domyślnie `3000`). Ustaw `SELLF_INTERNAL_URL`
tylko wtedy, gdy aplikacja nie nasłuchuje na pętli zwrotnej IPv4 (np. `HOSTNAME=::1`
albo układ z sidecarem), np. `SELLF_INTERNAL_URL=http://[::1]:3000`. Nigdy nie wskazuj
innego hosta: żądania niosą klucz API wywołującego.

## Przerwa w działaniu

Obie zmienne dotyczą źródła na serwerze [przerwy w działaniu](/pl/maintenance/), które działa bez
bazy danych. Zwykle zostaw je nieustawione: aktualizacja w **Ustawienia → System** sama zarządza
plikiem.

| Zmienna | Kiedy ustawić |
|---------|---------------|
| `SELLF_MAINTENANCE` | Docker i inne wdrożenia bez dostępu do pliku: `true` (także `1`, `on`, `yes`) wstrzymuje sklep, dopóki jej nie usuniesz i nie uruchomisz aplikacji ponownie. |
| `SELLF_MAINTENANCE_FILE` | Plik przerwy ma leżeć gdzie indziej niż `MAINTENANCE` obok `.env.local`. Ścieżka bezwzględna albo względna wobec katalogu instalacji (tego z `.env.local`). Wpisz ją do `.env.local`; zmienna środowiskowa procesu ma pierwszeństwo przed `.env.local`. |

Aplikacja i skrypt aktualizacji używają tego samego pliku: aktualizacja uruchomiona z panelu
dostaje ścieżkę, której używa działająca aplikacja, i przekazuje ją uruchamianej wersji. Zmieniona
wartość zaczyna działać po ponownym uruchomieniu aplikacji ze świeżym środowiskiem (np. aktualizacja
albo restart przez Stackpilot); aktualizacja z panelu zachowuje ścieżkę, z którą działała aplikacja.

## Materiały produktu

To, co kupujący dostaje na stronie produktu po zakupie, ustawiasz w formularzu produktu w sekcji
**Co dostaje klient → Elementy treści**. Materiały widzi tylko ktoś z dostępem do produktu.

| Rodzaj | Co widzi kupujący | Pola |
|--------|-------------------|------|
| Wideo osadzone | Odtwarzacz | Adres filmu z obsługiwanej platformy |
| Link do pobrania | Przycisk **Pobierz** | Adres HTTPS u zaufanego dostawcy plików |
| Link zewnętrzny | Przycisk otwierający stronę w nowej karcie, np. spotkanie, grupę społeczności albo wspólne notatki | Dowolny adres HTTPS do 2048 znaków; etykieta przycisku do 60 znaków (domyślnie **Otwórz link**) |
| Tekst (Markdown) | Sformatowany tekst: nagłówki, listy, tabele, linki. Surowy HTML się nie wyświetla | Markdown do 20 000 znaków |

Długie wiersze w blokach kodu zawijają się na ekranie. Przycisk **Kopiuj kod** zachowuje oryginalny podział wierszy. Szeroką tabelę przewiniesz palcem w bok lub strzałkami po przejściu do niej klawiszem Tab. Listy zadań są tylko do odczytu.

Formularz pokazuje podgląd tekstu tak, jak zobaczy go kupujący. Przez API i MCP te same materiały
zapisujesz w `content_config.content_items` z `type` `external_link`
(`config.url`, `config.button_label`) albo `markdown_text` (`config.markdown`).
Po zmianie typu zapis usuwa ustawienia innych typów. Na klucz w `config` należący do innego typu
API odpowiada błędem 400; klucze, których nie używa żaden typ, zapisuje bez zmian.

## Nazwa i logo sklepu

Ustawiasz je w **Ustawienia → Sklep**. Nazwę zapisujesz przyciskiem **Zapisz ustawienia**. Logo jest pod nią: PNG, JPG albo WebP, do 1 MB. Sellf wpisuje je w kwadrat 256 × 256 z zachowaniem proporcji; przezroczyste logo, które jest prawie całe białe, dostaje ciemne tło, a logo z ciemnymi elementami białe, dzięki czemu jest czytelne w mailach i w panelu; pozostałe zostają przezroczyste. Wybór pliku i usunięcie zapisują się od razu i trafiają do dziennika zmian. Bez logo widać pierwszą literę lub cyfrę nazwy sklepu, a gdy jej nie ma, ikonę torby.

Logo pojawia się w panelu klienta i sprzedawcy oraz w mailach z pięciu dołączonych szablonów Supabase Auth (`/auth-email-logo.png`), bez licencji. Plik jest w bazie danych, więc przetrwa aktualizację i jest częścią kopii zapasowej bazy. [Szablony maili](/pl/email-setup/) logowania i potwierdzenia pokazują też nazwę sklepu.

## Wyświetlanie cen

Ceny w sklepie, checkout i panelu administracyjnym używają wybranego języka strony.
Na przykład 49 PLN jest wyświetlane jako `49,00 zł` po polsku i `PLN 49.00` po
angielsku. Dotyczy to również cen promocyjnych, poprzednich, subskrypcji, rabatów
i proponowanych kwot Pay What You Want. Formatowanie waluty nie przelicza kwot.
Przyciski osadzonego checkout używają atrybutu HTML `lang` strony sprzedawcy, a gdy
go brakuje — języka przeglądarki.

## Produkty w wyszukiwarkach

Zgłoś wyszukiwarkom `/sitemap.xml` swojej instalacji. Mapa prowadzi do części
zawierających maksymalnie 1000 produktów. Uwzględnia tylko aktywne produkty widoczne
w sklepie, których okno dostępności jest obecnie otwarte. Produkty niewidoczne
w sklepie nadal działają przez bezpośredni link. Angielskie adresy mają postać
`/p/slug`, a polskie `/pl/p/slug`, z odnośnikami do drugiej wersji językowej.
Mapa podaje datę ostatniej modyfikacji produktu.
Twój `/robots.txt` wskazuje tę samą mapę pod adresem Twojego sklepu.

Odwiedzający bez dostępu widzą dotychczasowy widok zakupu bezpośrednio na stronie
`/p/slug` produktu widocznego w sklepie. Kupujący nadal widzą swoje treści. Linki
z parametrami `email`, `coupon` lub `oto` zachowują przekierowanie do checkoutu
wraz z kontekstem. Adresy checkoutu pozostają wyłączone z indeksowania.

Strony produktów zawierają adresy kanoniczne i dane schema.org Product. Oferta
ze stałą ceną odpowiada cenie widocznej na stronie, uwzględniając aktywne promocje
oraz cykliczną cenę subskrypcji. Produkty z ceną wybieraną przez klienta mają dane
Product bez oferty ze stałą ceną. Dane strukturalne nie zawierają indywidualnych
kuponów ani treści zakupionych przez klienta.

## Logowanie w trybie demo

Przy `DEMO_MODE=true` Sellf odrzuca po stronie serwera żądania magic-linków
(także do darmowych produktów i po zakupie) oraz callbacki uwierzytelniania.
Webhooki subskrypcji mogą korzystać z istniejących kont, ale nie tworzą nowych.
Logowanie hasłem pozostaje dostępne. Formularze logowania i checkoutu wyjaśniają
ograniczenie demo po polsku i angielsku.

Sellf nie udostępnia endpointów resetu hasła, zmiany hasła/e-maila ani rejestracji
hasłem. Supabase Auth jest osobną usługą: jej bezpośrednie API wymaga odrębnej
konfiguracji dla współdzielonego demo. Przed udostępnieniem demo wyłącz tam
rejestrację i skonfiguruj ograniczenia zmian konta.

`DEMO_MODE` ogranicza panel, a nie bazę danych. W bazie demo zastosuj
`scripts/demo-reset-function.sql` i uruchom reset (`scripts/demo-reset.sh`): od
pierwszego resetu baza również odmawia zmian administratora demo wysyłanych wprost do
niej, a czytanie, checkout i darmowe produkty działają jak dotąd. Po każdej
aktualizacji demo zastosuj plik ponownie.

## Hasła i zmiana adresu

Kupujący logują się linkiem. Hasło działa tylko wtedy, gdy ustawi je administrator w panelu Supabase albo przez administracyjne API Auth; zalogowane konto nie ustawi ani nie zmieni swojego hasła. Pierwsze potwierdzenie adresu usuwa hasło ustawione przed nim, a także logowanie przez zewnętrznego dostawcę (na przykład GitHub), którego adresu dostawca nie potwierdził. Zmiana adresu konta kończy jego wcześniejsze sesje, hasło i powiązane sposoby logowania (na przykład GitHub), a właściciel loguje się nowym linkiem. Jeśli zmieniasz adres konta, które używa hasła, ustaw hasło ponownie, osobno i po zmianie adresu: jedno żądanie do administracyjnego API Auth zmieniające naraz adres i hasło zostawia konto bez hasła.

## Chwilowe problemy z połączeniem

Chwilowy błąd sieci lub przekroczenie limitu zapytań przy sprawdzaniu sesji w przeglądarce nie wylogowuje kupującego ani administratora. Nieprawidłowa sesja lub usunięte konto nadal wymagają ponownego zalogowania.

## Cel sprzedaży

Pulpit zachowuje cel w walucie, w której go zapisano. Zmiana waluty wyświetlania nie zmienia celu. Jeśli zapis się nie uda, na pulpicie zobaczysz komunikat o błędzie.

## Płatności testowe

Przychód, cel sprzedaży, wykresy, lejek i podsumowanie płatności domyślnie pomijają rozpoznane płatności testowe Stripe i ich zwroty. Jeśli masz takie płatności, obok filtra produktu otwórz **⋯** i zaznacz **Uwzględnij płatności testowe**. Adres pulpitu zapamięta wybór. Na liście płatności i w szczegółach zobaczysz oznaczenie **Testowa**. Zamówienia o nieznanym trybie nadal wliczamy do sprzedaży.

## Lejek porzuconych płatności

Dashboard admina pokazuje zapisane próby płatności z ostatnich 7, 30 lub 90 dni
z podziałem na produkty. Obowiązuje filtr produktu z dashboardu. Okres dotyczy daty
utworzenia rekordu; liczby pokazują bieżące statusy. `abandoned` oznacza rekord
oznaczony jako porzucony po wygaśnięciu lub zamknięciu sesji. `pending` pozostaje
osobną kategorią, także po terminie wygaśnięcia. Opłacone obejmują płatności zakończone,
zwrócone, częściowo zwrócone i sporne; ich udział to liczba opłaconych / rozpoczęte płatności.

**Nie kliknęli „Zapłać”** obejmuje otwarcia formularza sklepu bez jego zatwierdzenia, gdy zamówienie nadal oczekuje lub zostało porzucone. Pomijamy je w rozpoczętych, oczekujących i porzuconych oraz przy obliczaniu udziału opłaconych. Formularz osadzony i zamówienia sprzed wersji 2026.12.6 nie mają oznaczenia kliknięcia, więc nadal liczymy je od otwarcia. Gdy brakuje adresu gościa, lista i szczegóły pokazują **Nieznany klient**.

To rekordy płatności, a nie unikalni kupujący ani pełny lejek wizyt lub sesji.
Mogą obejmować powtórne próby, dodatkowe pozycje zamówień i płatności subskrypcyjne;
brakujących rekordów nie da się policzyć. E-mail gościa może być nieznany. Widok nie
wysyła przypomnień, nie dodaje śledzenia i nie wymaga nowej konfiguracji.

Tabela pokazuje do 100 produktów z największą liczbą zapisanych prób; sumy obejmują wszystkie produkty. Agregacja odbywa się w bazie w jednym zapytaniu.

## Worker prowizji partnerskich

Po włączeniu programu partnerskiego uruchamiaj worker co minutę. Ustaw `SELLF_URL`
na publiczny adres aplikacji i bezpiecznie przekaż serwerowy `CRON_SECRET` w środowisku
harmonogramu (nie wpisuj prawdziwego sekretu do współdzielonego przykładu crontaba).

```cron
* * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" "$SELLF_URL/api/cron?job=affiliate-sync" > /dev/null
```

To osobne zadanie od `webhook-deliveries-retry`; skonfiguruj oba, jeśli korzystasz
z obu funkcji. Worker przetwarza opłacone zamówienia z kuponem, opłacone zamówienia
produktów ze współtwórcą i późniejsze zwroty; nie wykonuje przelewów. Kolejne uruchomienia odzyskują przerwane dzierżawy zadań.

W **Panel → Partnerzy → Naliczanie prowizji** zadania opóźnione o ponad 15 minut
wywołują ostrzeżenie. Najpierw sprawdź harmonogram i odpowiedzi HTTP.
Nieudane zadania pokazują wskazówkę i przycisk **Ponów**: napraw konfigurację Stripe,
odczyt sesji lub brak kwoty netto/danych podatkowych, wpisz co naprawiono i ponów.
Każde ponowienie zapisuje administratora z sesji i powód. Po konflikcie odśwież
widok, bo zamówienie mogło się zmienić. Referencje znajdziesz w **Szczegółach
technicznych**. Ponowienie kolejkuje zadanie; nie uzupełnia danych podatkowych
ani nie rozlicza wypłaty.

Produkty z bezterminowym zwrotem tworzą trwale wstrzymane prowizje: nie można ich
wypłacić, również przez ręczne korekty. Przed kolejną sprzedażą ustaw ograniczony
okres zwrotu, jeśli prowizje mają dojrzewać; zapisane prowizje zachowują pierwotną
politykę. Prowizje testowe są widoczne, ale nie wchodzą do rzeczywistych wypłat.

Gdy Sellf obciąża kupującego w jego walucie (cena przeliczona z waluty sklepu), prowizja liczy się w walucie sklepu
od kwoty netto pozycji przeliczonej po kursie zapisanym w zamówieniu. Partner ma więc jedno saldo i jeden próg wypłaty.
Przykład: sprzedaż w EUR przy regule 20 zł daje prowizję 20 zł w saldzie PLN, a reguła 30% daje 30% kwoty netto
w złotych.

**Udział współtwórcy.** W **Produkt → Sprzedaż i rozliczenia → Udział współtwórcy** dajesz jednej osobie (po adresie
e-mail jej konta) procent albo stałą kwotę z każdej sprzedaży produktu jednorazowego, z kuponem lub bez. Udział
sumuje się z prowizją partnera, także gdy to ta sama osoba, i dotyczy tylko zakupów po zapisaniu. Opublikuj
**regulamin twórcy** w **Panel → Program partnerski → Regulamin twórcy**: osoba akceptuje go na stronie **Moje prowizje**
i dopiero wtedy wypłaty obejmują jej udziały (do tego czasu są wstrzymane). Kto jest partnerem i współtwórcą,
akceptuje oba regulaminy. Przełącznik programu partnerskiego dotyczy tylko zapisów partnerów i prowizji z kuponów;
udziały współtwórcy wymagają ustawień programu (okres wstrzymania, progi), ale nie przełącznika. Przy wyłączonym
przełączniku dług z prowizji partnera, które już wypłaciłeś (np. po zwrocie), nadal jest potrącany. Współtwórca, który
zgłosi się do programu partnerskiego, czeka na Twoją akceptację jak każdy zgłaszający; jego udziały współtwórcy w tym
czasie dalej się naliczają, a wypłaty wracają po akceptacji.

Przy instalacji lub aktualizacji przez StackPilot dodaj ten harmonogram jawnie
na hoście lub w zewnętrznym schedulerze i sprawdź poprawne wywołanie po restarcie
Sellf. Sam deploy aplikacji nie instaluje harmonogramu prowizji.

## Embed: kody rabatowe

Płatny embed pokazuje nad checkoutem pole kodu rabatowego. Kupujący wpisuje kod i klika
„Apply”; serwer waliduje go tymi samymi regułami i limitami co checkout w sklepie
(limit prób na kod, captcha jak przy każdym płatnym embedzie). Odrzucony kod pokazuje błąd
pod polem i nie blokuje płatności bez rabatu.

Aby wstępnie wypełnić kod, np. z linku sprzedawcy lub partnera, dodaj `data-coupon` do
elementu embeda. Kupujący nadal może go zmienić:

```html
<div data-sellf-embed data-product-slug="moj-kurs" data-coupon="WIOSNA25"></div>
<script src="https://TWOJ_SELLF/embed/v1/checkout.js"></script>
```

`POST /api/embed/checkout-session` przyjmuje opcjonalne `couponCode` (litery, cyfry, `_`, `.`, `-`;
do 64 znaków). Nieprawidłowy lub niemożliwy do użycia kod zwraca `400` z polem `error`, bez
tworzenia sesji.

Osadzony checkout pokazuje cenę w walucie produktu; Stripe nie przelicza jej na walutę kupującego (Sellf wyłącza Adaptive Pricing Stripe w sesjach osadzonych i na stronach płatności Stripe, także przy **Zapłać online** dla zamówienia). Wyjątkiem są sesje [Managed Payments](/pl/payment-mode/): Stripe nie przyjmuje tam tego ustawienia.

## Przerwa techniczna

Przed aktualizacją lub pracami w sklepie możesz włączyć przerwę z panelu albo pliku serwera. Zobacz [źródła, zatrzymywane operacje i zakończenie przerwy](/pl/maintenance/).

## Walidacja formularzy kuponu i współtwórcy

Formularz kuponu pokazuje błędy przy polach, a po próbie zapisu przewija do pierwszego błędu i ustawia na nim fokus. Pusty limit użyć oznacza brak limitu; wpisany limit musi być liczbą całkowitą od 1 do 10 000 000 globalnie lub od 1 do 10 000 na kupującego. Zero pozostaje widoczne i wymaga poprawienia albo usunięcia. Nazwa kuponu może mieć do 200 znaków; długie nazwy na liście są skracane, a pełna nazwa jest dostępna po najechaniu. Ograniczenie adresów e-mail przyjmuje tylko poprawne adresy; błąd pojawia się przed dodaniem adresu do listy. Błędny adres zapisany wcześniej jest oznaczony również na swoim znaczniku; usuń go, aby wyczyścić błąd i zapisać formularz.

Pola współtwórcy sprawdzają osobno e-mail i udział. Udział procentowy musi mieścić się w zakresie 0,01–100%, z najwyżej dwoma miejscami po przecinku. Udział kwotowy musi być dodatni, zachowywać dokładność wybranej waluty i nie przekraczać maksymalnej wartości podanej przy błędnym polu. Błędne pola blokują zapis; komunikaty o stanie konta pojawiają się wyłącznie po odpowiedzi serwera.

## Prawo do zwrotu zamówienia

Zamówienie zachowuje ustawienie zwrotu produktu (czy zwrot jest możliwy i w jakim okresie) z chwili zakupu. Późniejsza zmiana produktu dotyczy tylko nowych zakupów: kupujący zachowują prawo, z którym kupili, a włączenie zwrotów nie otwiera ich dla wcześniejszych zamówień. Zamówienia złożone przed 2026.12.0 nie mają zapisanego ustawienia i stosują bieżące ustawienie produktu.

## Dostęp po zwrotach

Zwrot usuwa tylko okres zwróconego zamówienia. Nadania administratora i ręczne przedłużenia, także bezterminowe, zostają również po powtórzeniu powiadomienia o zwrocie. Niezależne zakupy, darmowy dostęp i wczesny dostęp z innych oczekujących przelewów zachowują własne ważne okresy. Anulowanie przelewu z dostępem od złożenia usuwa jego okres także po późniejszym zakupie; zwrot faktury subskrypcji zachowuje okresy kupione osobno. Zobacz [dostęp z kilku zakupów](/pl/custom-checkout/#dostęp-z-kilku-zakupów) oraz opis, jak liczą się zamówienia, nadania i terminy zapisane przed 2026.12.2.

## Limity zapytań na stronach publicznych

Limity na minutę, do których zwykły kupujący nie dochodzi:

- **Strona po płatności:** 120 wejść z jednego adresu. Powyżej strona pokazuje „przetwarzanie” i dalej się odświeża. Adres bez poprawnego numeru sesji lub płatności Stripe pokazuje „nieprawidłową sesję”.
- **Sklep z filtrami** (`/` i `/store` z wyszukiwaniem, kategorią, ceną lub formatem): 60 odsłon z jednego adresu, potem sklep bez filtrów.
- **Strona kupionego produktu:** 60 odsłon na kupującego z treścią w stronie; potem treść dociąga przeglądarka.
- **Mapa strony:** czytana raz na minutę, więc nowy produkt pojawia się w niej najpóźniej po minucie.

## Adresy e-mail i limity maili

Jednorazowe domeny e-mail są odrzucane według listy dostarczanej z każdym wydaniem, bez połączeń z usługami zewnętrznymi.
`DISPOSABLE_EMAIL_FILTER_ENABLED=false` wyłącza sprawdzanie; `DISPOSABLE_EMAIL_WHITELIST` i `DISPOSABLE_EMAIL_BLACKLIST`
przyjmują domeny po przecinku. `DISPOSABLE_EMAIL_CACHE_TTL` nie jest już czytane i można je usunąć.

Linki logowania są limitowane do 5 na dobę na skrzynkę i sieć oraz 20 na dobę na skrzynkę. Domeny będące aliasami dostawcy
to jedna skrzynka, a suma dobowa pomija `+tag`. Maile o zamówieniach z przelewem i uczestnikach mają własną sumę 20 na dobę.
Prośba o darmowy produkt jest zawsze przyjmowana; na link logowania czeka 20 produktów, o które proszono ostatnio.

## Tryb demo i klucze Stripe

Przy `DEMO_MODE=true` panel nie sprawdza żadnego klucza Stripe i nie odświeża ze Stripe listy metod płatności: login administratora demo jest publiczny. W sklepie test połączenia i sprawdzenie uprawnień w kreatorze klucza działają najwyżej 20 razy na 10 minut dla każdego administratora.

## Twoja licencja Sellf

Płatne funkcje włącza tylko licencja podpisana przez wydawcę Sellfa. Sellf sprawdza ją kluczami publicznymi wydawcy, które są w każdym wydaniu i odświeżają się z `sellf.techskills.academy`, więc licencja działa także wtedy, gdy ten adres nie odpowiada.

Od 2026.12.6 Sellf sprawdza też własną licencję na liście cofniętych wystawcy, w tle i najwyżej raz na godzinę. Wysyła tylko 4 pierwsze znaki skrótu numeru zamówienia licencji. Cofnięta licencja (na przykład po zwrocie) przestaje włączać płatne funkcje, a **Ustawienia → Licencja** o tym informują; ważny klucz w `SELLF_LICENSE_KEY` nadal działa. Gdy wystawca nie odpowiada, zostaje ostatni znany wynik, a licencja nigdy nie sprawdzona działa.

## Program partnerski: własne zakupy i kody

Partner nie dostaje prowizji od zakupu na własny adres, także zapisany inaczej: wielkimi literami, z dopiskiem `+coś`, a w Gmailu również z kropkami. Kod partnera nie może zaczynać się od `creator-`; takie kody powstają dla współtwórców. Współtwórca akceptuje warunki dopiero z potwierdzonym adresem e-mail.
