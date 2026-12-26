---
title: "Wdrożenie Sellfa na Vercel albo Netlify (one-click)"
description: "Wymagany czas: ~15 minut jeśli masz już konta GitHub, Supabase, Stripe i Vercel/Netlify. Dodaj 5-10 minut za każde konto które trzeba założyć."
---

Włącz **Confirm Email** w Supabase i zainstaluj oba szablony: confirmation oraz magic-link. Zakupy gościa trafiają na konto po potwierdzeniu adresu użytego przy zakupie. Zobacz [konfigurację e-maili](/pl/email-setup/#włącz-potwierdzanie-adresów-e-mail).

> Aktualizacje z panelu: [obsługiwane środowiska, wykrywanie i migracje](/pl/ui-upgrades/). Kontenery nie wykonują migracji przy starcie.


**Język:** 🇵🇱 Polski · [🇬🇧 English](/deployment-vercel-netlify/)


Wymagany czas: **~15 minut** jeśli masz już konta GitHub, Supabase, Stripe i Vercel/Netlify. Dodaj 5-10 minut za każde konto które trzeba założyć.

Ten przewodnik opisuje przyciski "Deploy" w README z Vercel/Netlify. Dla VPS/PM2 zobacz [DEPLOYMENT-MIKRUS.md](/deployment-mikrus/). Dla samodzielnego Dockera zobacz [FULL-STACK.md](/full-stack/).

> **Pierwszy raz wdrażasz oprogramowanie?** Zobacz [QUICK-START.md](/pl/quick-start/) — wersję bez używania terminala, klik-po-kliku.

## Co będziesz miał na końcu

Działający sklep Sellf pod `https://twoj-projekt.vercel.app` (albo `.netlify.app`), połączony z:
- **Supabase Free** — baza danych, autoryzacja, storage (500 MB bazy, 50k MAU)
- **Stripe test mode** — przetwarzanie fałszywych płatności (`4242 4242 4242 4242`)
- **Vercel Hobby** albo **Netlify Starter** — hosting (darmowy dla użytku osobistego)

Żeby później przejść z trybu testowego na prawdziwe płatności, zamieniasz `sk_test_…` / `pk_test_…` na `sk_live_…` / `pk_live_…` i tworzysz nowy webhook na Stripe Dashboard (tryb live).

## Limity darmowych planów

| Usługa | Plan | Limity | Uważaj na |
|---------|------|--------|---------------|
| Vercel Hobby | darmowy | 100 GB transferu, 1M wywołań funkcji, 4h aktywnego CPU, 1M edge requestów, 5k transformacji obrazów, 1 seat | **Tylko do użytku osobistego, niekomercyjnego** (w praktyce rzadko egzekwowane dla małych sklepów). Twarde limity (bez nadwyżek — sklep zwraca 503 po wyczerpaniu). Dla ścisłej zgodności z regulaminem dla sklepu komercyjnego — Vercel Pro ($20/mies) — albo obejdź problem ścieżką własnego VPS (~$5/mies). Pełna tabela + niuanse w [QUICK-START.md](/pl/quick-start/#vercel-hobby--co-jest-w-darmowym-planie-i-kiedy-uderza-w-twardy-stop). |
| Netlify Starter | darmowy | 100 GB transferu, 300 minut buildów/miesiąc, 125k wywołań funkcji | Spokojnie wystarczy dla małego sklepu |
| Supabase Free | darmowy | 500 MB bazy, 1 GB storage, 50k MAU | Hojny na lata dla typowego małego sklepu. Aktualizuj do Pro ($25/mies) gdy zbliżasz się do limitu bazy lub MAU, albo chcesz codzienne automatyczne backupy. |
| Stripe test mode | darmowy | nielimitowane | Żadne prawdziwe pieniądze nie ruszają się aż przełączysz na `sk_live_…` |

---

## Krok 1 — Wygeneruj trzy sekrety lokalnie (1 min)

Sellf nie wystartuje w produkcji bez nich. Uruchom w terminalu:

```bash
echo "CHECKOUT_BINDING_SECRET=$(openssl rand -base64 32)"
echo "APP_ENCRYPTION_KEY=$(openssl rand -base64 32)"
echo "LOGINWALL_SECRET=$(openssl rand -hex 32)"
```

Zachowaj wynik pod ręką — wkleisz każdą wartość do formularza w Kroku 4.

> **Po co?** `CHECKOUT_BINDING_SECRET` podpisuje HMAC wiążący sesję checkout Stripe z konkretną parą (użytkownik, produkt), blokując manipulację metadanymi. `APP_ENCRYPTION_KEY` szyfruje klucze API Stripe i GUS przechowywane w panelu admina. `LOGINWALL_SECRET` podpisuje token przekierowania dla bramki dostępu do treści per-produkt — pamiętaj, że ten snippet tylko chowa stronę w przeglądarce odwiedzającego, więc do pobierania plików, płatnych materiałów i wszystkiego, co dzieje się na Twoim serwerze, użyj blokowania elementów z jego weryfikacją po stronie serwera. Nigdy nie trzeba ich zmieniać chyba że podejrzewasz wyciek.

## Krok 2 — Utwórz projekt Supabase (3 min)

Masz tu dwie ścieżki. Wybierz jedną:

### Ścieżka A — integracja Vercel-Supabase (tylko Vercel, mniej pisania)

Po kliknięciu Deploya w Kroku 4 i ukończeniu wdrożenia, otwórz projekt w dashboardzie Vercel → **Storage → Connect Database → Supabase**. Vercel utworzy projekt Supabase i automatycznie wstrzyknie trzy zmienne (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` — Sellf czyta wszystkie te nazwy). Wciąż musisz pobrać **project ref** + **hasło do bazy** z dashboardu Supabase do Kroku 6.

Jeśli wybierzesz tę ścieżkę, pomiń 4 zmienne Supabase w formularzu Kroku 4 i zostaw puste — Vercel je wypełni po dodaniu integracji.

### Ścieżka B — Utwórz projekt ręcznie (działa dla Vercel i Netlify)

1. Wejdź na **https://supabase.com/dashboard** i zaloguj się (GitHub działa).
2. Kliknij **New project** → wypełnij:
   - **Name:** `sellf` (albo cokolwiek)
   - **Database password:** kliknij "Generate a password" i **zapisz w menedżerze haseł** — przyda się w Kroku 6.
   - **Region:** wybierz blisko klientów (`eu-central-1` dla EU, `us-east-1` dla USA)
   - **Plan:** Free
3. Poczekaj ~2 minuty na provisioning.
4. W **Settings → API** skopiuj te trzy wartości:
   - `Project URL` → `SUPABASE_URL`
   - klucz `anon` `public` → `SUPABASE_ANON_KEY`
   - klucz `service_role` → `SUPABASE_SERVICE_ROLE_KEY` (trzymaj w tajemnicy — omija RLS)
5. Zanotuj **project ref** (string po `/project/` w URLu, wygląda jak `abcdefghijklmn`). Przyda się w Kroku 6.

**Bezpieczeństwo logowania (wymagane):** w Supabase Auth ustaw **10-cyfrowy** kod z maila, ważność linków **30 minut** (1800 s) i **CAPTCHA** (Turnstile albo hCaptcha). Kroki dla Cloud i własnego serwera: [ustawienia bezpieczeństwa logowania](/pl/email-setup/#ustawienia-bezpieczeństwa-logowania-w-supabase-auth).

## Krok 3 — Pobierz testowe klucze API Stripe (2 min)

1. Wejdź na **https://dashboard.stripe.com/test/apikeys** i zaloguj się (albo zarejestruj — bez konta bankowego dla trybu testowego).
2. Upewnij się że przełącznik **Test mode** w prawym górnym rogu jest WŁĄCZONY.
3. Skopiuj:
   - **Publishable key** (`pk_test_…`) → `STRIPE_PUBLISHABLE_KEY`
   - **Secret key** (`sk_test_…`) → `STRIPE_SECRET_KEY` (najpierw kliknij "Reveal")

Tyle. **Nie** musisz tworzyć webhooka w Stripe Dashboard — Sellf zrobi to za Ciebie jednym kliknięciem po deployu (Krok 7).

## Krok 4 — Kliknij Deploy (2 min)

Z [README](https://github.com/jurczykpawel/sellf/blob/main/README.md) kliknij **Deploy with Vercel** albo **Deploy to Netlify**.

Zostaniesz poproszony o autoryzację platformy w swoim GitHubie, wybór nazwy projektu i wypełnienie zmiennych środowiskowych. Wklej:

| Zmienna | Wartość |
|----------|-------|
| `SUPABASE_URL` | z Kroku 2 |
| `SUPABASE_ANON_KEY` | z Kroku 2 |
| `SUPABASE_SERVICE_ROLE_KEY` | z Kroku 2 |
| `STRIPE_SECRET_KEY` | `sk_test_…` z Kroku 3 |
| `STRIPE_PUBLISHABLE_KEY` | `pk_test_…` z Kroku 3 |
| `SELLF_ADMIN_EMAIL` | zalecane: Twój adres e-mail |
| `SITE_URL` | **najlepsze zgadnięcie** na razie: `https://<twoja-nazwa-projektu>.vercel.app` albo `.netlify.app` — naprawisz później jeśli źle |
| `CHECKOUT_BINDING_SECRET` | z Kroku 1 |
| `TRUSTED_PROXY` | dosłownie `true` |
| `CLIENT_IP_HEADER` | na Netlify: `x-nf-client-connection-ip` |
| `APP_ENCRYPTION_KEY` | z Kroku 1 |
| `LOGINWALL_SECRET` | z Kroku 1 |

### Netlify: sekrety tylko w produkcji

Deploy preview i deploy z gałęzi uruchamiają kod, którego nikt jeszcze nie sprawdził.
`netlify.toml` zatrzymuje oba przed budowaniem aplikacji, ale pull request może zmienić ten plik,
więc właściwą ochroną są zmienne: w **Site configuration → Environment variables** ustaw
`SUPABASE_SERVICE_ROLE_KEY`, `STRIPE_SECRET_KEY`, `APP_ENCRYPTION_KEY`, `CHECKOUT_BINDING_SECRET`
i `LOGINWALL_SECRET` tylko dla kontekstu **Production**, a politykę niezaufanych deployów zostaw
na **Require approval**.

### Adres klienta

Limity i blokady żądań liczą adres IP odwiedzającego. Wpisz w `CLIENT_IP_HEADER` nagłówek, który ustawia Twoja platforma albo pośrednik:

| Hosting | `CLIENT_IP_HEADER` |
|---|---|
| Netlify | `x-nf-client-connection-ip` |
| Za Cloudflare | `cf-connecting-ip` |
| nginx ustawiający `X-Real-IP` | `x-real-ip` |

Bez zmiennej liczy się ostatni wpis `X-Forwarded-For`, a potem `X-Real-IP`. Gdy adres nie przychodzi, odwiedzających rozróżniają nagłówki przeglądarki, wszyscy razem mają limit 20 razy wyższy, a audyt bezpieczeństwa pokazuje ostrzeżenie.

> **Uwaga:** serwer za Cloudflare ma przyjmować ruch tylko od Cloudflare. Kto dotrze do niego bezpośrednio, sam wpisze `cf-connecting-ip`.

Kliknij **Deploy**. Build trwa 3-5 minut.

> **Uwaga:** Gdy build się skończy, URL deploya na Vercel/Netlify jest pokazany, ale aplikacja zwróci **500 na każdej stronie**. Tak ma być — baza jest pusta. Kontynuuj do Kroku 5.

## Krok 5 — Zanotuj URL deploya

Skopiuj URL który Vercel/Netlify Ci dał. Przykłady:
- `https://sellf-abc123.vercel.app`
- `https://sellf.netlify.app`

Użyjesz go w Krokach 6 i 7.

## Krok 6 — Zaaplikuj migracje bazy (3 min)

Sellf dostarcza migracje tworzące tabele, funkcje RPC i polityki RLS. Użyj kompletu plików z docelowego wydania. Button deploya ich nie uruchamia — Ty to robisz, raz, z lokalnego komputera.

```bash
# W świeżym terminalu, gdziekolwiek:
git clone https://github.com/jurczykpawel/sellf.git
cd sellf

# Zaloguj się do Supabase (otworzy przeglądarkę):
npx supabase login

# Połącz checkout z projektem (użyj project ref z Kroku 2):
npx supabase link --project-ref <TWOJ_PROJECT_REF>
# Spyta o hasło do bazy z Kroku 2.

# Wypchnij migracje:
npx supabase db push
```

Oczekiwany wynik: `Applying migration ... done` dla każdej brakującej migracji. Łączny czas ~1 minuta.

> **Jeśli nie chcesz instalować Supabase CLI:** otwórz https://supabase.com/dashboard/project/<ref>/sql/new, potem wklej każdy plik `.sql` z `supabase/migrations/` chronologicznie i kliknij **Run**. Dużo wolniejsze; CLI rekomendowane.

Po migracjach odśwież URL deploya. Strona powinna się załadować (już bez 500). Zobaczysz "Powered by Sellf" — to Twój żywy sklep.

## Krok 7 — Rejestracja + webhook Stripe (1 min, 1 klik)

1. Otwórz `https://<twoj-deploy>/login` → zarejestruj się emailem. Kliknij magic link ze skrzynki. **Gdy `SELLF_ADMIN_EMAIL` jest ustawiona, adminem może zostać tylko ten adres; gdy jest pusta, pierwsze konto z potwierdzonym adresem.**
2. W panelu admina otwórz **Ustawienia → Płatności** (albo `/dashboard/settings`).
3. Znajdź sekcję **Webhook Endpoint** i kliknij **Utwórz webhook**.
4. To wszystko. Sellf wywołuje API Stripe za Ciebie: tworzy webhook endpoint wskazujący na URL Twojego deploya, subskrybuje wszystkie potrzebne eventy i zapisuje signing secret zaszyfrowany w Supabase. Bez kopiowania `whsec_…`, bez wycieczki do Stripe Dashboard.

> **Dlaczego działa:** Sellf czyta signing secret z bazy w pierwszej kolejności, env var jako fallback. Kliknięcie w adminie zapisuje go zaszyfrowanego w `stripe_configurations`, więc env var `STRIPE_WEBHOOK_SECRET` w ogóle nie jest potrzebny.

Jeśli źle zgadnąłeś `SITE_URL` w Kroku 4: popraw teraz w env settings platformy i zrób redeploy. URL webhooka jest budowany z `SITE_URL`, więc musi być poprawny zanim klikniesz **Utwórz webhook**.

## Krok 8 — Smoke test (2 min)

Jesteś już zalogowany jako admin z Kroku 7. Teraz weryfikujesz że prawdziwa płatność trafia.

1. Otwórz `https://<twoj-deploy>/` — strona główna Sellfa się ładuje, bez 500.
2. Idź na **/dashboard/products** → **Dodaj produkt** → wypełnij produkt testowy z `price = 5` USD → zapisz.
3. Kliknij slug produktu żeby otworzyć stronę publiczną, potem **Buy**. Użyj testowej karty Stripe: `4242 4242 4242 4242`, dowolna przyszła data ważności, dowolny CVC.
4. Po płatności powinieneś trafić na stronę sukcesu, zobaczyć produkt w **/my-products** i transakcję w **/dashboard/payments** (webhook zarejestrowany w Kroku 7 jest tym co tworzy ten wiersz).

Jeśli wszystko działa — jesteś live. 🎉

---

## Krok 9 — Podłącz własną domenę (opcjonalnie, ~5 min)

Zarówno Vercel Hobby jak i Netlify free pozwalają wskazać własną domenę (np. `shop.example.com` lub apex `example.com`) na deploy. Darmowy SSL przez Let's Encrypt automatycznie.

### Vercel

1. **Project → Settings → Domains → Add Domain** → wpisz domenę → **Add**.
2. Vercel pokazuje rekordy DNS do ustawienia u dostawcy:
   - **Apex** (`example.com`): rekord `A` → `76.76.21.21`
   - **Subdomena** (`shop.example.com`): rekord `CNAME` → `cname.vercel-dns.com`
3. Dodaj rekord u dostawcy DNS (Cloudflare, Namecheap, OVH itd.). Propagacja zwykle 1–10 min.
4. W Vercelu domena przeskakuje na **Valid Configuration**, cert SSL pobierany automatycznie (~30 s).

### Netlify

1. **Site → Domain management → Add custom domain** → wpisz domenę → **Verify**.
2. Dwie opcje u dostawcy DNS:
   - **Użyj Netlify DNS** (najprościej): zmień nameservery na Netlify, oni ogarniają resztę.
   - **Użyj swojego DNS**: dodaj `CNAME` dla subdomen (lub `ALIAS`/`ANAME` dla apex) wskazujący na `twoj-sklep.netlify.app`.
3. Netlify sam provisionuje cert Let's Encrypt gdy DNS się rozpropaguje (~1–5 min).

### Nie zapomnij — zaktualizuj dwie zmienne env

Gdy domena żyje, zmień obie w dashboard platformy:

```env
SITE_URL=https://shop.example.com
NEXT_PUBLIC_SITE_URL=https://shop.example.com
```

Wymuś redeploy żeby nowe wartości się załapały.

### Webhook Stripe nadal działa — nic nie trzeba ruszać

URL webhooka ustawiony w **Kroku 7** wskazuje na domyślny URL platformy (`*.vercel.app` / `*.netlify.app`). Ten URL **żyje wiecznie** po dodaniu własnej domeny — oba URL-e prowadzą do tego samego deploymentu Sellf, więc POST-y od Stripe lądują w appce dokładnie tak samo.

Webhook trzeba zaktualizować **tylko** jeśli dodatkowo włączysz w Vercelu "Redirect default domain to custom domain" (domyślnie wyłączone). Redirect łamie weryfikację podpisu Stripe — wtedy w **Stripe Dashboard → Developers → Webhooks** → endpoint → **Update endpoint URL** → zmień na `https://shop.example.com/api/webhooks/stripe`. Signing secret (`STRIPE_WEBHOOK_SECRET`) zostaje ten sam — nie rotuj.

> **Przypomnienie ToS Vercel Hobby:** Hobby jest do użytku osobistego / niekomercyjnego. Custom domain technicznie dozwolony, ale sklep komercyjny w skali powinien przejść na Vercel Pro ($20/mies) lub ścieżkę własnego VPS. Netlify free nie ma klauzuli non-commercial.

---

## Rozwiązywanie problemów

### Vercel: każda strona zwraca 404 zaraz po deployu

Jeśli `/`, `/en`, `/api/health` wszystko zwraca `HTTP 404` z `x-vercel-error: NOT_FOUND`, deploy się udał ale Vercel nie wykrył projektu jako Next.js. Potwierdź wchodząc w **Settings → Build & Deployment** w dashboardzie Vercel — "Framework Preset" powinien mówić `Next.js`. Jeśli mówi `Other` albo jest puste, ustaw na `Next.js` i redeploy.

(To się dzieje gdy projekt jest utworzony z CLI z `--yes` zamiast przez URL clone. URL clone obsługuje framework detection automatycznie; CLI czasem nie.)

### Vercel: każda strona zwraca 401 z loginem Vercel SSO

Trafiłeś na **Vercel Authentication** (dawniej "Deployment Protection"), włączoną domyślnie dla nowych projektów Hobby, blokująca anonimowy ruch do wszystkich URL `*.vercel.app`. Wyłącz w **Settings → Deployment Protection → Vercel Authentication → Disabled** (albo przez CLI: `vercel project protection disable <name> --sso`).

URL clone nie włącza tego dla aliasów produkcyjnych — ale jeśli tworzysz projekt przez CLI, musisz wyłączyć ręcznie.

### Netlify + Next.js 16

`@netlify/plugin-nextjs@5.15.11` nie deklaruje peer dependency na Next.js, więc z manifestu nie wiadomo czy Next 16 jest wspierany. **Zweryfikowano że działa w praktyce** (2026-05-26): czysty deploy Sellfa na Netlify buduje się w ~55 sekund i serwuje wszystkie routes poprawnie. Nie trzeba specjalnej konfiguracji ponad to co jest w `netlify.toml`.

Jeśli przyszła wersja Sellfa zaktualizuje Next.js i plugin się popsuje, typowy objaw to błąd builda referencujący brakujące eksporty z `next/server` albo podobnie. Albo tymczasowo zdowngrade'uj Sellfa, albo przerzuć się na Vercel.

### Aplikacja pada od razu po deployu z "Refusing to start: CHECKOUT_BINDING_SECRET is not set"

Pominąłeś Krok 1 albo zostawiłeś pole puste. Wygeneruj sekret i dodaj przez env vars Vercel/Netlify, potem redeploy.

### Aplikacja pada z "Refusing to start: TRUSTED_PROXY is not 'true'"

Ustaw `TRUSTED_PROXY` dosłownie na `true` (małymi literami, bez cudzysłowów). Vercel i Netlify są oba reverse proxy, więc to jest obowiązkowe.

### Każda strona zwraca 500 po Kroku 4

Krok 6 (migracje) jeszcze nie zrobiony. Aplikacja jest uruchomiona ale baza pusta. Uruchom `npx supabase db push`.

### Webhook Stripe pokazuje "400 Bad Request" w dashboardzie Stripe

Zmienna `STRIPE_WEBHOOK_SECRET` nie pasuje do sekretu w aktywnym endpoincie webhook. Skopiuj ponownie z dashboardu Stripe i zaktualizuj zmienną, potem redeploy.

### Magic linki nigdy nie przychodzą na maila

Darmowy plan Supabase używa SMTP relay o niskim priorytecie. Dwa fixy:
- Sprawdź folder spam (Gmail agresywnie filtruje)
- W Supabase Dashboard → **Authentication → Emails → SMTP Settings** skonfiguruj własny SMTP (Resend, SendGrid, Postmark) — i tak rekomendowane dla produkcji

### Projekt Supabase pauzuje się po tygodniu

Zachowanie darmowego planu. Opcje:
- Aktualizacja do **Supabase Pro** ($25/miesiąc) — rekomendowane jeśli Sellf ma żywych klientów
- Utrzymuj ruch — codzienny ping na dowolny endpoint liczy się jako activity
- Self-host Supabase ([FULL-STACK.md](/full-stack/))

### Chcę przejść na żywo (prawdziwe płatności)

1. W Dashboardzie Stripe wyłącz przełącznik **Test mode**.
2. Wypełnij weryfikację konta (nazwa firmy, adres, konto bankowe, dokument tożsamości).
3. Poczekaj aż Stripe zatwierdzi (zwykle kilka minut dla osobistych, kilka godzin dla firmowych).
4. Po zatwierdzeniu wygeneruj klucze API w trybie Live (`sk_live_…`, `pk_live_…`).
5. Utwórz nowy endpoint webhook wskazujący na ten sam URL `/api/webhooks/stripe`, w trybie **Live**.
6. Zaktualizuj `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` na wartości live.
7. Redeploy.

Baza Supabase zostaje ta sama — płatności testowe i live są obok siebie w `payment_transactions` (kolumna `livemode` je odróżnia).

---

## Dodatek: w pełni zautomatyzowany deploy (dla agentów / CI)

> **Uwaga:** Skryptowana ścieżka poniżej ustawia `STRIPE_WEBHOOK_SECRET` przez env vars bo Stripe CLI zwraca secret w plain text po `webhook_endpoints create`. To działa, ale w manualnym flow powyżej używamy prostszej ścieżki DB-config (admin klika **Utwórz webhook** i secret jest trzymany zaszyfrowany w Supabase). Obie kończą się tak samo — wybierz która Ci pasuje do kontekstu.


### Najkrótsza ścieżka — użyj skryptów StackPilot

[StackPilot](https://github.com/jurczykpawel/stackpilot) dostarcza gotowe instalatory robiące wszystko z tego przewodnika automatycznie:

```bash
# Vercel + Supabase Cloud + Stripe test mode
./apps/sellf/install-vercel.sh --repo-path /sciezka/do/sellf

# Netlify + Supabase Cloud + Stripe test mode
./apps/sellf/install-netlify.sh --repo-path /sciezka/do/sellf

# Reużyj integracji Vercel "Connect Database → Supabase":
#   1. W UI Vercel: Storage → Connect Database → Supabase (tworzy projekt)
#   2. Zanotuj project URL, anon/service_role keys, project ref, hasło bazy
#   3. Uruchom:
./apps/sellf/install-vercel.sh --repo-path /sciezka/do/sellf \
    --skip-supabase \
    --supabase-url https://<ref>.supabase.co \
    --supabase-anon <jwt> --supabase-svc <jwt> \
    --supabase-ref <ref> --db-password <pwd>
```

Każdy skrypt wypisuje żywy URL + zapisuje wartości do `.env.deploy.<project>` po sukcesie.

### Albo zrób ręcznie

Pełna sekwencja komend bash w wersji angielskiej tego dokumentu ([DEPLOYMENT-VERCEL-NETLIFY.md](/deployment-vercel-netlify/#appendix-fully-scripted-deploy-for-agents--ci)).

---

## A co z plikiem `.env.example`?

[`.env.example`](https://github.com/jurczykpawel/sellf/blob/main/admin-panel/.env.example) wymienia każdą opcjonalną zmienną którą Sellf wspiera (~30 ich). Zmienne powyżej to minimum wymagane do działającego deploya produkcyjnego. Opcjonalne rzeczy które możesz chcieć później:

| Zmienna | Co dodaje |
|----------|--------------|
| `ALTCHA_HMAC_KEY` | Samodzielnie hostowana CAPTCHA na checkoucie i przy logowaniu magic-linkiem (bez Cloudflare) — `openssl rand -hex 32` |
| `CLOUDFLARE_TURNSTILE_SITE_KEY` + `CLOUDFLARE_TURNSTILE_SECRET_KEY` | Cloudflare Turnstile CAPTCHA zamiast ALTCHA |
| `GUS_API_KEY` | Auto-uzupełnianie danych firm GUS na checkoucie (rynek PL) |
| `OAUTH_PROVIDERS` | Dodaj logowanie Google/GitHub/Discord obok magic linków |
| `SELLF_EMBED_ALLOWED_ORIGINS` | Jeśli osadzasz checkout na zewnętrznych stronach, wypisz tu domeny |
| `NEXT_PUBLIC_SELLF_ALLOWED_DOWNLOAD_DOMAINS` | Jeśli hostujesz pliki produktów na własnym CDN |

### Jak działa captcha i magic linki

Sellf sam weryfikuje skonfigurowanego wyżej dostawcę captchy, po stronie serwera, zanim wyśle jakikolwiek email logowania — ta weryfikacja jest niezależna od ustawień Supabase Auth. Projekty Supabase Cloud mają też własny przełącznik captchy (Authentication → Attack Protection); włącz go jako dodatkowe, niezależne zabezpieczenie bezpośrednich wywołań endpointów auth Supabase i sprawdź, czy faktycznie działa:

```bash
admin-panel/scripts/verify-auth-captcha.sh https://twoj-projekt.supabase.co <anon-key>
```

Jeśli używasz własnego szablonu emaila do magic-linka lub potwierdzenia rejestracji, link musi być budowany z `{{ .RedirectTo }}&token_hash={{ .TokenHash }}&type=magiclink` (lub `type=signup`), nie z `{{ .ConfirmationURL }}`.

Dodaj później przez panel env vars Vercel/Netlify — potem zrób redeploy: Vercel i Netlify stosują nowe wartości dopiero w nowym wdrożeniu.
