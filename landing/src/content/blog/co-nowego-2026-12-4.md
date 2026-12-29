---
title: "Nowości w Sellfie 2026.12.4 i 2026.12.5 dla sklepu"
keyword: "nowości w Sellfie 2026.12.4"
description: "Nowości w Sellfie 2026.12.4 i 2026.12.5: instrukcja dla klienta pisana w panelu, zestawy nadawane ręcznie, własny baner zgody i mapa strony sklepu."
date: 2026-12-29
topic: news
draft: true
cover:
  product: "Zakwas od zera"
  price: "69 zł"
  button: "Zapłać"
  result: "Czyta od razu"
---

Nowości w Sellfie 2026.12.4 i 2026.12.5 z 21 i 22 grudnia 2026: instrukcję dla klienta piszesz w panelu, a zestaw nadany ręcznie działa jak kupiony. Te zmiany ma też każdy nowszy Sellf, więc aktualizuj od razu do [najnowszej wersji](/blog/co-nowego-2026-12-7/).

<figure class="film">
<player-stack src="/assets/blog/co-nowego-2026-12-4/film-pl.mp4" poster="/assets/blog/co-nowego-2026-12-4/film-pl.webp" title="Instrukcja pisana w panelu, czytana przez klientkę"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/co-nowego-2026-12-4/film-pl.webp" src="/assets/blog/co-nowego-2026-12-4/film-pl.mp4"></video></noscript>
<figcaption>Beata pisze instrukcję w panelu, a Marta czyta ją na stronie produktu. Dane są przykładowe.</figcaption>
</figure>

## Jakie są nowości w Sellfie 2026.12.4 i co z tego masz?

Sześć zmian, każda na jednej sytuacji. Pełne listy są w notatkach wydań na GitHubie: [2026.12.4](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.4) i [2026.12.5](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.5).

### Instrukcja wpisana od razu w sklepie

Beata sprzedaje kurs chleba na zakwasie i chce dać kupującym krótką instrukcję karmienia. Pisze ją w edycji produktu, w sekcji **Co dostaje klient**. Klika **Dodaj element treści** i jako rodzaj wybiera **Tekst (Markdown)**. Pod polem widzi podgląd.

**Ty** nie robisz osobnego pliku. **Klient** czyta tekst na stronie produktu, bez pobierania. Obok możesz dodać **Link zewnętrzny**, na przykład do spotkania online lub grupy społeczności.

<figure><img src="/assets/blog/co-nowego-2026-12-4/pl/tekst-w-panelu.webp" alt="Element treści z rodzajem Tekst (Markdown), tytułem, treścią i podglądem" width="440" height="440" loading="lazy" class="phone"></figure>

Po zapisaniu produktu instrukcja czeka na każdego, kto ma do niego dostęp.

<figure><img src="/assets/blog/co-nowego-2026-12-4/pl/instrukcja-u-klienta.webp" alt="Strona produktu kupującej z instrukcją karmienia zakwasu" width="440" height="440" loading="lazy" class="phone"></figure>

### Zestaw nadany ręcznie działa jak kupiony

Klientka płaci przelewem poza sklepem, a Ty przyznajesz jej zestaw w panelu. Teraz dostaje też wszystkie produkty z zestawu i z tym samym terminem co zestaw. **Ty** nie nadajesz ich po kolei. Kroki opisuje [ręczne nadanie zestawu](/blog/nadanie-zestawu-recznie/).

Kopia zestawu zachowuje też jego skład, ofertę po zakupie, kategorie i tagi, więc nową edycję robisz szybciej.

### Baner cookies z Twojej strony

Masz już baner zgody na swojej stronie, na przykład Cookiebot albo OneTrust. W **Integracje → Zgody** wybierasz **Baner z Twojej strony** (Pro) i sklep czyta tę samą decyzję. **Klient** nie odpowiada na drugie pytanie o ciasteczka. O zgodzie i reklamach przeczytasz w [tekście o zgodzie na ciasteczka](/blog/reklamy-i-zgoda-na-ciasteczka/).

### Zgoda w chwili płacenia i zakupy w GA4

Kupujący, który odrzuci opcjonalne ciasteczka i dopiero potem kliknie **Zapłać**, nie trafia do zdarzeń marketingowych z serwera. Dotyczy kasy Sellfa. Osadzona kasa Stripe na Twojej stronie trzyma decyzję z chwili, gdy zaczęła się płatność.

Jeśli mierzysz sprzedaż przez GTM Server-Side, wpisz w integracjach **GA4 Measurement ID**. **Ty** zobaczysz wtedy zakup z serwera w GA4.

### Wiadomo, na które konto wchodzisz

Domownik otwiera mail kupującej na komputerze zalogowanym na inne konto. Strona pokazuje, na które konto loguje link, i pyta, zanim je przełączy. **Klient** nie ląduje na cudzym koncie, a logowanie jest lepiej chronione. Więcej w [mailach logowania w firmowej poczcie](/blog/maile-logowania-w-firmowej-poczcie/).

### Własna mapa strony dla wyszukiwarek

Każdy sklep na własnym serwerze sam wskazuje wyszukiwarkom swoją mapę strony. **Ty** nic nie robisz, a wyszukiwarka łatwiej znajduje Twoje produkty.

## Co zyskuje właściciel sklepu i klient?

- **Ty**: mniej plików i mniej ręcznego nadawania.
- **Klient**: instrukcję czyta od razu, dostaje cały zestaw i nie klika drugiego banera.

## Co się zmienia w codziennej pracy?

Domyślnie zostaje baner Sellf, więc nic nie musisz przełączać. Zakupy z serwera trafią do GA4 dopiero po wpisaniu **GA4 Measurement ID**.

## Jak zaktualizować?

Zaktualizuj do najnowszej wersji według [instrukcji aktualizacji](https://docs.sellf.app/pl/ui-upgrades/). Co jeszcze przyniosły kolejne wydania, pokazuje [wpis o 2026.12.7](/blog/co-nowego-2026-12-7/), a ile kosztuje Sellf i co ma w środku, zobaczysz w [funkcjach Sellfa](/#features).
