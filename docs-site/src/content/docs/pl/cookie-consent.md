---
title: "Zgoda na ciasteczka i śledzenie"
description: "Kto pyta kupującego o zgodę: baner Sellf albo baner z Twojej strony (Pro). Konfiguracja, obsługiwane systemy, CSP i konwersje z serwera."
---

Wszystkie ustawienia są w panelu: `/dashboard/integrations`. Nie potrzebujesz zmiennych środowiskowych. Szczegóły techniczne banera Sellf, GTM, Meta Pixela i bazy opisuje [wersja angielska](/cookie-consent/).

**Strony bez śledzenia.** Panel i strony zamówienia (`/order/…`, których adres otwiera zamówienie) nie ładują Umami, GTM ani Meta Pixel.

**Adres, który dostają statystyki.** Umami, konwersje z serwera (Meta, GTM Server-Side) i dziennik zdarzeń dostają adres strony tylko z parametrami `utm_*` i kliknięć reklam (`gclid`, `gbraid`, `wbraid`, `fbclid`, `ttclid`, `twclid`, `li_fat_id`, `msclkid`). Numery zamówień, e-maile i imiona zostają w sklepie, więc lejki po UTM działają jak dotąd. GTM i Meta Pixel w przeglądarce same czytają adres.

**Dane kupującego po płatności.** Strona po zakupie dopisuje e-mail i imię kupującego do adresu oferty lub strony podziękowania zalogowanemu kupującemu i w przeglądarce, która złożyła zamówienie. Zamówienia bez tego śladu (osadzony koszyk na Twojej stronie, starsze zamówienia) dostają je przy pierwszym powrocie, do 60 minut od zapłaty.

**Zdarzenia zakupu.** `Purchase` z przeglądarki bierze kwotę, walutę i produkt z zapisanego zamówienia i wychodzi raz na zamówienie. Strona płatności wysyła je tylko z przeglądarki kupującego: zalogowanego kupującego, urządzenia, na którym złożono zamówienie, albo przy pierwszym powrocie z płatności, zanim wyszedł mail z linkiem logowania. Konwersje z serwera mają ten sam numer zdarzenia, więc Meta liczy je raz. Dziennik zdarzeń trzyma 90 dni.

## Ciasteczko z wyborem waluty

Gdy działa [sprzedaż za granicę](/pl/foreign-sales/), a kupujący wybierze walutę na stronie produktu, sklep zapisuje ten wybór w ciasteczku `sellf_currency`: sam kod waluty (na przykład `EUR`), `SameSite=Lax`, 180 dni. Zapis następuje dopiero po kliknięciu, nigdy na podstawie rozpoznanego kraju. Ciasteczko nie ma żadnego identyfikatora i służy tylko do zapamiętania wyboru kupującego. Dopisz je do listy ciasteczek w swojej polityce prywatności.

## Kto pyta o zgodę

Zakładka **Zgody** → *Kto pyta kupującego o zgodę na ciasteczka*. Wybierz jedno, żeby kupujący nie dostał pytania dwa razy.

| Tryb | Kto pyta | Plan |
|------|----------|------|
| **Baner Sellf** (domyślny, `consent_provider = sellf`) | Wbudowany baner cookieconsent; GTM i Meta Pixel ruszają dopiero po zgodzie (Google Consent Mode v2) | każdy |
| **Baner z Twojej strony** (`consent_provider = external`) | Twój system zgód; sklep tylko czyta decyzję | Pro |

Po wygaśnięciu Pro działający „Baner z Twojej strony” pracuje dalej, ale nie można zmienić jego ustawień; do banera Sellf wrócisz zawsze.

## Konfiguracja banera z Twojej strony

1. Wybierz **Baner z Twojej strony** i swój system zgód (albo **Wykryj sam**).
2. Wklej kod od swojego systemu zgód. Przyjmujemy tylko znaczniki `<script>`: adresy `https://`, najwyżej 5 skryptów i 8 KB kodu w treści, `async` jest wymuszane, a kod w treści nie może zawierać `</script>`. Przez `async` kod w treści może ruszyć, zanim wczyta się biblioteka: jeśli Twój system daje bibliotekę i osobny skrypt startowy (np. vanilla-cookieconsent z CDN, `CookieConsent.run(…)`), poczekaj w nim, aż pojawi się `window.CookieConsent`; inaczej baner się nie pokaże. Dla **TrackStack** wklej blok JSON `visitor-prefs-config`; plik `visitor-prefs.js` dostarcza Sellf.
   - Zapis sprawdza blok regułami samego TrackStacka i podaje pole, którego TrackStack by nie przyjął.
   - `cookie.domain` musi być domeną sklepu albo domeną nadrzędną (sklep `sklep.example.com`: `example.com` albo `sklep.example.com`). Inaczej przeglądarka odrzuci ciasteczko, a baner wróci na każdej stronie.
   - Serwer GTM (sGTM) Sellf bierze tylko z Twojego `sgtmOrigins`. Sellf nie ma serwera domyślnego: bez `sgtmOrigins` GA4 wysyła dane prosto do Google.
   - Przy `umami.websiteId` podaj też `umami.src`.
   - Twoje `sgtmOrigins`, serwer z `umami.src` i adresy dodane ręcznie liczą się razem do limitu 10 adresów.
3. Uzupełnij nazwy wymagane przez system (tabela niżej) i **Zapisz**.
4. **Sprawdź na żywo** otwiera stronę sklepu w ukrytej ramce Twojej przeglądarki i pokazuje wykryty system, Twoją decyzję widzianą przez sklep i zablokowane adresy. Najpierw zdecyduj w banerze na swojej stronie. Przy TrackStack ramka dostaje Twoją konfigurację bez narzędzi, więc nie ładuje się w niej GTM ani Pixel. **Dodaj do dozwolonych** dopisuje zablokowany adres; zapisz ponownie (działa najpóźniej po 5 minutach).

W tym trybie link w stopce nazywa się „Ustawienia cookies” (po angielsku "Cookie settings"), więc Twój baner może odsyłać do niego po tej nazwie. Przy banerze Sellfa zostają „Preferencje ciasteczek”.

| System | Jak czyta go sklep | Co wpisujesz | Link „Ustawienia cookies” go otwiera | Serwer czyta ciasteczko |
|--------|--------------------|--------------|-----------|------------|
| TrackStack | visitor-prefs | blok konfiguracji | tak | tak |
| vanilla-cookieconsent | API | nazwę ciasteczka, jeśli nie `cc_cookie` | tak | tak |
| Cookiebot | `window.Cookiebot` (statystyka, marketing) | nic | tak | tak |
| CookieYes | API | nic | nie | nie |
| OneTrust | aktywne grupy | grupy, jeśli nie `C0002` / `C0004` | tak | tak |
| Didomi | API | identyfikatory dostawców | tak | nie |
| Klaro | menedżer zgód | nazwy usług i ciasteczka | tak | tak |
| IAB TCF | `__tcfapi` (marketing: cele 1, 3, 4; statystyka: 1, 8) | nic | nie | nie |
| Google Consent Mode | `google_tag_data` / `dataLayer` | nic | nie | nie |
| Własne ciasteczko | Twoje ciasteczko | nazwę i tekst oznaczający zgodę | nie | tak |

Brak decyzji albo brak odpowiedzi systemu w ciągu 3 sekund to **brak zgody**. Późniejsza decyzja nadal zadziała, o ile Twój system zgód pojawił się na stronie w ciągu 10 sekund; systemu, który załaduje się później, sklep na tej stronie nie zobaczy.

Gdy serwer może przeczytać ciasteczko zgody, wygrywa ono z tym, co przeglądarka wysyła przy zamówieniu. W pozostałych systemach zapisujemy deklarację przeglądarki (kupujący może przekłamać tylko własną zgodę). Ciasteczko jest czytelne, gdy baner ustawia je na domenie obejmującej sklep.

## Co się wyłącza i zmienia w sklepie

- Znika baner Sellf, jego ciasteczko, opcja „Wymagaj zgody” i dziennik zgód (`consent_logs`).
- Sellf nie wysyła domyślnych ustawień Consent Mode; robi to Twój system zgód.
- GTM ładuje się po zgodzie na statystykę, Meta Pixel po zgodzie na marketing. Przy TrackStack ładuje je TrackStack.
- Wycofanie zgody unieważnia Pixel i przeładowuje stronę (nie w koszyku, na stronie statusu płatności ani na `/payment/success` i `/payment/error`).
- Źródło wizyty zapisuje się w przeglądarce tylko według tej zgody.
- Kod banera jest w `<head>`, przed każdym skryptem śledzącym, który ładuje Sellf (skrypty samej aplikacji mogą stać przed nim), tylko na stronach sklepu i zakupu: w sklepie (`/`, `/store`, `/about`), na stronach produktów (`/p/…`, `/product/…`), stronach sprzedażowych (`/offer/…`), przy wyborze wariantu (`/v/…`), w koszyku (`/checkout…`), na stronie statusu płatności (`/p/…/payment-status`), `/payment/success`, `/payment/error` i na stronach prawnych (`/privacy`, `/polityka-prywatnosci`, `/terms`, `/legal/…`). Panel admina (`/dashboard`, `/admin`), logowanie, konto kupującego (`/my-products`, `/my-purchases`, `/profile` i podobne) oraz powroty z logowania nie dostają kodu banera.
- Koszyk Stripe osadzony na Twojej stronie odczytuje decyzję z Twojego banera przy tworzeniu sesji płatności. Późniejsza zmiana decyzji nie aktualizuje tej sesji.
- Po przełączeniu trybu zgód koszyk osadzony na Twoich stronach przejmuje zmianę w ciągu około 6 minut. Jeśli masz własny CDN, ustaw, żeby zachowywał `Cache-Control` pliku `/embed/v1/checkout.js` (Cloudflare: Browser Cache TTL „Respect Existing Headers”), inaczej stary skrypt zostaje tak długo, jak ma ustawione CDN.
- Umami bez zmian. Konwersje z serwera zostają w Sellf.
- Adresy skryptów banera, serwerów sGTM i Umami muszą mieć zwykłą nazwę hosta (litery, cyfry, `-`, `.`); zapis odmawia innych.

## Content Security Policy

Skrypty banera dostają nonce żądania, a `strict-dynamic` pozwala im doładować kolejne; `unsafe-inline` nie jest włączane. Na wymienionych wyżej stronach adresy Twoich skryptów, znane hosty wybranego systemu i adresy dodane ręcznie trafiają do `connect-src`, `frame-src`, `style-src`, `font-src` i `img-src`. Na produkcji lista jest buforowana 5 minut. Hostów Cookiebota i OneTrust nie zweryfikowaliśmy z opublikowaną listą: użyj **Sprawdź na żywo**.

> **Automatyczne blokowanie Cookiebota** (`data-blockingmode="auto"`) blokuje skrypty przed zgodą i może zablokować formularz płatności Stripe. Użyj trybu ręcznego.

## Konwersje z serwera

W formularzu Sellf liczy się decyzja w chwili kliknięcia „Zapłać”, więc jeśli kupujący odrzuci wszystkie opcjonalne ciasteczka na stronie płatności, zamówienie zostanie zapisane bez zgody marketingowej.

Zdarzenia Purchase i Lead wysyłane z serwera korzystają ze zgody zapisanej przy zamówieniu lub zapisie na darmowy produkt (karta, BLIK, potwierdzony przelew). Kupujący ze zgodą, który zamknął kartę przed stroną podziękowania, nadal zostanie policzony, z tym samym identyfikatorem zdarzenia (`purchase_<id>`), bez podwójnego liczenia.

Przy jednorazowej płatności Stripe realizację zamówienia może zakończyć strona potwierdzenia lub webhook Stripe. Zdarzenie Purchase z serwera wysyła tylko ta ścieżka, która zakończy realizację jako pierwsza.

| *Tryb wysyłania konwersji* | Zgodził się na marketing | Nie zgodził się |
|------|------|------|
| Ścisły (`strict`) | wysyłane | niewysyłane |
| Ograniczony (`limited`) | wysyłane | wysyłane z Limited Data Use |
| Pełny (`permissive`) | wysyłane | wysyłane w całości (uzasadniony interes; opisz to w polityce prywatności) |

### GTM Server-Side (kontener serwerowy)

Obok bezpośredniego Meta Conversions API Sellf może wysyłać zakup z serwera do Twojego kontenera server-side Tag Managera, więc jeden kontener obsługuje GA4 i Meta.

**W Sellf** (`/dashboard/integrations` → Google Tag Manager): wpisz *URL kontenera GTM Server-Side*, włącz *wysyłkę eventów server-to-server* i wpisz **GA4 Measurement ID** (`G-XXXXXXXXXX`). Jeśli format ID jest błędny, panel pokaże przykład w wybranym języku. Bez ID nic nie jest wysyłane, a w logu pojawia się `gtm_ss_missing_ga4_measurement_id`.

**Czego potrzebuje kontener:** standardowego klienta GA4 oraz tagu Meta Conversions API (np. Stape *Facebook Conversion API*), który odpala się na zdarzeniach Twojego strumienia GA4 (`x-ga-measurement_id` równe Twojemu ID) z niepustym `meta_event_id` i używa go jako `event_id`. Wysyłka do GA4 ma być zablokowana dla zdarzeń z `meta_event_id`, żeby zakup nie liczył się w GA4 dwa razy. Kontener, który już tak przekazuje zdarzenia Meta z przeglądarki (np. standardowy kontener TrackStack), nie wymaga zmian.

**Co wysyła Sellf:** zdarzenie `purchase` na `<URL kontenera>/g/collect`, w tym samym formacie co tag Google w przeglądarce, więc klient GA4 je przyjmuje. Przykład (skrócony):

```
POST https://gtm.example.com/g/collect?v=2&tid=G-XXXXXXXXXX&cid=sellf.purchase_cs_123&en=purchase
  &ep.meta_event_id=purchase_cs_123&ep.transaction_id=cs_123&epn.value=49.99&cu=PLN&gcs=G111
  &ep.user_data.email_address=<sha256>&_uip=<IP kupującego>&pr1=idprod_1~nmKurs~pr49.99~qt1
Cookie: _fbp=…; _fbc=…        User-Agent: <przeglądarka kupującego>
```

`meta_event_id` to to samo ID, którego używa zakup z przeglądarki. Przy płatności jednorazowej Sellf używa `purchase_cs_…` także po powrocie przez PaymentIntent, a dla płatności bez sesji używa `purchase_pi_…`. Przy pierwszej płatności subskrypcji przeglądarka i proxy używają identyfikatora faktury (`purchase_in_…`). Webhook subskrypcji nie wysyła osobnego Purchase do Meta. Dla płatności jednorazowej przeglądarka i webhook używają tego samego ID, więc Meta liczy zakup raz, także gdy kupujący zamknął kartę przed stroną podziękowania. Przy zgodzie marketingowej (`gcs=G111`) dołączane są zahaszowany e-mail, IP, przeglądarka i ciasteczka `_fbp`/`_fbc`. Zakup potwierdzony webhookiem płatności lub przelewem nie ma danych przeglądarki kupującego: Sellf nie wysyła wtedy user agenta, a kontener zgłasza własny adres połączenia (Meta dopasowuje po zahaszowanym e-mailu i `_fbp`). Bez zgody (`gcs=G101`) nic z tego nie jest wysyłane, a kontener wymagający zgody na ad storage (jak standardowy) nie przekaże zdarzenia do Meta.
