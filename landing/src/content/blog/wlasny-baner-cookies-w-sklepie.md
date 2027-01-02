---
title: "Jeden baner cookies na stronie i w sklepie"
keyword: "jeden baner cookies na stronie i w sklepie"
description: "Sprawdź, jak mieć jeden baner cookies na stronie i w sklepie: klientka odpowiada raz, a sklep w wersji Pro czyta tę samą zgodę. Kroki i ograniczenia."
date: 2026-12-29
topic: integrations
draft: true
cover:
  product: "Plan ćwiczeń"
  price: "79 zł"
  button: "Kupuję"
  result: "Pytanie tylko raz"
---

Tak, sklep może korzystać z banera z Twojej strony, w wersji Pro. Jeden baner cookies na stronie i w sklepie oznacza, że klientka odpowiada na pytanie o ciasteczka raz, a sklep czyta tę odpowiedź. Bez Pro pyta własnym banerem.

<figure class="film">
<player-stack src="/assets/blog/wlasny-baner-cookies-w-sklepie/film-pl.mp4" poster="/assets/blog/wlasny-baner-cookies-w-sklepie/film-pl.webp" title="Jedno pytanie o ciasteczka na stronie i w sklepie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/wlasny-baner-cookies-w-sklepie/film-pl.webp" src="/assets/blog/wlasny-baner-cookies-w-sklepie/film-pl.mp4"></video></noscript>
<figcaption>Ewa podłącza baner ze strony do sklepu. Strona, klientka i ceny są wymyślone.</figcaption>
</figure>

## Jak mieć jeden baner cookies na stronie i w sklepie?

Przykład: Ewa jest fizjoterapeutką. Ma stronę z banerem cookies, a obok sklep z planem ćwiczeń za 79 zł. Ola akceptuje ciasteczka na stronie, klika „Zobacz plan” i w sklepie widzi drugie pytanie. Ten krok Ewa może jej oszczędzić.

<figure><img src="/assets/blog/wlasny-baner-cookies-w-sklepie/pl/dwa-banery.webp" alt="Drugie pytanie o ciasteczka w sklepie" width="780" height="1400" loading="lazy" class="phone"></figure>

W panelu:

1. Otwórz **Integracje**, kartę **Zgody**.
2. W **Kto pyta kupującego o zgodę na ciasteczka** wybierz **Baner z Twojej strony**.
3. Wskaż **Twój system zgód** albo zostaw **Wykryj sam**.
4. W **Wklej kod banera** wklej ten sam kod, który masz na stronie, i kliknij **Zapisz Konfigurację**.

<figure><img src="/assets/blog/wlasny-baner-cookies-w-sklepie/pl/kod-banera.webp" alt="Wybrany Baner z Twojej strony i wklejony kod banera" width="893" height="1162" loading="lazy" class="phone"></figure>

5. Najpierw odpowiedz na pytanie w banerze na swojej stronie, w tej samej przeglądarce. Potem kliknij **Sprawdź na żywo**. Panel pokaże, jaki system wykrył i jaką decyzję widzi.

<figure><img src="/assets/blog/wlasny-baner-cookies-w-sklepie/pl/sprawdz.webp" alt="Wynik Sprawdź na żywo z wykrytym systemem vanilla-cookieconsent" width="893" height="466" loading="lazy" class="phone"></figure>

Gdy panel pokaże zablokowany adres, kliknij **Dodaj do dozwolonych** i zapisz jeszcze raz.

## Co wpisujesz przy swoim banerze?

| Twój baner | Co wpisujesz |
|---|---|
| Cookiebot | nic, tylko kod |
| CookieYes | nic, tylko kod |
| TrackStack | blok konfiguracji ze swojej strony |
| vanilla-cookieconsent | nazwę ciasteczka, jeśli to nie `cc_cookie`; skrypt startowy ma [poczekać na bibliotekę](https://docs.sellf.app/pl/cookie-consent/) |
| Własne ciasteczko | jego nazwę i tekst, który oznacza zgodę |

Są też inne systemy, ich lista jest w [dokumentacji zgód](https://docs.sellf.app/pl/cookie-consent/). Przy Cookiebocie użyj trybu ręcznego, bo automatyczne blokowanie może zatrzymać formularz płatności.

## Kiedy klientka naprawdę zobaczy pytanie raz?

Odpowiedź siedzi w ciasteczku, więc sklep musi być pod tą samą domeną główną co strona, na przykład `twojastrona.pl` i `sklep.twojastrona.pl`. Uważaj na adres z `www`: w ustawieniach banera wskaż domenę główną (w vanilla-cookieconsent: `cookie: { domain: 'twojastrona.pl' }`), bo inaczej sklep nie zobaczy odpowiedzi.

Pomiar z 29.12.2026: po zgodzie na `www.twojastrona.pl` z domeną główną sklep nie pytał drugi raz. Bez niej pytał od nowa, tak samo jak sklep pod zupełnie inną domeną. Cookiebot ma [wspólną zgodę dla kilku domen](https://support.cookiebot.com/hc/en-us/articles/360003792573) (stan z 29.12.2026). W vanilla-cookieconsent takiej opcji nie ma.

<figure><img src="/assets/blog/wlasny-baner-cookies-w-sklepie/pl/sklep-bez-banera.webp" alt="Sklep z planem ćwiczeń, bez pytania o ciasteczka" width="780" height="1400" loading="lazy" class="phone"></figure>

## Jak sprawdzić to u siebie?

Po zapisie otwórz swoją stronę w oknie prywatnym, odpowiedz na pytanie o ciasteczka i przejdź do sklepu. Gdy pytanie nie wraca, wszystko gra. Gdy wraca, sprawdź domenę ciasteczka i to, czy w panelu wklejony jest ten sam kod, który działa na stronie.

## Co jeszcze warto wiedzieć?

- Brak odpowiedzi klientki to brak zgody.
- Baner działa w sklepie, na stronie produktu i w kasie. W panelu i na koncie kupującego go nie ma.
- Po wygaśnięciu Pro baner działa dalej, tylko nie zmienisz jego ustawień. Do banera Sellfa wrócisz zawsze.

## Kiedy zostać przy banerze Sellfa?

Gdy nie masz strony z banerem albo nie prowadzisz reklam. Baner Sellfa jest w każdej wersji. Jeśli mierzysz zakupy z reklam, zobacz [wpis o Pixelu i Conversions API](/blog/reklamy-i-zgoda-na-ciasteczka/) oraz [skąd przychodzą kupujący](/blog/skad-przychodza-kupujacy/). Cenę wersji Pro pokaże w cenniku przycisk [Sprawdź ofertę](/#pricing).
