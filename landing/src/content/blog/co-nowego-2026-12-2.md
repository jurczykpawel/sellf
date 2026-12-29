---
title: "Nowości w Sellfie 2026.12.2 dla Twojego sklepu"
keyword: "nowości w Sellfie 2026.12.2"
description: "Nowości w Sellfie 2026.12.2 i sąsiednich wydaniach: logowanie z firmowej poczty, zwroty, promocja od nowa i historia sprzedaży z poprzedniego sklepu."
date: 2026-12-29
topic: news
cover:
  product: "Kurs szydełkowania"
  price: "149 zł"
  button: "Kup taniej"
  result: "Promocja od nowa"
draft: true
---

Nowości w Sellfie 2026.12.2 i sąsiednich wydaniach: klient z firmową pocztą loguje się bez kłopotu, powtarzasz promocję i przenosisz historię sprzedaży. 2026.12.1 wyszło 14 grudnia, a 2026.12.2 i 2026.12.3 19 grudnia 2026. Te zmiany ma też [nowszy Sellf](/blog/co-nowego-2026-12-7/), więc aktualizujesz od razu do najnowszego.

<figure class="film">
<player-stack src="/assets/blog/co-nowego-2026-12-2/film-pl.mp4" poster="/assets/blog/co-nowego-2026-12-2/film-pl.webp" title="Druga promocja po wyzerowaniu licznika"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/co-nowego-2026-12-2/film-pl.webp" src="/assets/blog/co-nowego-2026-12-2/film-pl.mp4"></video></noscript>
<figcaption>Marta zeruje licznik i kupujący znów widzi niższą cenę. Dane są wymyślone.</figcaption>
</figure>

## Jakie nowości w Sellfie 2026.12.2 zyskuje właściciel sklepu?

Pełna lista zmian jest w notatkach wydań na GitHubie: [2026.12.1](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.1), [2026.12.2](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.2) i [2026.12.3](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.3). Niżej to, co odczujesz na co dzień.

### Promocja od nowa jednym przyciskiem

Przykład: Marta dwa miesiące temu sprzedała 50 kursów szydełkowania po 149 zł i chce powtórzyć promocję. W produkcie widzi pole **Sprzedane po cenie promocyjnej** i klika **Wyzeruj licznik**.

**Ty** masz znów 50 sztuk w niższej cenie, bez zakładania nowego produktu. **Klient** widzi niższą cenę i informację, ile sztuk zostało. Pierwszą promocję opisujemy w [promocji dla pierwszych 50 osób](/blog/pierwsze-50-sztuk-taniej/).

<figure><img src="/assets/blog/co-nowego-2026-12-2/pl/krok-1-licznik.webp" alt="Pole Sprzedane po cenie promocyjnej z wynikiem 50 na 50 i przyciskiem Wyzeruj licznik" width="800" height="300" loading="lazy" class="phone"></figure>

Po kliknięciu i potwierdzeniu licznik pokazuje zero, a limit liczy się od nowa.

<figure><img src="/assets/blog/co-nowego-2026-12-2/pl/krok-2-wyzerowany.webp" alt="Komunikat o wyzerowaniu licznika promocji" width="800" height="300" loading="lazy" class="phone"></figure>

Na stronie kursu znów widać 149 zł i 50 sztuk.

<figure><img src="/assets/blog/co-nowego-2026-12-2/pl/krok-3-znowu-promocja.webp" alt="Strona kursu z przekreśloną ceną 200 zł, ceną 149 zł i 50 sztukami w tej cenie" width="800" height="600" loading="lazy" class="phone"></figure>

### Link logowania działa z firmową pocztą

Filtr firmowej poczty może otworzyć link pierwszy, a klient i tak się zaloguje. W innej przeglądarce widzi przycisk **Zaloguj się** i klika go.

**Ty** dostajesz mniej maili o wygasłym linku. **Klient** wchodzi do materiałów za pierwszym razem. Zobacz [link logowania w firmowej poczcie](/blog/maile-logowania-w-firmowej-poczcie/).

### Zwroty: dowolna kwota i przelewy

Zatwierdzasz prośbę o zwrot i możesz wpisać inną kwotę, na przykład połowę. Gdy klient płacił przelewem, odsyłasz pieniądze z banku i zapisujesz zwrot w panelu.

**Ty** masz całą historię w jednym miejscu. **Klient** dostaje umówioną kwotę. Jak włączyć prośby, opisuje [zwrot kursu online](/blog/przyjmowanie-zwrotow/).

### Niezapisane zmiany i pole do poprawy

Edytujesz produkt i przez pomyłkę zamykasz kartę przeglądarki. Przeglądarka najpierw pyta, czy na pewno. W kasie, gdy brakuje jakiejś informacji, klient trafia od razu do tego pola.

**Ty** nie tracisz wpisanych opisów. **Klient** szybciej kończy zakup.

### Historia z poprzedniego sklepu

Przenosisz się do Sellfa i chcesz zabrać ze sobą zamówienia, klientów i ich dostępy. Możesz to zrobić przez API albo z pomocą agenta AI, a błędną partię cofasz. Szczegóły są w [dokumentacji importu](https://docs.sellf.app/pl/import-history/).

**Ty** widzisz stare zamówienia obok nowych. **Klient** dalej ma to, co kupił.

### Zmiana klucza Stripe bez ustawiania od nowa

Wymieniasz klucz Stripe na nowy z tego samego konta. Powiadomienia o płatnościach dalej działają. Który klucz wybrać, pokazuje [klucz Stripe z ograniczeniami](/blog/klucz-stripe-z-ograniczeniami/).

**Ty** masz mniej pracy przy zmianie. **Klient** nic nie zauważa.

## Co zyskuje klient?

- Loguje się także wtedy, gdy pocztę sprawdza firmowy filtr.
- Widzi w kasie, co poprawić, i tam od razu trafia.
- Dostaje zwrot w uzgodnionej kwocie.
- Zachowuje zakupy po przenosinach sklepu.

## Co się zmienia w codziennej pracy?

Po aktualizacji do 2026.12.2 sklep z kluczem Stripe z ograniczeniami pokaże baner z prośbą o ponowne sprawdzenie uprawnień. Zrób to raz i gotowe. Statystyki kuponu pokazują też osobno każdą walutę, w której ktoś z niego skorzystał.

## Jak zaktualizować?

Zaktualizuj sklep od razu do najnowszej wersji według [instrukcji aktualizacji](https://docs.sellf.app/pl/ui-upgrades/). Przy okazji przeczytaj, co zrobić po aktualizacji do [nowszego Sellfa](/blog/co-nowego-2026-12-7/). Co jeszcze potrafi Sellf, zobaczysz w [funkcjach Sellfa](/#features).
