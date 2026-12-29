---
title: "Spam w formularzu zapisu: jak zatrzymać boty?"
keyword: "spam w formularzu zapisu"
description: "Spam w formularzu zapisu zatrzymasz w Sellfie captchą ALTCHA lub Turnstile i blokadą adresów tymczasowych. Zobacz, co robi sklep i czego nie zrobi."
date: 2026-12-29
topic: funnels
draft: true
cover:
  product: "Darmowy poradnik"
  price: "0 zł"
  field: "e-mail"
  button: "Wyślij magiczny link"
  result: "Adres tymczasowy odrzucony"
---

Spam w formularzu zapisu w Sellfie zatrzymujesz dwiema rzeczami: ochroną przed botami i odrzucaniem adresów tymczasowych. Do tego poradnik otworzy tylko ten, kto kliknie link w swojej skrzynce.

<figure class="film">
<player-stack src="/assets/blog/boty-w-formularzu-zapisu/film-pl.mp4" poster="/assets/blog/boty-w-formularzu-zapisu/film-pl.webp" title="Boty i adresy tymczasowe w formularzu zapisu"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/boty-w-formularzu-zapisu/film-pl.webp" src="/assets/blog/boty-w-formularzu-zapisu/film-pl.mp4"></video></noscript>
<figcaption>Audyt sklepu, adres ze skrzynki na 10 minut i zapis prawdziwej czytelniczki, na wymyślonych danych.</figcaption>
</figure>

## Jak zatrzymać spam w formularzu zapisu i fałszywe adresy?

Marta rozdaje darmowy poradnik o roślinach. Lista rośnie, ale część adresów to przypadkowe ciągi liter i skrzynki na 10 minut. Sklep broni się w kilku miejscach naraz.

1. **Ochrona przed botami.** Sellf zna dwie: ALTCHA i Cloudflare Turnstile. ALTCHA działa na Twoim serwerze, bez konta w obcej usłudze. Osoba, która stawia Ci sklep, dopisuje jedno ustawienie: `ALTCHA_HMAC_KEY`. Turnstile potrzebuje darmowego konta w Cloudflare i dwóch kluczy. Bez żadnej z nich sklep na serwerze nie wyśle nikomu linku.
2. **Sprawdzenie.** Otwórz **Ustawienia**, zakładkę **System**, i znajdź sekcję **Audyt bezpieczeństwa**. Wyniki pojawiają się same. Rozwiń pozycję **Captcha (ochrona przed botami)**. Po zmianie ustawień kliknij **Uruchom ponownie**.
3. **Adresy tymczasowe.** Blokada działa od razu po instalacji. Sklep ma w sobie listę domen skrzynek na chwilę i odmawia przy darmowym produkcie, na liście oczekujących, przy logowaniu i w płatnej kasie. Własne domeny dopiszesz lub przepuścisz według [instrukcji konfiguracji](https://docs.sellf.app/pl/configuration/#adresy-e-mail-i-limity-maili).

<figure><img src="/assets/blog/boty-w-formularzu-zapisu/pl/krok-1-audyt.webp" alt="Audyt bezpieczeństwa z zaliczoną pozycją o ochronie przed botami" width="878" height="358" loading="lazy" class="phone"></figure>

Po tym audycie Marta wie, że ochrona jest włączona.

## Co widzi osoba, która się zapisuje?

Przy ALTCHA przeglądarka sama rozwiązuje małe zadanie. Czytelniczka nie szuka na zdjęciach świateł drogowych. Wpisuje adres i klika **Wyślij magiczny link**.

Gdy adres pochodzi ze skrzynki na chwilę, przy polu pojawia się napis „Niedozwolony lub jednorazowy adres e-mail”.

<figure><img src="/assets/blog/boty-w-formularzu-zapisu/pl/krok-2-odmowa.webp" alt="Formularz darmowego poradnika odrzuca adres tymczasowy" width="902" height="485" loading="lazy" class="phone"></figure>

Ze stałym adresem przychodzi mail z linkiem. Po kliknięciu czytelniczka ma poradnik.

<figure><img src="/assets/blog/boty-w-formularzu-zapisu/pl/krok-3-poradnik.webp" alt="Otwarty poradnik po kliknięciu linku z wiadomości" width="1046" height="360" loading="lazy" class="phone"></figure>

## Ile razy można próbować?

Z jednej sieci sklep przyjmie 5 próśb o link na 15 minut. Na jeden adres z tej sieci wyśle najwyżej 5 takich maili na dobę. Lista oczekujących ma osobny limit.

Możesz też włączyć CAPTCHA w samym logowaniu Supabase, na którym stoi sklep. Zamyka drogę komuś, kto omija Twój formularz i pisze prosto do usługi logowania. Tam działa Turnstile albo hCaptcha, nie ALTCHA. Kroki opisuje [instrukcja o poczcie](https://docs.sellf.app/pl/email-setup/#ustawienia-bezpieczeństwa-logowania-w-supabase-auth).

## Czego żadna ochrona nie zrobi?

Człowiek może wpisać cudzy albo wymyślony adres w prawdziwej domenie. Tego captcha nie zauważy. Dlatego dostęp idzie linkiem na maila.

Gdy nikt nie kliknie, w sklepie zostaje konto z niepotwierdzonym adresem i bez dostępu do poradnika. Zdarzenie o nowym zapisie nie idzie też do Twojego programu do maili. Na liście oczekujących jest inaczej: tam nie ma linku do kliknięcia, więc w programie do maili włącz potwierdzenie zapisu.

## Ile kosztują boty na liście?

Przykład listy zebranej formularzem bez ochrony. Masz 200 zapisów, z czego 60 to boty. Wysyłasz wiadomość i otwiera ją 56 osób. Liczone od 200 adresów to 28%. Liczone od 140 prawdziwych to 40%. Z martwymi adresami na liście nie wiesz, czy temat był słaby, czy po drugiej stronie nikogo nie ma. Jeśli Twój program do maili liczy opłatę od liczby kontaktów, płacisz też za te 60.

Więcej o samym zapisie za adres przeczytasz we wpisie [darmowy dostęp bez karty](/blog/darmowy-dostep-bez-karty/). Przed premierą przyda się [lista oczekujących](/blog/lista-oczekujacych-przed-kursem/) i [maile przed premierą](/blog/maile-przed-premiera/). Zobacz, [co Sellf daje w cenie](/#pricing).
