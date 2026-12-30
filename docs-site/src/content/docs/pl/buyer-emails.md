---
title: Maile do kupujących
description: Wysyłka powiadomień kupujących przez podpisane webhooki lub opcjonalny kanał Supabase.
---

Domyślnie Sellf wysyła podpisane webhooki biznesowe. Twoja integracja buduje i wysyła maile do kupujących. Postaw [Mailstack](https://github.com/jurczykpawel/mailstack) — darmowy do wysyłek — albo podłącz własnego odbiorcę.

Supabase Auth nadal wysyła linki logowania i potwierdzenia adresu. Gość po opłaceniu zakupu dostaje zwykły link uwierzytelnienia także przy wyłączonych mailach transakcyjnych. Link pozwala odebrać zakup i otworzyć produkt; treść zamówienia dociera osobno przez webhook. Logowanie do darmowego produktu i zwykłe logowanie nadal działają.

Po opłaceniu subskrypcji przez gościa strona potwierdzenia zakupu zleca wysłanie pierwszego maila z dostępem, także po zapisaniu faktury. Nowy kupujący otwiera link, aby potwierdzić adres i uzyskać dostęp.

Gość, który zapłaci i zamknie kartę płatności, zanim wczyta się strona potwierdzenia, i tak dostanie pierwszy mail z dostępem. Zapisana płatność (zakup jednorazowy albo pierwsza faktura subskrypcji) planuje go w kolejce maili uwierzytelniania na 10 minut później, na adres zapisany z płatnością. Jeśli strona potwierdzenia wyśle link wcześniej, w dowolnym języku, zaplanowany mail nie wychodzi, więc kupujący dostaje jeden mail. Płatność, którą Stripe dostarczy ponownie, nie planuje drugiego maila. Zaplanowany mail przepada, jeśli przed terminem płatność zostanie zwrócona w całości albo zakwestionowana; częściowy zwrot go nie anuluje. Jeśli mail nie da się zaplanować (np. baza jest chwilowo niedostępna), zamówienie pozostaje w realizacji: webhook purchase.completed i faktura czekają, aż Stripe ponownie dostarczy płatność albo strona potwierdzenia kupującego ponowi realizację. Nie jest planowany dla kupującego z potwierdzonym kontem ani dla produktu z kluczem licencyjnym, bo link logowania przychodzi w mailu z licencją. Zamówienia na przelew mają własne maile.

W **Ustawienia → Sklep → Maile do kupujących** włącz **Wysyłaj maile do kupujących przez Supabase**, aby korzystać z dotychczasowych szablonów Sellfa. Ta opcja szybciej zużywa darmowy limit maili Supabase i może wymagać płatnego planu. Sellf nie konfiguruje osobnego SMTP. Aktualizacja pozostawia opcję włączoną w istniejących instalacjach, aby kupujący nie stracili powiadomień bez ostrzeżenia. W nowych instalacjach jest wyłączona. Wyłącz ją po podłączeniu i sprawdzeniu odbiorcy webhooków. Oczekujące ponowienia uwzględniają bieżące ustawienie: zakupowe linki dostępu stają się zwykłymi linkami logowania, a same powiadomienia są pomijane.

Jeśli spór rozpocznie się przed wysłaniem kluczy licencyjnych, Sellf wstrzyma wysyłkę do czasu wygranej. Gdy masz włączone maile do kupujących przez Supabase, zarówno gość, jak i kupujący z kontem otrzyma jeden mail z linkiem do logowania i wszystkimi przywróconymi kluczami, w tym do składników pakietu i dodatków z koszyka. Sellf czeka na komplet kluczy, nawet jeśli minęło już 10 minut, najdłużej 3 dni od płatności (tyle Stripe ponawia powiadomienie o niedokończonej płatności); potem wysyła klucze, które istnieją. Po kolejnej wygranej Sellf nie wysyła ponownie kluczy, które już wysłał mailem. W przypadku zamówień z wersji sprzed 2026.11.0 Sellf może po wygranej po raz pierwszy wysłać klucz mailem, nawet jeśli wcześniej wysłała go Twoja integracja.

Strona potwierdzenia czeka do około 8 sekund na zapis płatności, więc pierwszy mail z dostępem zwykle wychodzi od razu, z produktem, dodatkami wybranymi w koszyku i kwotą, która je obejmuje. Jeżeli realizacja zapisanej płatności nie zakończy się w tym czasie, pierwszy mail z dostępem trafia do kolejki ponowień, a strona potwierdzenia pisze, że zakup jest opłacony, a link logowania przyjdzie, gdy tylko zakup się zapisze, zwykle w ciągu minuty (bramka odpowiada `{ ok: true, deferred: true }`), zamiast podawać link jako wysłany. Po zakończeniu realizacji wysyłka odczytuje aktualne dane zakupu i dołącza produkt oraz zapłaconą kwotę, gdy maile do kupujących są włączone. Dotyczy to subskrypcji i zakupów jednorazowych, także pierwszego potwierdzenia adresu kupującego. Dopóki zakup się zapisuje, mail z kolejki jest sprawdzany ponownie mniej więcej co 20 sekund (wbudowany proces robi to na czas, a takie sprawdzenia nie zużywają prób wysyłki), najdłużej przez 30 minut; inne odrzucone wysyłki są ponawiane po raz pierwszy po dwóch minutach. Jeśli przed wysłaniem maila z kolejki zakup zostanie w całości zwrócony albo przegra spór, mail nie wychodzi, zamiast zapraszać do zakupionych produktów; częściowy zwrot go nie wstrzymuje. Zapewnij działanie procesu ponowień opisanego poniżej.

## Przykład z Mailstackiem

Dodaj endpoint webhooków Sellfa wskazujący na Twój serwer Mailstack:

```text
https://twoj-mailstack.example/v1/hooks/sellf
```

Ustaw ten sam sekret podpisu po obu stronach. Wybierz potrzebne zdarzenia: `purchase.completed`, `order.placed`, `order.payment_reminder`, `order.cancelled`, `order.participants_needed`, `license.issued` (Pro) i `refund.issued`. Utworzenie webhooka wymaga licencji Registered; istniejące endpointy działają dalej. [Dokumentacja webhooków](/pl/webhooks/) opisuje podpis, ponowienia i pełne dane.

| Mail | Zdarzenie |
| --- | --- |
| Potwierdzenie zakupu / otrzymanej płatności | `purchase.completed` (Stripe lub przelew) |
| Dane do przelewu | `order.placed` |
| Przypomnienie o płatności | `order.payment_reminder` |
| Anulowanie z powodem | `order.cancelled` |
| Brakujący uczestnicy (dwa etapy) | `order.participants_needed` |
| Dostarczenie licencji | `license.issued` z `licenseKey` — jedyne zdarzenie do maila z kluczem. Sellf wysyła dokładnie jedno na każdą wydaną licencję (zakup, darmowy dostęp, ręcznie, API). `purchase.completed.licenses[]` jest informacyjne dla integracji; nie wysyłaj z niego maila z kluczem. |
| Zwrot | `refund.issued` |

Odbiorca sprawdza podpis, zapobiega ponownej wysyłce na podstawie identyfikatora dostawy i wysyła mail na `customer.email`. Linki uczestników i klucze licencji są poufne — nie zapisuj ich w logach aplikacji. Mail transakcyjny nie jest zapisem do marketingowej bazy adresów.

Mapowania i szablony Mailstacka są rozwijane osobno w jego repozytorium. Sprawdź tam obsługę wybranych zdarzeń przed wyłączeniem wysyłki Supabase. Włączenie tej samej automatyzacji w obu kanałach może spowodować podwójne maile.

**Ponowne wysłanie linku logowania.** Nowy link zastępuje poprzedni, więc starszy link przestaje działać po wysłaniu nowszego. Wysyłkę ogranicza minimalna przerwa Supabase Auth między dwoma mailami na ten sam adres (`GOTRUE_SMTP_MAX_FREQUENCY`; 60 sekund, chyba że projekt Supabase ustawia inną wartość, a w lokalnym stosie Supabase CLI 1 sekunda) oraz dobowy limit Sellf na maile logowania, liczony na skrzynkę i sieć (niżej).

## Limity wysyłki i oczekujące maile

Prośby odwiedzającego o mail logowania mają limit **5 na dobę na skrzynkę i sieć** oraz **20 na dobę łącznie na skrzynkę**. Maile z kolejki ponowień liczą się tylko do limitu łącznego 20. Warianty adresu trafiające do tej samej skrzynki, w tym dopiski po plusie i kropki w Gmailu, korzystają z tych samych limitów. Obowiązują one niezależnie od limitów Supabase Auth i dostawcy SMTP. Po osiągnięciu limitu wiadomość w kolejce czeka do odnowienia okna limitu (00:00 UTC dla limitu w bazie, 24 godziny dla Upstash) bez zużycia próby ponowienia; strona po płatności podaje ten termin. Gdy link logowania do zakupu został już dostarczony (przez stronę potwierdzenia albo kolejkę), ponowne otwarcie lub odświeżenie strony potwierdzenia nie wysyła go ani nie dodaje do kolejki; strona proponuje wtedy **Wyślij link ponownie**. Adres strony potwierdzenia zawiera identyfikator zamówienia, więc niezalogowany gość widzi tylko zamaskowany adres (np. `j***@e***.com`), a link zawsze trafia na adres zapisany przy opłaconym zamówieniu, w języku tego zamówienia (domyślnym języku sklepu, gdy zamówienie go nie ma), niezależnie od języka, w którym otwarto stronę. Adres i imię kupującego trafiają do przekierowania na ofertę jednorazową lub stronę podziękowania tylko przy pierwszym powrocie z płatności albo dla zalogowanego kupującego; gdy link logowania do zakupu został już wysłany, dodany do kolejki lub odrzucony, kolejna wizyta nie przekazuje żadnego z nich.

Kolejka poczty uwierzytelniającej podejmuje do sześciu prób ponowienia. Nadany dostęp i wystawiona licencja pozostają ważne, gdy mail czeka. API nadania dostępu zwraca `license.email_pending` i `license.email_retry_at`, a `POST /api/v1/licenses` zwraca `emailPending` i `emailRetryAt`. Mail z licencją wysyłany przez Sellf podaje datę ważności klucza czasowego na każdej ścieżce (zakup, darmowy produkt, nadanie ręczne i API). Ponowne **Przyznaj dostęp** może wznowić porzucony mail z licencją. Przy zakupie z licencją mail z licencją zawiera też link logowania, więc strona potwierdzenia nie wysyła osobnego linku; jej przycisk **Wyślij link ponownie** wysyła go (przed 2026.12.2 pokazywał sukces bez wysyłki), także gdy dostawca poczty najpierw odmówi i link czeka w kolejce (przed 2026.12.4 kolejka go porzucała). Gdy koniec dostępu przesunie się na wcześniej, zastąpiona licencja dostaje nowy klucz i Sellf raz wysyła go mailem przez tę samą kolejkę; gdy koniec przesunie się na później, Sellf wysyła mailem ponownie podpisany klucz z nową datą ważności, raz na każdy nowy termin (od 2026.12.2; wcześniej bez maila). Zapisanie tego samego terminu ponownie niczego nie wysyła. Zobacz [SMTP i odstępy między próbami](/pl/email-setup/).

Na serwerze z ciągłym procesem produkcyjnym aplikacja sprawdza kolejkę co minutę. W pozostałych środowiskach zaplanuj `/api/cron?job=auth-mail-retry` co minutę z nagłówkiem `Authorization: Bearer <CRON_SECRET>`. Sekret przechowuj w konfiguracji harmonogramu. To osobne zadanie niż ponawianie dostaw webhooków.

## Odzyskanie dostępu po płatności

Po udanym wysłaniu nowego linku logowania strona usuwa ostrzeżenie o poprzednim, wygasłym linku. Przy odmowie wysyłki ostrzeżenie pozostaje.

Wyłączenie lub archiwizacja oferty po rozpoczęciu zakupu nie anuluje opłaconego zamówienia: strona potwierdzenia nadal umożliwia wysłanie linku logowania, a potwierdzenie adresu przypisuje kupującemu opłacony produkt. Oferta pozostaje niedostępna dla nowych zakupów.

W **Moich zakupach** karta subskrypcji zachowuje nazwę, cenę, walutę i okres rozliczeniowy z zakupu także po wyłączeniu lub archiwizacji oferty. Przycisk **Anuluj subskrypcję** najpierw prosi o potwierdzenie; subskrypcja przestaje się odnawiać i działa do końca opłaconego okresu. Opłacone płatności mają status **Opłacono**; zamówienie, którego część kwoty zwrócono, ma status **Częściowo zwrócono**.

Przy wstrzymanej ofercie biblioteka zachowuje zakup i zapisany dostęp, ale zamiast linku do niedostępnej treści pokazuje informację o wstrzymaniu. Treść archiwalnego produktu nadal otwiera się kupującym. Dla subskrypcji sprzed tej aktualizacji podsumowanie używa kwoty pierwszego zapisanego dodatniego opłaconego rachunku (z VAT i rabatami); przy braku opłaconego rachunku używa warunków katalogowych dostępnych podczas aktualizacji.

Strona po płatności sama wysyła link logowania tylko przez 7 dni od płatności. Później kupujący klika **Wyślij link ponownie**.

Adres jednorazowej oferty po zakupie zawiera kod rabatowy, bez e-maila i imienia kupującego. Przeglądarka kupującego dostaje je w krótkim ciasteczku, więc u niego pole jest wypełnione, a po otwarciu skopiowanego linku puste. Przeglądarka bez ciasteczek pokazuje ofertę z pustym polem e-mail. Oferta jest przypisana do adresu, z którego opłacono zakup; wielkie i małe litery oznaczają ten sam adres. Każda kasa z ofertą ma link **Nie, dziękuję**, niezależnie od szablonu kasy produktu: prowadzi do tańszej oferty, gdy jest ustawiona, a bez niej wraca do zakupu.

## Decyzje o zwrotach

Wiadomość wpisaną przy zatwierdzeniu lub odrzuceniu prośby (w panelu albo jako `admin_response` w API) kupujący widzi w **Moich zakupach** pod statusem. Wiadomości z decyzji sprzed 2026.12.7 zostają prywatne. Cofnięcie decyzji ukrywa wiadomość.

Kupujący sprawdza status prośby o zwrot w **Moich zakupach**. Sellf nie wysyła natywnego maila Supabase o zatwierdzeniu ani odrzuceniu. Opcjonalne maile o decyzji zależą od odbiorcy webhooków sprzedawcy: `refund.request_approved` i `refund.request_rejected` opisują decyzję, a `refund.issued` opisuje zwrot u operatora płatności. Samo włączenie maili do kupujących przez Supabase nie uruchamia powiadomień o decyzji. Modal prośby nie obiecuje więc odpowiedzi e-mailem.

## Limity i język linków do logowania

Sellf liczy maile logowania na skrzynkę i sieć: 5 na dobę dla maili zamówionych z jednej sieci i 20 na dobę łącznie dla skrzynki (warianty adresu trafiające do jednej skrzynki liczą się razem). Maile, które sklep wysyła sam, także z kolejki, liczą się tylko do limitu łącznego. Po wykorzystaniu limitu formularz logowania podaje przyczynę i termin ponownej próby w bieżącym języku, a przycisk ponownej wysyłki na stronie potwierdzenia podaje tę godzinę zamiast odliczać sekundy. Bramka zwraca HTTP 429 z `code: address_rate_limited` oraz `Retry-After` w sekundach. Dobowe okno bazy odnawia się o 00:00 UTC; dla Upstash proponowany termin to ostrożnie 24 godziny później. Limity IP (5 próśb o link logowania na 15 minut) i dostawcy Auth pozostają bez zmian; po przekroczeniu limitu IP link logowania ze strony potwierdzenia opłaconego zamówienia trafia do kolejki i przychodzi automatycznie, a inne prośby są odrzucane. Do tej samej kolejki trafia też mail zakupowy, którego odmówił sam dostawca poczty Auth (np. własny limit wysyłki, HTTP 429) albo którego nie udało się wysłać: zostanie ponowiony automatycznie, zamiast przepaść. Zwykły link logowania zachowuje wybrany język polski lub angielski oraz stronę docelową wynikającą z roli. Potwierdzenie formularza otwiera stronę w języku zapisanym ze zgłoszeniem, także na innym urządzeniu lub przy innych ciasteczkach językowych. Jawne cele product-access zachowują własny język.

## Dlaczego czasem widzę przycisk

Niektóre programy pocztowe otwierają każdy link z wiadomości, zanim zrobi to człowiek, żeby sprawdzić go pod kątem wirusów (tak robią m.in. Outlook i Hotmail). Link do logowania działa tylko raz, więc takie automatyczne sprawdzenie zużywało go, a kupujący widział „link wygasł”.

Sellf wiąże teraz link z przeglądarką, która o niego poprosiła. Przeglądarka dostaje małe ciasteczko na każdej stronie Sellf, a link zamówiony z tej przeglądarki zawiera jego odcisk: na stronie logowania, w formularzu darmowego produktu albo na stronie potwierdzenia płatności. Otwarcie linku w tej samej przeglądarce loguje od razu, bez dodatkowego kliknięcia. Otwarcie go gdzie indziej (aplikacja pocztowa w telefonie, inny komputer, skaner) pokazuje stronę z jednym przyciskiem **Zaloguj się**. Skaner go nie naciska, więc link zostaje ważny, a kupujący naciska przycisk i jest zalogowany. Przycisk pojawia się też przy mailach niezwiązanych z przeglądarką kupującego: z osadzonego formularza darmowego produktu na Twojej stronie, z zakupu w osadzonej płatności na innej stronie, z formularzy leadów, przy mailach o przelewie, licencji i uczestnikach oraz przy linkach wysłane ponownie z kolejki.

Kupujący, który jest już zalogowany w tej przeglądarce na konto, do którego należy link (np. otwiera mail z licencją albo przelewem na komputerze, na którym kupował), pomija przycisk i trafia od razu do produktu; tak samo każdy zalogowany, gdy link został już użyty albo zastąpiony nowszym. Gdy przeglądarka jest zalogowana na inne konto (administrator albo domownik otwiera mail kupującego), Sellf nie przenosi jej dalej na tym koncie: strona z przyciskiem **Zaloguj się** podaje oba konta: to, na które przeglądarka jest teraz zalogowana, i to, na które loguje link (gdy Sellf nie może odczytać tego drugiego, tylko bieżące), a kliknięcie przełącza ją na konto z linku (od 2026.12.4; wcześniej przeglądarka szła dalej na zalogowanym koncie, a link zostawał niewykorzystany). Wygasły link działa inaczej: w przeglądarce zalogowanej na inne konto pokazuje tę samą stronę, a po kliknięciu kupujący widzi komunikat, że link wygasł, i pole do zamówienia nowego. Gdy przycisku nie da się użyć (zbyt wiele kliknięć z jednej sieci w ciągu 15 minut, uszkodzony link albo formularz wysłany z innej strony), kupujący trafia na stronę logowania w języku linku z wyjaśnieniem i polem do zamówienia nowego linku, a nie na błąd techniczny; po limicie kliknięć sam link jest nadal ważny. W sklepie na HTTPS ciasteczko nazywa się `__Host-sf_ml_dev`, a przeglądarka przyjmuje je tylko z adresu sklepu, więc inna subdomena tej samej domeny nie może go podrzucić; starsza nazwa `sf_ml_dev` nie jest tam czytana.

Link wysyłany po płatności należy do przeglądarki, która złożyła zamówienie, a nie do tej, która otworzyła stronę płatności: zamówienie złożone gdzie indziej (osadzona płatność albo zapisane przed aktualizacją) daje link z przyciskiem. Niezalogowany widzi na stronie z przyciskiem, na które konto loguje link, z zamaskowanym adresem (`j***@e***.com`).

Niczego nie trzeba ustawiać. Sellf zapisuje tylko, ile linków otwarto z dopasowaniem i bez (`device=bound` / `device=unbound` w logu serwera), nigdy samego linku.

## Dane zamówienia w mailach konta

Nazwa produktu, kwota, dane do przelewu, linki do zamówienia i klucze licencyjne pojawiają się w mailu tylko wtedy, gdy przygotował go Twój sklep. Znikają z konta kupującego zaraz po każdej wysyłce, także gdy usługa pocztowa ją odrzuci. Link do logowania zamówiony samym adresem jest zawsze zwykłym linkiem; strona płatności podaje numer zamówienia i nadal dostaje pełny mail zakupowy.

## Szablony maili konta po aktualizacji

Szablony **zmiany adresu e-mail**, **resetu hasła** i **zaproszenia** zmieniły się w 2026.12.6: przycisk otwiera `/auth/callback` sklepu, gdzie potwierdza się przyciskiem, więc skaner poczty nie zużyje linku. Sellf nie może podmienić szablonów w Twoim projekcie Supabase. Po aktualizacji wgraj ponownie `email-change.html`, `recovery.html` i `invite.html` (patrz [E-maile](/pl/email-setup/)) i sprawdź, że **Site URL** to adres sklepu. Własne szablony z `{{ .ConfirmationURL }}` działają po staremu.

2026.12.7 zmienia `confirmation.html` i jego temat: pierwszy mail nowego kupującego mówi o zakupie lub zamówieniu, podaje nazwę sklepu i ma przycisk **Otwórz zakup**. Wgraj oba ponownie. Produkt pojawia się w mailu przy włączonych **mailach Supabase dla kupujących** albo gdy mail potwierdza zgodę na natychmiastową dostawę.

2026.12.8 zmienia wszystkie pięć szablonów i ich tematy: pokazują Twoje logo i nazwę sklepu, także przy wyłączonych mailach do kupujących. Wgraj ponownie całą piątkę.

Potwierdzenie zgody na natychmiastową dostawę wychodzi raz na zamówienie także przy wyłączonych mailach do kupujących. Zobacz [Własna kasa](../custom-checkout/#zgoda-na-natychmiastową-dostawę).
