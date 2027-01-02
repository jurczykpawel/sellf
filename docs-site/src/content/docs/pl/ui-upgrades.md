---
title: "Aktualizacje z panelu administracyjnego"
description: "Aktualizacja PM2 i instrukcje wdrożenia dla kontenerów oraz hostingu zarządzanego."
---

Sellf sprawdza nowe wydania w każdym środowisku. Powiadomienie i Ustawienia → System
pokazują przycisk aktualizacji tylko dla gotowej instalacji standalone PM2.
Pozostałe środowiska nadal pokazują nową wersję oraz instrukcje wdrożenia.
API aktualizacji sprawdza tę samą możliwość co interfejs.

## Wybór środowiska

Ustaw serwerową zmienną `SELLF_DEPLOYMENT_RUNTIME`: `pm2`, `systemd`, `docker`,
`compose`, `coolify`, `vercel`, `netlify` lub `manual`. Nieznana wartość oznacza
instrukcje ręczne. Zmienna wybiera instrukcje, ale nie włącza aktualizacji w miejscu
w kontenerze ani w niekompletnej instalacji.

Bez tej zmiennej Sellf rozpoznaje kolejno Vercel (`VERCEL=1`), Netlify
(`NETLIFY=true`), Coolify (`COOLIFY_RESOURCE_UUID` / `COOLIFY_CONTAINER_NAME`),
kontener (`/.dockerenv` / `/run/.containerenv`), PM2 (`pm_id`) i systemd
(`INVOCATION_ID`). Brak rozpoznania oznacza `manual`. Dostarczony Compose wybiera
`compose`. W zasobach Coolify ustaw `SELLF_DEPLOYMENT_RUNTIME=coolify`, także przy
wdrożeniu Dockerfile albo Compose.

Aktualizacja w miejscu wymaga Linuxa, roota, działającego systemd, wykonywalnego
`/usr/bin/systemd-run`, zapisywalnej instalacji standalone z archiwum, skryptu
aktualizacji, `.env.local` oraz procesu PM2 w `/root/.pm2`. Nazwa procesu odpowiada
katalogowi stosu zawierającego `admin-panel`. Katalog roboczy aplikacji to
`<stos>/admin-panel/.next/standalone/admin-panel`. Tak działa standardowa instalacja
PM2 przez StackPilot. Instalacje ze źródeł, klastry, instalacje bez roota oraz
systemd bez PM2 korzystają ze swojej procedury wdrożenia.

## Odświeżenie szablonów Auth po aktualizacji

**Aktualizator z panelu nie wgrywa szablonów do hostowanego Supabase Auth.** Aktualizuje pliki aplikacji i SQL kluczem service-role projektu; zmiana konfiguracji hostowanego Auth wymaga osobnego tokenu Management API. Skopiowanie HTML z wydania na serwer nie zmienia hostowanych szablonów. Stackpilot może je wgrać tylko wtedy, gdy ma ten token, identyfikator projektu i pliki szablonów; również po takiej aktualizacji sprawdź wynik.

**2027.1.0** zmienia wszystkie pięć szablonów i ich tematy. Zastąp całą piątkę, ustaw tematy podane na stronie [konfiguracji e-maili](/pl/email-setup/) i potwierdź to na **Pulpicie** administratora.

Po aktualizacji do **2026.12.0 lub nowszej**:

1. W Supabase **Authentication → Emails → Templates** zapisz prywatną kopię obecnej treści i tematu wszystkich pięciu szablonów, zanim coś zmienisz. Przechowuj ją poza repozytorium, z dostępem wyłącznie dla operatora. Porównaj teksty zmienione dla sklepu z nowymi plikami.
2. Z **tego samego wydania, które zainstalowałeś**, zastąp pełną treść według tabeli plik → szablon na stronie [konfiguracji e-maili](/pl/email-setup/). Użyj katalogu `supabase/templates/` z paczki wydania lub otagowanych źródeł. Zaktualizuj zarówno **Confirm sign up** (`confirmation.html`), jak i **Magic link** (`magic-link.html`): nowy i istniejący odbiorca korzystają z różnych szablonów. Zachowaj dostarczone linki logowania oraz warunki `access_on_placement`. Ponowne wgranie identycznej treści jest bezpieczne. Nie zmieniaj SMTP, transportu ani pozostałych ustawień Auth.
3. Odczytaj ponownie obie zapisane treści i sprawdź, czy zawierają `access_on_placement`. Przy własnym Auth zastosuj instrukcję adresów URL szablonów z tej samej strony i sprawdź, czy serwowane pliki pochodzą z zainstalowanego wydania.
4. Złóż testowe zamówienia przelewem z natychmiastowym dostępem włączonym i wyłączonym, dla nowego i istniejącego potwierdzonego odbiorcy, po polsku i angielsku. Przeczytaj pierwszy rzeczywisty mail w każdym wariancie: dla potwierdzonego odbiorcy natychmiastowy dostęp ma być opisany jako aktywny, a dla nowego jako dostępny po potwierdzeniu adresu; przy dostępie odroczonym mail ma mówić o dostępie po wpłacie. Sprawdź też link logowania. Udana aktualizacja aplikacji nie dowodzi odświeżenia hostowanych szablonów.

## Procedura wdrożenia

Zapisz tag, adres obrazu lub commit działającej wersji. Aby wrócić, uruchom zapisaną wersję w ten sam sposób. Cofasz tylko kod. Zmiany w bazie zostają. Odtwórz kopię tylko wtedy, gdy poprzednia wersja nie działa ze zmienioną bazą. Odtworzenie kopii usuwa zamówienia złożone po jej wykonaniu.

Zrób kopię bazy, pobierz źródła docelowego wydania i zastosuj migracje
**przed uruchomieniem nowej aplikacji**:

```bash
bunx supabase db push --db-url '<adres-połączenia-z-bazą>'
```

Kontenery, Coolify, Vercel i Netlify **nie wykonują migracji przy starcie**.
Obraz zawiera pliki SQL, lecz jego komenda startowa uruchamia tylko Node.
Supabase jest osobną usługą, także w wariancie full-stack.

| Środowisko | Aktualizacja aplikacji |
| --- | --- |
| StackPilot standalone PM2 | Przycisk w panelu, jeśli jest dostępny. Podpisany skrypt stosuje migracje przez RPC service-role, zastępuje zapisany build, restartuje PM2 i zapisuje konfigurację. |
| Zwykły PM2 ze źródeł | `scripts/deploy.sh` (najnowsze stabilne wydanie albo podany tag): zależności z zamrożonego lockfile, build, przeładowanie PM2 z Twoim `ecosystem.config.js`. |
| Tylko systemd | Zbuduj wydanie jak wyżej, następnie `sudo systemctl restart <twoja-usługa-sellf>` zgodnie z katalogiem roboczym i nazwą w jednostce. |
| `docker run` | Pobierz `ghcr.io/jurczykpawel/sellf:<wersja>` i odtwórz kontener z nowego obrazu, zachowując zmienne, porty oraz sieci. Sam restart pozostawia stary obraz. |
| Compose: docker-simple / full-stack | Jeśli w `.env` jest `SELLF_IMAGE`, w katalogu wydania `v<wersja>` uruchom `scripts/verify-image.sh <wersja>` i zastąp starą linię `SELLF_IMAGE` wypisaną linią. Tylko bez `SELLF_IMAGE` ustaw `SELLF_VERSION=<wersja>` (ta droga pomija sprawdzenie podpisu). W katalogu z `docker-compose.yml` sprawdź, czy `docker compose config --images` pokazuje nowy adres obrazu. Następnie uruchom `docker compose pull sellf` i `docker compose up -d --force-recreate sellf`. |
| Coolify | Zmień tag obrazu albo commit wydania dla builda Dockerfile i wybierz Redeploy. Jeśli w zmiennych zasobu Compose jest `SELLF_IMAGE`, w katalogu wydania `v<wersja>` uruchom `scripts/verify-image.sh <wersja>` i zastąp starą linię `SELLF_IMAGE` wypisaną linią. Tylko bez `SELLF_IMAGE` ustaw `SELLF_VERSION=<wersja>` (ta droga pomija sprawdzenie podpisu). Wdróż zasób ponownie i sprawdź działającą wersję w Ustawienia → System. |
| Vercel | Wdróż źródła wydania z dotychczasowymi zmiennymi projektu; poczekaj na Ready i promuj wdrożenie do produkcji. |
| Netlify | Wdróż źródła wydania z dotychczasowymi zmiennymi strony; poczekaj na Published. |

Po wdrożeniu wybierz sprawdzenie aktualizacji, aby potwierdzić uruchomioną wersję.
Przy aktualizacji w miejscu panel sprawdza wersję po restarcie i zachowuje wynik
błędu skryptu. Niedostępny launcher oznacza błędne żądanie API, a nie przyjętą
aktualizację. Szczegóły niepowodzenia znajdziesz w logu aktualizacji instancji.

Jeśli po aktualizacji widzisz ostrzeżenie, że PM2 nie zapisał listy procesów, po restarcie serwera sklep może się nie uruchomić — ponów polecenie `pm2 save` na koncie, na którym działa PM2.

## Na jakim adresie nasłuchuje aplikacja

Już od aktualizacji do 2026.12.6 skrypt uruchamia aplikację na `127.0.0.1`,
za Twoim reverse proxy. Linia `HOSTNAME` w `.env.local` ma zawsze pierwszeństwo. Gdy `SITE_URL`
odpowiadał przed aktualizacją, a z aplikacją na `127.0.0.1` nie odpowiada (proxy łączy się
z zewnątrz, np. po IPv6 albo z sieci Dockera), skrypt wraca do poprzedniego adresu, zapisuje
ostrzeżenie w logu aktualizacji i kończy ją sukcesem. Tak samo postępuje, gdy `SITE_URL` nie
odpowiadał już przed aktualizacją. Aktualizacja uruchomiona z terminala nie zna poprzedniego adresu,
więc aplikacja nasłuchuje wtedy na wszystkich adresach (`::`). Po nieudanej aktualizacji przywrócona poprzednia wersja, która
nie odpowie na `127.0.0.1` w ciągu minuty, też startuje na poprzednim adresie. Gdy skrypt wraca
do poprzedniego adresu, ogranicz dostęp do portu aplikacji zaporą (zobacz
[Firewall](/pm2-vps/#3-firewall), po angielsku).

## Dwustopniowy aktualizator standalone

Aktualizator 2 sprawdza podpis manifestu zainstalowanym kluczem, wymaganie
`min_updater_version`, sumę i wpisy archiwum, po czym rozpakowuje je do prywatnego
katalogu tymczasowego. Następnie uruchamia `scripts/upgrade.sh` z pobranego wydania
(etap 2), zachowując token, instalację, pliki postępu i logu oraz blokadę instancji.
Panel pokazuje dotychczasowe kroki. Paczki bez etapu 2 korzystają z lokalnego
fallbacku.

Pliki dodane do `public/` w katalogu instalacji (logo, pliki weryfikacyjne) serwuje działający
sklep. Aktualizacja zastępuje ten folder folderem z nowego wydania, więc po niej dodaj je ponownie
(poprzedni folder leży w `.backup/public` do następnej aktualizacji).

Od aktualizacji do 2026.12.7 aktualizator standalone uruchamia nową wersję na
próbę na osobnym porcie lokalnym, zanim podmieni pliki i wykona migracje.
W tym czasie sklep jest niedostępny. Stripe ponowi wysyłkę webhooków.
Jeśli próba się nie powiedzie lub port sklepu będzie zajęty, aktualizator
uruchomi dotychczasową wersję. Przy ponowieniu przerwanej aktualizacji
przywróci ją z kopii. Brakujące ustawienia dopisane do `.env.local` zostaną zachowane.
Jeśli PM2 nie potwierdzi uruchomienia, sprawdź sklep i wykonaj `pm2 status` na serwerze.

Od 2026.12.0 wszystkie brakujące migracje wydania idą jednym wywołaniem RPC, więc
PostgreSQL stosuje je w jednej transakcji. Jeśli którykolwiek plik się nie uda, nie
zostaje żaden z nich ani żaden wpis w rejestrze migracji. Panel podaje nazwę pliku
i błąd bazy, a poprzedni kod wraca na miejsce, zanim nowy wystartuje.
Każdą odpowiedź na wysłane żądanie migracji, także komunikat o błędzie, aktualizator
sprawdza w rejestrze migracji (`supabase_migrations.schema_migrations`). Odpowiedź
mogła zaginąć albo przyjść od serwera pośredniczącego już po zatwierdzeniu zmian.
Bez pytania bazy powrót poprzedniego kodu następuje tylko wtedy, gdy żądanie w ogóle
nie wyszło z serwera.

| Co pokazuje rejestr | Co robi aktualizator |
|---|---|
| wszystkie migracje wydania | uruchamia nową wersję |
| żadnej w dwóch kolejnych odczytach | przywraca poprzedni kod |
| tylko część, albo odpowiedzi nie da się odczytać jako listy wpisów | zostawia aplikację zatrzymaną z kodem `migration_state_unknown` |

W ostatnim przypadku nie wiadomo, czy migracje weszły, więc nie startuje ani stara,
ani nowa wersja. Gdy zatrzymana aplikacja nie odpowiada, panel informuje,
że nie może potwierdzić zakończenia aktualizacji, i odsyła do logu na serwerze.
Pokazuje też ścieżkę, jeśli ją otrzymał. Jeśli według logu wynik migracji jest
nieznany, przed kolejną próbą sprawdź `supabase_migrations.schema_migrations`.
Dokładny zakres wersji i katalog z poprzednim kodem podaje log
aktualizacji. Pusta lub nieczytelna odpowiedź rejestru nie dowodzi, że baza się nie
zmieniła.

Przed zatrzymaniem aplikacji aktualizator włącza przerwę techniczną.
Usuwa swój plik `<stack>/admin-panel/MAINTENANCE` po zakończeniu próby.
Plik zostaje, jeśli wynik migracji jest nieznany (`migration_state_unknown`)
albo nie udało się dokończyć przywracania poprzedniej wersji.
W drugim przypadku ponów aktualizację lub powrót bazy.
Aktualizator pozostawia też plik utworzony przez sprzedawcę.
Zobacz [Przerwa w działaniu](/pl/maintenance/).

Jeśli rejestr nie pokazuje żadnej z oczekiwanych migracji, aktualizator z panelu
sprawdza go ponownie. Po błędzie z kodem SQLSTATE czeka 15 s. Gdy połączenie
się zerwie lub odpowiedź nie zawiera takiego kodu, czeka 70 s, bo baza może
jeszcze zatwierdzić zmiany. Przy niestandardowych, dłuższych limitach czasu
migracja może zakończyć się po drugim odczycie.

Przed podmianą plików aktualizator sprawdza w PM2, czy aplikacja się zatrzymała.
Jeśli zatrzymanie się nie uda, próbuje przywrócić sklep. Gdy przerwiesz aktualizację
przed migracją albo podczas podmiany plików zabraknie miejsca na dysku, aktualizator
przywraca poprzednią wersję, a panel pokazuje błąd. Po rozpoczęciu migracji przerwanie
nie działa i aktualizacja dochodzi do końca. Jeśli proces został zabity albo serwer
stracił zasilanie, ponów aktualizację lub powrót bazy. Zostaw plik `.sellf-swap` i katalog `.backup`
na miejscu. Jeśli aktualizator nie potwierdzi startu, sprawdź `pm2 status`
i dziennik aktualizacji.

Najnowsze wydanie jest ustalane przez przekierowanie `github.com/<repo>/releases/latest`,
a pliki wydania są pobierane z `releases/download/<tag>/`. Żadne z nich nie liczy się
do limitu API GitHuba (60 zapytań na godzinę z jednego adresu), który serwery za
wspólnym NAT-em szybko wyczerpują. Gdy GitHub odmówi albo jest nieosiągalny, panel
pokazuje komunikat GitHuba, kod HTTP, informację, że nic nie zostało zmienione i na
jakiej wersji działa sklep, oraz kiedy ponowić (z `Retry-After` albo czasu odnowienia
limitu, jeśli GitHub je poda). Brak pliku w wydaniu i zły podpis mają osobne komunikaty.

Po nieudanej próbie można od razu spróbować ponownie. Panel odmawia tylko wtedy, gdy
aktualizacja trzyma blokadę instancji, albo przez kilka sekund od uruchomienia
(podwójne kliknięcie), chyba że to uruchomienie już się nie powiodło.

Zmiany działają od aktualizacji następującej po instalacji 2026.12.0: pierwsze
przejście wykonuje jeszcze wcześniej zainstalowany aktualizator.

## Aktualizacja z 2026.10.6 lub starszej

2026.12.0 wymaga aktualizatora 2, instalowanego przez 2026.11.0. Jeśli Twoja
instalacja PM2 działa na 2026.10.6 lub starszej wersji, najpierw zainstaluj
**pakiet 2026.11.0** z aktualnego lokalnego repozytorium Stackpilot. Zastąp
`<server>` aliasem SSH serwera; przy kilku sklepach dodaj `--instance=<instance>`,
aby wybrać sklep:

```bash
curl -fL -o ./sellf-build-2026.11.0.tar.gz \
  https://github.com/jurczykpawel/sellf/releases/download/v2026.11.0/sellf-build.tar.gz
./local/deploy.sh sellf --ssh=<server> --update --build-file=./sellf-build-2026.11.0.tar.gz
```

Gdy sklep działa już na 2026.11.0, uruchom zwykłą aktualizację z panelu do
2026.12.0. W pierwszym kroku wskaż paczkę jak wyżej: samo `--update` bez
`--build-file` pobiera najnowsze wydanie, którym może już być 2026.12.0.

Na 2026.10.6 komunikat „No sellf-build.manifest asset found in latest release…”
jest spodziewany, gdy najnowsze wydanie wymaga aktualizatora 2. Stary aktualizator
zatrzymuje się przed zmianą kodu i bazy. Użyj wskazanej wyżej paczki 2026.11.0,
zamiast ponawiać tę samą aktualizację z panelu.

## Źródło informacji o wydaniach

Opcjonalna serwerowa zmienna `SELLF_UPDATE_CHECK_URL` wskazuje mirror informacji
albo lokalną atrapę w formacie JSON wydań GitHub. Domyślnie wersja pochodzi
z przekierowania github.com do ostatniego wydania; opis zmian jest dodawany, gdy
odpowie API GitHuba, a w przeciwnym razie pomijany. Limit każdego żądania to pięć sekund.
Zmienna zmienia wyłącznie powiadomienia: `upgrade.sh` nadal pobiera oficjalne
pliki i weryfikuje podpis zainstalowanym kluczem. Mirror powinien pokazywać
wyłącznie wydania istniejące na GitHub.

## Testy regresji

Uruchom `cd admin-panel && bun run test:upgrade-matrix`. Wymagania, osobne porty,
sprzątanie i ograniczenia opisuje
[README testów](https://github.com/jurczykpawel/sellf/blob/main/admin-panel/tests/upgrade-matrix/README.md).

## Zakres kopii przed aktualizacją

Aktualizator z panelu zapisuje poprzedni kod w `.backup`. Usuwa dawny plik `.backup/.env.local` i pomija pliki `.env.local` również w podkatalogach. Przy automatycznym cofnięciu wersji używa bieżącego pliku `.env.local` z katalogu instalacji.

Jeśli cofasz wersję ręcznie, zatrzymaj aplikację i przywróć tylko pliki aplikacji. Zostaw `.env.local` w katalogu instalacji. Skopiuj go obok `server.js` w `.next/standalone/admin-panel` (w starszych wersjach w `.next/standalone`), a następnie uruchom aplikację z aktualnymi zmiennymi środowiskowymi.

Od wersji 2026.12.7 aktualizator z panelu próbuje zapisać kopię bazy przed przerwą. Jeśli baza odrzuci eksport, aktualizacja trwa dalej, a panel i dziennik ostrzegają o braku pliku. Przy jednej aktualizacji, z 2026.12.6 na 2026.12.7, otwarty panel jest jeszcze stary i nie pokaże tego ostrzeżenia: sprawdź dziennik aktualizacji albo katalog `.database-backups/`. Ostrzeżenie w panelu działa od następnej aktualizacji. Kopia w bazie powstaje niezależnie. Błąd lokalny, niezgodna suma kontrolna lub utrata połączenia przerywa aktualizację, a sklep nadal działa. W katalogu instalacji w `.database-backups/` zostają dwa ostatnie sprawdzone pliki gzip (`.jsonl.gz`). Zawierają dane klientów, zamówienia, ustawienia, konta, skróty haseł, tożsamości i dane MFA. Ogranicz dostęp do serwera i szyfruj kopie przenoszone poza serwer. Pliki nie są szyfrowane i nie obejmują plików Storage ani aktywnych sesji. Zachowaj też osobną, sprawdzoną kopię Supabase.

Przy przejściu z 2026.12.7 na 2027.1.0 aktualizator tworzy dodatkową kopię w transakcji migracji. Jeśli nowa wersja nie wystartuje, próbuje przywrócić bazę przed uruchomieniem poprzedniej wersji. Nowe zamówienie, zwrot, konto lub inna zmiana danych blokuje powrót bazy. Wyjątkiem są liczniki limitów zapytań. Baza może zostać w nowej wersji również przy różnicy struktury, braku wzorca, aktualizacji ze starszej wersji lub przekroczeniu limitu czasu. Gdy sklep przechodzi na 2027.1.0 od razu z wersji 2026.12.6 lub starszej, aktualizator próbuje tylko zapisać kopię w pliku. Jeśli baza odrzuci eksport, aktualizacja trwa dalej bez żadnej kopii bazy, dlatego najpierw zrób kopię w Supabase. Wynik i ścieżkę pliku znajdziesz w dzienniku. Jeśli rejestr nie potwierdzi wyniku, sklep pozostanie zatrzymany. Gdy bazy nie da się przywrócić, komunikat po udanej aktualizacji albo po nieudanym starcie podaje powód i plik kopii. Przy aktualizacji z 2026.12.7 otwarty panel jest jeszcze stary i po udanej aktualizacji tego nie pokaże, więc sprawdź dziennik aktualizacji.

**Jeśli działa wersja 2026.12.7, a baza pozostała w wersji 2027.1.0**, ponów aktualizację. Aktualizator pominie wykonaną migrację i zachowa zamówienia złożone od tego czasu. Uruchomienie aplikacji nie wyłącza przerwy technicznej ustawionej przez sprzedawcę. W czasie takiej przerwy sklep nie przyjmuje zamówień. Po przywróceniu kodu 2026.12.7 nie można już użyć `--restore-database` do cofnięcia tej aktualizacji.

**Powrót na żądanie usuwa późniejsze zmiany w sklepie.** W katalogu instalacji uruchom `bash scripts/upgrade.sh --restore-database "$PWD"`. Sprawdź liczbę nowych zamówień i kont oraz listę zmienionych tabel. Wpisz `RESTORE` tylko wtedy, gdy zgadzasz się na utratę zmian.

Aktualizator włączy przerwę techniczną i zatrzyma aplikację. Następnie zapisze i sprawdzi nową kopię, poda ścieżkę pliku i dopiero wtedy przywróci bazę. Jeśli kopia się nie uda albo przerwiesz polecenie (Ctrl+C, zamknięty terminal), zanim zacznie się powrót bazy, aktualizator anuluje powrót, spróbuje przywrócić sklep i usunie utworzony przez siebie plik przerwy. Gdy powrót bazy już trwa, przerwanie nie działa i polecenie dochodzi do końca. Jeśli startu nie udało się potwierdzić, sprawdź `pm2 status` i dziennik aktualizacji.

Nowe zamówienia zostaną tylko w tym pliku. Sklep nie użyje ponownie ich numerów. Nowe konta nadal pozwolą się zalogować, ale znikną ich nowe profile, zakupy i dostępy.

Jeśli zmieni się liczba nowych zamówień lub kont albo dane w kolejnej tabeli sklepu, ponów polecenie, żeby sprawdzić nowy podgląd i zapisać świeżą kopię. Od chwili rozpoczęcia kopii nawet zmiana w tabeli już widocznej na liście zatrzyma powrót. Odświeżenie sesji nie blokuje powrotu.

Aktualizator sprawdza również strukturę, zależności zewnętrzne i rejestr migracji. Automatyczny powrót zawsze wymaga niezmienionych danych. Jeśli wynik jest nieznany, pozostaw sklep zatrzymany i ponów polecenie, gdy rejestr będzie dostępny. Jeśli rejestr i struktura bazy odpowiadają wersji 2026.12.7, polecenie przywróci tylko zgodny kod.

Potrzebujesz poprzedniego kodu w `.backup` i odpowiadającej mu kopii w bazie. Sam plik JSONL nie wystarczy. Kopia w bazie zawiera dane klientów i pozostaje w schemacie `sellf_backup`, dopóki kolejna aktualizacja nie zastąpi kopii kodu, nawet jeśli nie ma nowych migracji. Aby usunąć ją wcześniej i zrezygnować z powrotu bazy, wykonaj poniższe polecenia w edytorze SQL Supabase poza czasem aktualizacji.

```sql
BEGIN;
DROP FUNCTION IF EXISTS public.sellf_return(boolean,jsonb);
DROP SCHEMA IF EXISTS sellf_backup CASCADE;
COMMIT;
```

2026.12.0 zawiera jedną scaloną migrację po migracjach 2026.11.0. Używaj plików z docelowego wydania. Nie kopiuj historycznych migracji rozwojowych do instalacji.

## Kandydaci do wydania

Kandydat ma wersję `2026.12.0-rc.1` (tag Git `v2026.12.0-rc.1`) i jest publikowany jako prerelease. Zwykły aktualizator w panelu śledzi stabilne wydania i odmawia instalacji RC. Na instalacji testowej wybierz konkretny pakiet RC przez `--build-file` Stackpilota albo dokładny tag obrazu kontenera. Obrazy RC nie zmieniają `latest` ani miesięcznego aliasu. Po testach zainstaluj odpowiadające wydanie stabilne zwykłą procedurą wdrożenia.

## Dla kontrybutorów

Aktualizacje bibliotek i obrazów Docker są grupowane co miesiąc, a GitHub Actions co kwartał. Obowiązuje 14 dni oczekiwania i limit jednego otwartego PR na wpis ekosystemu. Aktualizacje minor i patch bibliotek produktu trafiają do grupy; major wymaga osobnej decyzji o wydaniu. Klasyfikacja i etykiety PR nie uruchamiają automatycznego scalania. Przed scaleniem przejrzyj zmiany i uruchom odpowiednie kontrole.

Archiwa wydania i manifesty obrazów są podpisywane w osobnych zadaniach chronionego środowiska `release`. Zadania podpisujące sprawdzają manifest i tag wydania bez pobierania ani uruchamiania kodu repozytorium. Dla osób hostujących Sellf klucz, nazwy plików i sposób sprawdzania podpisu pozostają takie same. Zobacz [weryfikację wydania](/pl/deployment/).
