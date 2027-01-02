---
title: "Nowości w Sellfie 2026.12.0: co z nich masz"
keyword: "nowości w Sellfie 2026.12.0"
description: "Nowości w Sellfie 2026.12.0: formularz pyta, co sprzedajesz, stary produkt idzie do archiwum, zwrot zabiera tylko swój okres, a mail z dostępem dochodzi."
date: 2026-12-30
topic: news
draft: true
cover:
  product: "Warsztaty ceramiczne"
  price: "180 zł"
  button: "Wydarzenie"
  result: "Pola same"
---

Nowości w Sellfie 2026.12.0 z 12 grudnia 2026: dodając produkt, odpowiadasz na pytanie, co sprzedajesz, a kupiony kurs schowasz bez odbierania dostępu. Te zmiany ma też każdy nowszy Sellf, więc aktualizuj od razu do [najnowszej wersji](/blog/co-nowego-2026-12-7/).

<figure class="film">
<player-stack src="/assets/blog/co-nowego-2026-12-0/film-pl.mp4" poster="/assets/blog/co-nowego-2026-12-0/film-pl.webp" title="Od pytania „Co sprzedajesz?” do strony warsztatów"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/co-nowego-2026-12-0/film-pl.webp" src="/assets/blog/co-nowego-2026-12-0/film-pl.mp4"></video></noscript>
<figcaption>Iga wybiera wydarzenie, dodaje termin i publikuje stronę warsztatów. Dane są przykładowe.</figcaption>
</figure>

## Jakie są nowości w Sellfie 2026.12.0 i co z tego masz?

Sześć zmian, każda na jednej sytuacji. Opisuję, jak działają dziś. Pełna lista jest w [notatkach wydania na GitHubie](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.0).

### Formularz pyta, co sprzedajesz

Iga chce przyjmować zapisy na warsztaty z ceramiki. Klika **Dodaj produkt** i na pytanie **Co sprzedajesz?** wybiera **Wydarzenie**. Formularz pokazuje pola na termin i liczbę miejsc.

**Ty** nie szukasz ustawień po całym formularzu. **Klient** widzi przy zakupie termin, który wybiera. Dla prostego pliku przejdź przez [pierwszy produkt krok po kroku](/blog/pierwszy-produkt-z-podpowiedziami/).

<figure><img src="/assets/blog/co-nowego-2026-12-0/pl/krok-1-wybor.webp" alt="Pytanie „Co sprzedajesz?” i sześć wyborów w formularzu nowego produktu" width="859" height="1315" loading="lazy" class="phone"></figure>

Po wyborze wydarzenia w formularzu są terminy i miejsca.

<figure><img src="/assets/blog/co-nowego-2026-12-0/pl/krok-2-termin.webp" alt="Termin warsztatów: początek, koniec, strefa czasowa, tytuł, miejsce i 12 miejsc" width="850" height="1382" loading="lazy" class="phone"></figure>

Po publikacji klient widzi stronę z terminem.

<figure><img src="/assets/blog/co-nowego-2026-12-0/pl/krok-3-strona.webp" alt="Strona warsztatów ceramicznych z terminem do wyboru" width="931" height="1022" loading="lazy" class="phone"></figure>

### Stary produkt idzie do archiwum

Kasujesz zeszłoroczny kurs, który ktoś już kupił. Sellf pyta **Przenieść do archiwum?** zamiast go usuwać.

**Ty** masz w sklepie tylko aktualną ofertę i zachowujesz zamówienia. **Kupujący** dalej otwierają kurs. Różnicę między archiwum a wyłączeniem opisuje [wycofanie produktu ze sprzedaży](/blog/archiwum-zamiast-usuwania/).

### Zwrot zabiera tylko swój okres

Ola kupiła dwa razy po 30 dni dostępu. Oddajesz jej pieniądze za drugi zakup, a pierwsze 30 dni zostaje.

**Ty** nie przeliczasz dat ręcznie. **Klientka** zachowuje dni, za które zapłaciła. Zobacz, [jak przyjąć zwrot](/blog/przyjmowanie-zwrotow/).

### Mail z dostępem po zamknięciu strony

Kuba kupuje bez konta, płaci i od razu zamyka stronę. Pierwszy mail z dostępem i tak do niego trafia.

**Ty** dostajesz mniej pytań „zapłacone, a gdzie kurs?”. **Klient** nie musi wracać na stronę potwierdzenia.

### Agent AI połączony ze sklepem

Prosisz agenta AI o szkic nowego produktu albo o sprzedaż z ostatniego tygodnia. Łączy się ze sklepem kluczem, który tworzysz po bezpłatnej rejestracji.

**Ty** mniej klikasz przy powtarzalnych rzeczach. **Klient** widzi produkt dopiero wtedy, gdy go opublikujesz. Zanim dasz klucz, przeczytaj, [na co pozwala agent w sklepie](/blog/agent-ai-w-sklepie/).

### Korekta faktury odnotowana w panelu

Oddajesz całą kwotę za szkolenie, do którego poszła faktura z Twojego programu. Po wystawieniu tam korekty klikasz w Sellfie **Oznacz jako skorygowaną**.

**Ty** wiesz, które korekty są zrobione. **Klient** dostaje korektę tak jak dotąd, z Twojego programu do faktur.

## Co zyskuje klient?

- Zmienia liczbę sztuk albo dodaje dodatek w koszyku, a wpisana karta zostaje.
- Dostaje pierwszy mail z dostępem, także po zakupie bez konta.
- Po zwrocie jednego zakupu zachowuje dostęp z pozostałych.

## Co się zmienia w codziennej pracy?

Przed większymi zmianami włączysz przerwę techniczną w **Ustawienia → System → Przerwa w działaniu**. Klienci zobaczą Twój komunikat zamiast kasy.

Gdy płatność przestaje pasować do produktu, na przykład cena zmieniła się w trakcie płacenia, sprawdź **Płatności**. Sellf ją tam zapisuje, a w części przypadków czeka na Twoją decyzję.

Dane Twoich klientów są w tym wydaniu lepiej chronione.

## Jak zaktualizować?

1. Zaktualizuj sklep do najnowszej wersji według [instrukcji aktualizacji](https://docs.sellf.app/pl/ui-upgrades/). Sklep na 2026.10.6 albo starszej wersji najpierw przechodzi na 2026.11.0.
2. Wklej w Supabase nowe szablony i tematy e-maili. Pokazuje to [konfiguracja e-maili](https://docs.sellf.app/pl/email-setup/).
3. Jeśli masz podłączonego agenta AI przez starszy, osobny serwer MCP, [podłącz go na nowo](https://docs.sellf.app/pl/connect-ai-agent/).

Co Sellf potrafi, zobaczysz w [funkcjach Sellfa](/#features).
