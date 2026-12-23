---
title: "Sprzedaż miejsc na warsztaty z progami cen"
keyword: "sprzedaż miejsc na warsztaty"
description: "Sprzedaż miejsc na warsztaty z pulą i tańszym startem: ustaw termin, progi cen i licznik wolnych miejsc w Sellfie, żeby nie pilnować zapisów ręcznie."
date: 2026-12-23
topic: products
cover:
  product: "Warsztaty florystyczne"
  price: "47 zł"
  button: "Kup miejsce"
  result: "Kolejne miejsca po 67 zł"
draft: true
---

Sprzedaż miejsc na warsztaty ustawisz w Sellfie jako produkt z terminem, pulą miejsc i progami cen. Pierwsze osoby płacą mniej, a gdy tańsze miejsca się skończą, Sellf sam zaczyna sprzedawać po wyższej cenie. Nie liczysz zapisów ręcznie i nie zmieniasz ceny w nocy.

<figure class="film">
<player-stack src="/assets/blog/sprzedaz-miejsc-na-warsztaty/film-pl.mp4" poster="/assets/blog/sprzedaz-miejsc-na-warsztaty/film-pl.webp" title="Sprzedaż miejsc na warsztaty w Sellfie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/sprzedaz-miejsc-na-warsztaty/film-pl.webp" src="/assets/blog/sprzedaz-miejsc-na-warsztaty/film-pl.mp4"></video></noscript>
<figcaption>Od pytania o tańsze miejsca do koszyka kupującego z liczbą miejsc i ceną „Potem”, na przykładowych danych.</figcaption>
</figure>

Ewa prowadzi warsztaty florystyczne na 45 osób. Do tej pory zbierała zgłoszenia w wiadomościach i sama sprawdzała, kto zapłacił. Chce sprzedać 30 miejsc po 47 zł, a następne 15 po 67 zł. Jeśli sprzeda wszystkie, zbierze 30 × 47 zł i 15 × 67 zł, czyli 2415 zł. Przy jednej cenie 47 zł byłoby 2115 zł. To przykład, Twoje pule i ceny mogą być zupełnie inne.

## Jak ustawić sprzedaż miejsc na warsztaty

Wydarzenie to produkt jednorazowy. Nie może być subskrypcją, zestawem ani produktem z ceną, którą wybiera kupujący.

1. Utwórz produkt, ustaw cenę 47 i otwórz sekcję **Terminy i miejsca**.
2. Włącz **Tryb wydarzenia** i kliknij **Dodaj termin**.
3. Wpisz **Początek** i **Koniec**, **Strefa czasowa**, **Tytuł** oraz **Miejsce** albo **Link online (tylko kupujący)**.
4. W polu **Pula miejsc (puste: bez limitu)** wpisz 45.

   <figure><img src="/assets/blog/sprzedaz-miejsc-na-warsztaty/pl/krok-1-termin.webp" alt="Termin warsztatów: początek, koniec, strefa czasowa, tytuł, miejsce i pula 45 miejsc" width="850" height="1382" loading="lazy" class="phone"></figure>

5. W pierwszym progu cenowym ustaw **Cena**: 47 i **Miejsca w progu**: 30.
6. Kliknij **Dodaj próg**, ustaw **Cena**: 67 i zostaw puste miejsca w progu.

   <figure><img src="/assets/blog/sprzedaz-miejsc-na-warsztaty/pl/krok-2-progi.webp" alt="Dwa progi cenowe: 47 zł na 30 miejsc i 67 zł bez limitu" width="830" height="2174" loading="lazy" class="phone"></figure>

7. Zapisz produkt.

Próg może mieć też **Koniec sprzedaży**, na przykład tydzień przed warsztatami. Wtedy tańsza cena znika w wybranym dniu, nawet jeśli zostały miejsca.

Kolejny termin tych samych warsztatów dodasz przyciskiem **Dodaj termin** w tym samym produkcie. Każdy ma własną pulę i własne progi, a kupujący wybiera datę w koszyku.

Po zapisaniu kliknij przy terminie **Co zobaczy kupujący / zamówienia**. Zobaczysz sprzedane, zarezerwowane i wolne miejsca oraz listę zamówień z uczestnikami.

## Co widzi kupujący

W koszyku kupujący wybiera termin i widzi cenę, liczbę miejsc, na przykład „Zostało 30 miejsc w tej cenie”, oraz informację „Potem 67 zł”. Wie więc, ile zapłaci teraz i ile później. Po zakupie dostaje dostęp mailem, a link online widzą tylko osoby, które kupiły ten termin.

<figure><img src="/assets/blog/sprzedaz-miejsc-na-warsztaty/pl/krok-3-koszyk.webp" alt="Koszyk warsztatów: cena 47 zł, „Zostało 30 miejsc w tej cenie” i „Potem 67 zł”" width="893" height="658" loading="lazy" class="phone"></figure>

Gdy kupujący przechodzi do płatności, Sellf rezerwuje mu miejsce na 30 minut. Rezerwacje zmniejszają liczbę dostępnych miejsc, więc dwie osoby nie dostaną ostatniego.

## Na co uważać

Na serwerze ustaw zadanie cron, które co minutę zwalnia wygasłe rezerwacje. Jest opisane w dokumentacji wydarzeń i bez niego porzucone płatności mogą dłużej blokować miejsca.

Jeśli jedna osoba ma kupić kilka miejsc naraz, włącz w sekcji **Dane w koszyku** moduły **Ilość** i **Uczestnicy**. Kupujący wpisze wtedy dane każdego, kto przyjdzie.

Terminu, który ma już rezerwacje, nie usuniesz. Możesz zmienić jego datę i miejsce albo zamknąć sprzedaż, odznaczając **Sprzedaż otwarta**. Eksport uczestników do CSV wymaga darmowej licencji Registered.

Przed otwarciem sprzedaży zrób próbny zakup i przeczytaj mail z dostępem. Na własnym serwerze trzeba zaktualizować szablon magic linka, żeby pokazywał termin i link online.

Przy rosnących progach Sellf nie pokazuje porównania z najniższą ceną z 30 dni, bo traktuje je jako harmonogram cen. Sprawdź, czy to pasuje do Twojej oferty i przepisów, które Cię dotyczą.

Zobacz [wydarzenia w funkcjach Sellfa](/#feature-events) i [licencje Sellfa](/#pricing).
