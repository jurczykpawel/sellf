# Szablony Email Sellf

Szablony emaili dla Supabase Auth używane przez Sellf. Wszystkie linki
logowania (magic link, invite) muszą nieść `{{ .TokenHash }}`, bo tego
wymaga `/auth/callback` w admin-panelu — domyślne szablony GoTrue tego nie
robią.

**To jest źródło prawdy** — Supabase CLI (`supabase/config.toml`) czyta
szablony właśnie stąd, a te same pliki trafiają do release'u i obrazu
Dockera (`.github/workflows/build-release.yml`, `Dockerfile`), które
odrzucają dowiązania symboliczne w archiwum/obrazie. `admin-panel/public/auth-email-templates/*.html`
(Opcja 3 niżej) to zwykłe pliki będące **mirrorem** tej samej treści — nie
dowiązaniem — bo Sellf musi je serwować jako statyczne zasoby HTTP z
katalogu `public/`. Zgodność mirrora z oryginałem pilnuje test jednostkowy
(`admin-panel/tests/unit/scripts/docker-compose-contract.test.ts`, ten sam
wzorzec co dla `admin-panel/scripts/release-signing-key.pub.pem`). Aby
zaktualizować szablon: edytuj plik tutaj, skopiuj go 1:1 do
`admin-panel/public/auth-email-templates/`, potem uruchom
`bunx vitest run tests/unit/scripts/docker-compose-contract.test.ts` żeby
potwierdzić że oba pliki znów są bajt-w-bajt identyczne.

## Pliki

| Plik | Przeznaczenie | Pole API (Cloud) |
|------|---------------|----------|
| `magic-link.html` | Login przez email (magic link) | `mailer_templates_magic_link_content` |
| `confirmation.html` | Potwierdzenie rejestracji | `mailer_templates_confirmation_content` |
| `recovery.html` | Reset hasła | `mailer_templates_recovery_content` |
| `email-change.html` | Zmiana adresu email | `mailer_templates_email_change_content` |
| `invite.html` | Zaproszenie do aplikacji | `mailer_templates_invite_content` |

Pełny poradnik SMTP, DNS, szablonów i przekierowań: [po polsku](https://docs.sellf.app/pl/email-setup/) / [in English](https://docs.sellf.app/email-setup/).

Confirmation i magic link wybierają język z `.Data.locale` (`en` albo `pl`). Zmiana adresu, reset hasła i zaproszenie też, a konto bez zapisanego języka (np. nowe zaproszenie) dostaje oba języki.
Przy aktualizacji wgraj **oba** pliki HTML i ustaw tematy:

- `mailer_subjects_confirmation`: `{{ if eq .Data.mail_kind "payment_reminder" }}{{ if eq .Data.locale "en" }}Payment reminder for your order{{ else }}Przypomnienie o płatności za zamówienie{{ end }}{{ else if eq .Data.mail_kind "order_cancelled" }}{{ if eq .Data.locale "en" }}Your order was cancelled{{ else }}Zamówienie anulowane{{ end }}{{ else if eq .Data.mail_kind "participants_needed" }}{{ if eq .Data.locale "en" }}Add the participants of your order{{ else }}Uzupełnij uczestników zamówienia{{ end }}{{ else if eq .Data.mail_kind "transfer_placed" }}{{ if eq .Data.locale "en" }}Bank transfer details for your order{{ else }}Dane do przelewu za zamówienie{{ end }}{{ if .Data.purchase_product }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ end }}{{ else if .Data.payment_received }}{{ if eq .Data.locale "en" }}Payment received{{ else }}Płatność otrzymana{{ end }}{{ if .Data.purchase_product }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ end }}{{ else if .Data.license_key }}{{ if eq .Data.locale "en" }}Your license key{{ else }}Twój klucz licencyjny{{ end }}{{ if .Data.purchase_product }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ end }}{{ else if .Data.purchase_amount }}{{ if eq .Data.locale "en" }}Thank you for your purchase{{ else }}Dziękujemy za zakup{{ end }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ else if .Data.purchase_product }}{{ if eq .Data.locale "en" }}Your order{{ else }}Twoje zamówienie{{ end }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ else }}{{ if eq .Data.locale "en" }}Confirm your email{{ else }}Potwierdź swój email{{ end }}{{ end }}`
- `mailer_subjects_magic_link`: `{{ if eq .Data.mail_kind "payment_reminder" }}{{ if eq .Data.locale "en" }}Payment reminder for your order{{ else }}Przypomnienie o płatności za zamówienie{{ end }}{{ else if eq .Data.mail_kind "order_cancelled" }}{{ if eq .Data.locale "en" }}Your order was cancelled{{ else }}Zamówienie anulowane{{ end }}{{ else if eq .Data.mail_kind "participants_needed" }}{{ if eq .Data.locale "en" }}Add the participants of your order{{ else }}Uzupełnij uczestników zamówienia{{ end }}{{ else if eq .Data.mail_kind "transfer_placed" }}{{ if eq .Data.locale "en" }}Bank transfer details for your order{{ else }}Dane do przelewu za zamówienie{{ end }}{{ if .Data.purchase_product }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ end }}{{ else if .Data.payment_received }}{{ if eq .Data.locale "en" }}Payment received{{ else }}Płatność otrzymana{{ end }}{{ if .Data.purchase_product }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ end }}{{ else if .Data.license_key }}{{ if eq .Data.locale "en" }}Your license key{{ else }}Twój klucz licencyjny{{ end }}{{ if .Data.purchase_product }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ end }}{{ else if .Data.purchase_amount }}{{ if eq .Data.locale "en" }}Thank you for your purchase{{ else }}Dziękujemy za zakup{{ end }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ else }}{{ if eq .Data.locale "en" }}Your sign-in link{{ else }}Twój link do logowania{{ end }}{{ if .Data.purchase_product }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ end }}{{ end }}`
- `mailer_subjects_email_change`: `{{ if ne .Data.locale "en" }}Potwierdź zmianę email{{ if ne .Data.locale "pl" }} / {{ end }}{{ end }}{{ if ne .Data.locale "pl" }}Confirm your email change{{ end }}`
- `mailer_subjects_recovery`: `{{ if ne .Data.locale "en" }}Zresetuj hasło{{ if ne .Data.locale "pl" }} / {{ end }}{{ end }}{{ if ne .Data.locale "pl" }}Reset your password{{ end }}`
- `mailer_subjects_invite`: `{{ if ne .Data.locale "en" }}Zaproszenie do sklepu{{ if ne .Data.locale "pl" }} / {{ end }}{{ end }}{{ if ne .Data.locale "pl" }}Invitation to the shop{{ end }}`

Temat dopisuje nazwę produktu, gdy mail go dotyczy (zakup, darmowy produkt, przelew, klucz licencyjny).
Przy zakupie i darmowym produkcie `purchase_product_subject` niesie też nazwę sklepu: „Produkt (Sklep)”.
Nazwę w temacie bierze z `.Data.purchase_product_subject`: Supabase Auth zamienia w temacie znaki `& + ' " < >` na encje HTML
(`A+B` → `A&#43;B`), więc Sellf podaje tam nazwę z ich odpowiednikami (`＆ ＋ ‹ ›`, cudzysłowy jako para: `‘C’`, `“D”`). Treść maila pokazuje oryginalną nazwę
z `.Data.purchase_product`. Temat bez `purchase_product_subject` (np. starszy temat albo dane sprzed 2026.12.0) wraca do `.Data.purchase_product`.
Dane do przelewu przychodzą jako obiekt `.Data.transfer` (`holder`, `account` w grupach po cztery cyfry, `bank`, `title`, `amount`, `due`) i są
rysowane jako tabela; klucz licencyjny jako `.Data.license_key`, a komplet kluczy koszyka jako mapę nazwa → klucz w `.Data.license_keys`; potwierdzenie wpłaty jako `.Data.payment_received`.
`.Data.license_replaced` oznacza nowy klucz w miejsce unieważnionego. Termin licencji przychodzi jako `.Data.license_expires_at` (ISO) i `.Data.license_expires_text` (tekst daty w języku kupującego).
Anulowanie pokazuje `.Data.cancel_reason_text` z notatki sprzedawcy. `prepare_event_mail` usuwa te pola przed kolejnym mailem.

**Wdrożenie (krok obowiązkowy po aktualizacji 2026.10.7+):** wgraj do projektu Supabase oba pliki HTML
(`confirmation.html`, `magic-link.html`) oraz oba tematy powyżej (Dashboard → Authentication → Email Templates, albo API
`mailer_templates_*_content` i `mailer_subjects_*`). Bez tego mail pokaże stary, jednolinijkowy tekst przelewu i ogólny temat.

Supabase Auth renderuje temat jako Go Template, tak samo jak treść. Po zmianie
sprawdź dostawę do nowego i istniejącego konta w obu językach. Migracja
`20261110235906_release_2026_11_0_fulfillment_orders.sql` odświeża kontekst maila dla istniejących kont.

## Konfiguracja

### Opcja 1: Dashboard Supabase (Cloud)

1. Przejdź do **Authentication** → **Email Templates** w dashboardzie Supabase
2. Skopiuj zawartość odpowiedniego pliku HTML
3. Wklej do edytora szablonu
4. Zapisz zmiany

### Opcja 2: API Management (Cloud)

```bash
# Przykład aktualizacji szablonu magic link
curl -X PATCH "https://api.supabase.com/v1/projects/{project_ref}/config/auth" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "mailer_templates_magic_link_content": "<zawartość HTML>"
  }'
```

Wymaga `SUPABASE_ACCESS_TOKEN` (Management API) dla Twojego projektu.

### Opcja 3: Self-hosted GoTrue (URL, bez kopiowania)

GoTrue w self-hosted Supabase pobiera szablon spod **URL-a**. Sellf serwuje
te same pliki jako statyczne zasoby pod `/auth-email-templates/*.html` — nie
trzeba nic kopiować, wystarczy wskazać własną domenę Sellfa w `.env`
Twojego stosu Supabase:

```env
GOTRUE_MAILER_TEMPLATES_MAGIC_LINK=https://twoja-domena-sellf/auth-email-templates/magic-link.html
GOTRUE_MAILER_TEMPLATES_CONFIRMATION=https://twoja-domena-sellf/auth-email-templates/confirmation.html
GOTRUE_MAILER_TEMPLATES_RECOVERY=https://twoja-domena-sellf/auth-email-templates/recovery.html
GOTRUE_MAILER_TEMPLATES_INVITE=https://twoja-domena-sellf/auth-email-templates/invite.html
GOTRUE_MAILER_TEMPLATES_EMAIL_CHANGE=https://twoja-domena-sellf/auth-email-templates/email-change.html
GOTRUE_URI_ALLOW_LIST=https://twoja-domena-sellf/auth/callback**,https://twoja-domena-sellf/pl/auth/callback**
```

Pełny kontekst wdrożenia: [`full-stack.md`](https://docs.sellf.app/full-stack/#part-2--magic-link-email-templates).

## Dostępne zmienne

| Zmienna | Opis |
|---------|------|
| `{{ .Token }}` | Token jednorazowy |
| `{{ .TokenHash }}` | Hash tokena (do URL) |
| `{{ .SiteURL }}` | URL aplikacji |
| `{{ .Email }}` | Email użytkownika |
| `{{ .ConfirmationURL }}` | Pełny URL potwierdzenia |

## Tematy emaili (zalecane)

Ustaw w dashboardzie Supabase lub przez API:

| Pole | Wartość |
|------|---------|
| `mailer_subjects_magic_link` | `{{ if eq .Data.locale "en" }}Your sign-in link{{ else }}Twój link do logowania{{ end }}` |
| `mailer_subjects_confirmation` | `{{ if eq .Data.locale "en" }}Confirm your email{{ else }}Potwierdź swój email{{ end }}{{ if .Data.purchase_product }}: {{ or .Data.purchase_product_subject .Data.purchase_product }}{{ end }}` (full value with the other mail kinds: see above) |
| `mailer_subjects_recovery` | `{{ if ne .Data.locale "en" }}Zresetuj hasło{{ if ne .Data.locale "pl" }} / {{ end }}{{ end }}{{ if ne .Data.locale "pl" }}Reset your password{{ end }}` |
| `mailer_subjects_email_change` | `{{ if ne .Data.locale "en" }}Potwierdź zmianę email{{ if ne .Data.locale "pl" }} / {{ end }}{{ end }}{{ if ne .Data.locale "pl" }}Confirm your email change{{ end }}` |
| `mailer_subjects_invite` | `{{ if ne .Data.locale "en" }}Zaproszenie do sklepu{{ if ne .Data.locale "pl" }} / {{ end }}{{ end }}{{ if ne .Data.locale "pl" }}Invitation to the shop{{ end }}` |

## Testowanie

Po skonfigurowaniu szablonów przetestuj każdy typ emaila:

1. **Magic Link**: Zaloguj się przez "Wyślij magic link"
2. **Confirmation**: Zarejestruj nowe konto
3. **Recovery**: Użyj "Zapomniałem hasła"
4. **Email Change**: Zmień email w ustawieniach konta
5. **Invite**: Zaproś użytkownika (jeśli funkcja włączona)

## Branding

Szablony używają kolorystyki Sellf:
- Gradient: `#1e293b` → `#581c87` → `#1e293b`
- Akcent: `#7c3aed` (fioletowy)
- Sukces: `#10b981` (zielony)
- Ostrzeżenie: `#f59e0b` (żółty)
- Błąd: `#dc2626` (czerwony)

Logo to PNG spod `/auth-email-logo.png` (trasa `admin-panel/src/app/auth-email-logo.png/`), bo programy pocztowe usuwają SVG wklejony w treść. Sprzedawca wgrywa własne w **Ustawienia → Sklep**; bez niego trasa rysuje pierwszą literę nazwy. Nazwę sklepu `confirmation.html` i `magic-link.html` biorą z `{{ or .Data.shop_name .SiteURL }}` (`shop_name` dodaje Sellf do każdego maila, który przygotowuje). `recovery.html`, `invite.html` i `email-change.html` wysyła samo Supabase, więc pokazują `{{ .SiteURL }}` i nie czytają `.Data`: w tych mailach dane konta może ustawić tylko jego właściciel. Inny obrazek możesz wstawić, zmieniając URL w szablonach:
```html
<img src="{{ .SiteURL }}/auth-email-logo.png" ...>
```
