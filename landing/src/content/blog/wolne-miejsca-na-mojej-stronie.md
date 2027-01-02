---
title: "Licznik wolnych miejsc na stronie i cena teraz"
keyword: "licznik wolnych miejsc na stronie"
description: "Licznik wolnych miejsc na stronie, którą już masz: wklej gotowy fragment, pokaż, ile miejsc zostało i ile teraz kosztują, a klik prowadzi do zakupu."
date: 2026-12-29
topic: integrations
draft: true
cover:
  product: "Rejs po jeziorze"
  price: "390 zł"
  button: "Kup miejsce"
  result: "Zostały 4 miejsca"
---

Licznik wolnych miejsc na stronie, którą już masz, zrobisz z gotowego fragmentu kodu. Terminy i ceny ustawiasz w Sellfie, a Twoja strona pyta sklep, ile miejsc zostało i ile teraz kosztują. Kliknięcie w licznik otwiera zakup właśnie tego terminu.

<figure class="film">
<player-stack src="/assets/blog/wolne-miejsca-na-mojej-stronie/film-pl.mp4" poster="/assets/blog/wolne-miejsca-na-mojej-stronie/film-pl.webp" title="Licznik wolnych miejsc na stronie rejsu"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/wolne-miejsca-na-mojej-stronie/film-pl.webp" src="/assets/blog/wolne-miejsca-na-mojej-stronie/film-pl.mp4"></video></noscript>
<figcaption>Licznik na stronie organizatora przed zakupem i po nim, na wymyślonych danych.</figcaption>
</figure>

## Jak zrobić licznik wolnych miejsc na stronie?

Tomek organizuje weekendowe rejsy po jeziorze. Opis wyjazdu ma na swojej stronie, a miejsca sprzedaje w Sellfie. Rejs ma 12 miejsc: 6 po 390 zł i 6 po 450 zł. Gdy sprzeda wszystkie, zbierze 6 × 390 zł i 6 × 450 zł, czyli 5040 zł. Po dwóch sprzedanych licznik mówi „4 miejsca po 390 zł, potem 450 zł”. To przykład, Twoje liczby mogą być inne.

1. Ustaw w sklepie termin z pulą i progami. Krok po kroku pokazuje to [sprzedaż miejsc na warsztaty](/blog/sprzedaz-miejsc-na-warsztaty/).
2. Dopisz adres swojej strony w ustawieniach hostingu sklepu, w zmiennej `SELLF_EMBED_ALLOWED_ORIGINS`, żeby mogła zapytać o miejsca. Wpisz sam początek, np. `https://rejsytomka.pl`, bez dalszej części linku, i uruchom sklep ponownie. Ten sam krok opisuje [kasa na własnej stronie](/blog/formularz-zapisu-na-wlasnej-stronie/).
3. Wklej fragment tam, gdzie ma stać licznik, i zmień dwie linijki: adres sklepu i adres produktu.

```html
<div id="miejsca"></div>
<script>
  const sklep = 'https://sklep.example.com'; // 1. adres Twojego sklepu
  const produkt = 'rejs'; // 2. adres produktu: to, co w linku stoi po /p/
  const box = document.querySelector('#miejsca');
  const line = (text, query = '') => Object.assign(document.createElement('a'),
    { href: `${sklep}/p/${produkt}${query}`, textContent: text, style: 'display:block' });
  box.append(line('Sprawdź wolne miejsca'));
  fetch(`${sklep}/api/public/products/${produkt}/availability`, { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then(({ currency, sessions }) => {
      const money = (n) => new Intl.NumberFormat('pl-PL', { style: 'currency', currency, trailingZeroDisplay: 'stripIfInteger' }).format(n);
      if (sessions.length) box.replaceChildren(...sessions.map((s) => {
        const day = new Date(s.startsAt).toLocaleDateString('pl-PL', { timeZone: s.timezone, day: 'numeric', month: 'long' });
        const tier = s.currentTier;
        if (!tier || s.soldOut) return line(`${day}: ${s.soldOut ? 'Brak miejsc' : 'zapisy zamknięte'}`);
        const left = tier.seatsLeft ?? s.remaining;
        const word = { one: 'miejsce', few: 'miejsca' }[new Intl.PluralRules('pl').select(left)] ?? 'miejsc';
        const next = s.nextTierPrice === null ? '' : `, potem ${money(s.nextTierPrice)}`;
        return line(`${day}: ${left === null ? '' : `${left} ${word} po `}${money(tier.price)}${next}`, `?session=${s.id}`);
      }));
    }).catch(() => {});
</script>
```

Każdy przyszły termin dostaje swoją linijkę z datą, więc jeden fragment obsłuży cały sezon rejsów. Czytelnik widzi liczbę i cenę od razu przy opisie wyjazdu, a po kliknięciu ląduje w sklepie z zaznaczoną datą. Termin, który już się zaczął, znika z licznika sam. Gdy sklep nie odpowie, na stronie zostaje zwykły link „Sprawdź wolne miejsca”.

Na stronie Tomka przed zakupem stoją cztery miejsca po 390 zł.

<figure><img src="/assets/blog/wolne-miejsca-na-mojej-stronie/pl/krok-1-licznik.webp" alt="Strona rejsu z licznikiem: 4 miejsca po 390 zł, potem 450 zł" width="936" height="590" loading="lazy" class="phone"></figure>

Po kliknięciu kupujący widzi ten sam termin, już zaznaczony, i te same cztery miejsca.

<figure><img src="/assets/blog/wolne-miejsca-na-mojej-stronie/pl/krok-2-koszyk.webp" alt="Koszyk rejsu z wybranym terminem, ceną 390 zł i 4 miejscami w tej cenie" width="893" height="658" loading="lazy" class="phone"></figure>

Po jednym zakupie ta sama strona pokazuje trzy miejsca, bez żadnej zmiany w kodzie.

<figure><img src="/assets/blog/wolne-miejsca-na-mojej-stronie/pl/krok-3-po-zakupie.webp" alt="Ta sama strona po zakupie: 3 miejsca po 390 zł, potem 450 zł" width="936" height="590" loading="lazy" class="phone"></figure>

## Kiedy liczba się zmienia?

Gdy kupujący przechodzi do płatności, miejsce znika z licznika na 30 minut. Po zapłacie zostaje zajęte. Jeśli ktoś przerwie płatność, po tym czasie miejsce znów się pojawia. Przy przelewie tradycyjnym miejsce czeka domyślnie 48 godzin, a czas możesz zmienić w [ustawieniach przelewu](https://docs.sellf.app/pl/bank-transfers/). Miejsce wraca też po pełnym zwrocie pieniędzy.

## Co pokazać przy jakim terminie?

| Sytuacja | Co widzi czytelnik | Co ustawiasz |
|---|---|---|
| Mało miejsc | liczbę i cenę | pulę miejsc |
| Cena ma rosnąć | cenę teraz i następną | dwa progi |
| Termin bez limitu | samą datę i cenę | puste pole puli i miejsc w progu |
| Wyprzedane | „Brak miejsc” | dodaj następny termin |

Pusta pula to brak limitu, więc licznik nie ma wtedy czego liczyć. Dla samego wyprzedanego terminu sklep nie zbiera zapisów. [Lista oczekujących](/blog/lista-oczekujacych-przed-kursem/) działa, gdy wyłączysz cały produkt. Wyłączony produkt nie ma licznika: zostaje link, który prowadzi do zapisu na listę, a bez niej na stronę „nie znaleziono”.

## Na co uważać

Licznik pokazuje prawdziwą liczbę, więc nie dopisuj obok niego własnego „ostatnie miejsca”. Liczba może się zmienić, gdy ktoś czyta Twoją stronę, a o miejscu decyduje koszyk.

Zanim opublikujesz stronę, kup jedno miejsce na próbę, odśwież ją i zobacz, czy liczba spadła. Jeśli widzisz tylko link, sprawdź adres strony w ustawieniach sklepu i adres produktu w drugiej linijce. Po każdej zmianie w sklepie wystarczy odświeżyć stronę, fragmentu nie ruszasz.

Zobacz [wydarzenia w funkcjach Sellfa](/#feature-events) i [co jest za darmo, a co w Pro](/#pricing).
