---
title: "Zgoda na ciasteczka i śledzenie"
description: "Kto pyta kupującego o zgodę: baner Sellf albo baner z Twojej strony (Pro). Konfiguracja, obsługiwane systemy, CSP i konwersje z serwera."
---

Wszystkie ustawienia są w panelu: `/dashboard/integrations`. Nie potrzebujesz zmiennych środowiskowych. Szczegóły techniczne banera Sellf, GTM, Meta Pixela i bazy opisuje [wersja angielska](/cookie-consent/).

## Kto pyta o zgodę

Zakładka **Zgody** → *Kto pyta kupującego o zgodę na ciasteczka*. Wybierz jedno, żeby kupujący nie dostał pytania dwa razy.

| Tryb | Kto pyta | Plan |
|------|----------|------|
| **Baner Sellf** (domyślny, `consent_provider = sellf`) | Wbudowany baner cookieconsent; GTM i Meta Pixel ruszają dopiero po zgodzie (Google Consent Mode v2) | każdy |
| **Baner z Twojej strony** (`consent_provider = external`) | Twój system zgód; sklep tylko czyta decyzję | Pro |

Po wygaśnięciu Pro działający „Baner z Twojej strony” pracuje dalej, ale nie można zmienić jego ustawień; do banera Sellf wrócisz zawsze.

## Konfiguracja banera z Twojej strony

1. Wybierz **Baner z Twojej strony** i swój system zgód (albo **Wykryj sam**).
2. Wklej kod od swojego systemu zgód. Przyjmujemy tylko znaczniki `<script>`: adresy `https://`, najwyżej 5 skryptów i 8 KB kodu w treści, `async` jest wymuszane. Dla **TrackStack** wklej blok JSON `visitor-prefs-config`; plik `visitor-prefs.js` dostarcza Sellf.
3. Uzupełnij nazwy wymagane przez system (tabela niżej) i **Zapisz**.
4. **Sprawdź na żywo** otwiera stronę sklepu w ukrytej ramce Twojej przeglądarki i pokazuje wykryty system, Twoją decyzję widzianą przez sklep i zablokowane adresy. Najpierw zdecyduj w banerze na swojej stronie. **Dodaj do dozwolonych** dopisuje zablokowany adres; zapisz ponownie (działa najpóźniej po 5 minutach).

| System | Jak czyta go sklep | Co wpisujesz | Link „Preferencje ciasteczek” go otwiera | Serwer czyta ciasteczko |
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

Brak decyzji albo brak odpowiedzi systemu w ciągu 3 sekund to **brak zgody**. Późniejsza decyzja nadal zadziała.

Gdy serwer może przeczytać ciasteczko zgody, wygrywa ono z tym, co przeglądarka wysyła przy zamówieniu. W pozostałych systemach zapisujemy deklarację przeglądarki (kupujący może przekłamać tylko własną zgodę). Ciasteczko jest czytelne, gdy baner ustawia je na domenie obejmującej sklep.

## Co się wyłącza i zmienia w sklepie

- Znika baner Sellf, jego ciasteczko, opcja „Wymagaj zgody” i dziennik zgód (`consent_logs`).
- Sellf nie wysyła domyślnych ustawień Consent Mode; robi to Twój system zgód.
- GTM ładuje się po zgodzie na statystykę, Meta Pixel po zgodzie na marketing. Przy TrackStack ładuje je TrackStack.
- Wycofanie zgody unieważnia Pixel i przeładowuje stronę (nie na koszyku i stronie statusu płatności).
- Źródło wizyty zapisuje się w przeglądarce tylko według tej zgody.
- Kod banera jest pierwszym skryptem w `<head>` na każdej stronie sklepu, także przy płatności, nigdy pod `/dashboard`.
- Koszyk osadzony na Twojej stronie czyta Twój baner i wysyła decyzję z zamówieniem.
- Umami bez zmian. Konwersje z serwera zostają w Sellf.

## Content Security Policy

Skrypty banera dostają nonce żądania, a `strict-dynamic` pozwala im doładować kolejne; `unsafe-inline` nie jest włączane. Adresy Twoich skryptów, znane hosty wybranego systemu i adresy dodane ręcznie trafiają do `connect-src`, `frame-src`, `style-src`, `font-src` i `img-src`. Na produkcji lista jest buforowana 5 minut. Hostów Cookiebota i OneTrust nie zweryfikowaliśmy z opublikowaną listą: użyj **Sprawdź na żywo**.

> **Automatyczne blokowanie Cookiebota** (`data-blockingmode="auto"`) blokuje skrypty przed zgodą i może zablokować formularz płatności Stripe. Użyj trybu ręcznego.

## Konwersje z serwera

Każde zamówienie i zapis na darmowy produkt przechowuje zgodę marketingową z chwili złożenia, a zdarzenia Purchase i Lead wysyłane z serwera ją niosą (karta, BLIK, potwierdzony przelew). Kupujący ze zgodą, który zamknął kartę przed stroną podziękowania, nadal zostanie policzony, z tym samym identyfikatorem zdarzenia (`purchase_<id>`), bez podwójnego liczenia.

| *Tryb wysyłania konwersji* | Zgodził się na marketing | Nie zgodził się |
|------|------|------|
| Ścisły (`strict`) | wysyłane | niewysyłane |
| Ograniczony (`limited`) | wysyłane | wysyłane z Limited Data Use |
| Pełny (`permissive`) | wysyłane | wysyłane w całości (uzasadniony interes; opisz to w polityce prywatności) |
