---
title: "Promocja weekendowa na jeden z trzech pakietów"
keyword: "promocja weekendowa"
description: "Promocja weekendowa w Sellfie: obniż cenę jednego z trzech pakietów do niedzieli, pokaż starą i nową cenę przy wyborze i pozwól jej wrócić samej."
date: 2026-12-30
topic: funnels
draft: true
cover:
  product: "Kurs z ćwiczeniami"
  price: "279 zł"
  button: "Wybierz"
  result: "Do niedzieli"
---

Promocja weekendowa na jeden pakiet to dwa pola w środkowym produkcie: **Cena promocyjna** i **Koniec promocji**. Link do wyboru zostaje ten sam. Klient od razu widzi starą cenę, nową cenę i termin.

<figure class="film">
<player-stack src="/assets/blog/promocja-jednego-pakietu/film-pl.mp4" poster="/assets/blog/promocja-jednego-pakietu/film-pl.webp" title="Weekendowa promocja na środkowy pakiet"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/promocja-jednego-pakietu/film-pl.webp" src="/assets/blog/promocja-jednego-pakietu/film-pl.mp4"></video></noscript>
<figcaption>Kuba włącza promocję, a klientka wybiera pakiet na telefonie. Dane są przykładowe, płatność w trybie testowym Stripe.</figcaption>
</figure>

## Jak ustawić promocję weekendową na jeden pakiet?

Przykład: Kuba sprzedaje [trzy wersje kursu pod jednym linkiem](/blog/trzy-warianty-cenowe/): sam kurs za 199 zł, kurs z ćwiczeniami za 349 zł i kurs z rozmową 1:1 za 799 zł. Od piątku do niedzieli środkowy ma kosztować 279 zł.

1. W piątek otwiera **Produkty** i edytuje kurs z ćwiczeniami.
2. W części **Sprzedaż i rozliczenia** wpisuje 279 w polu **Cena promocyjna**.
3. W polu **Koniec promocji** wybiera niedzielę, godzinę 20:00.
4. Klika **Aktualizuj produkt**.

<figure><img src="/assets/blog/promocja-jednego-pakietu/pl/krok-1-pola.webp" alt="Pola Cena promocyjna 279 i Koniec promocji w produkcie" width="922" height="557" loading="lazy" class="phone"></figure>

Pola początku promocji nie ma, więc nowa cena działa od zapisania. Dlatego włącz ją w piątek. Godzinę końca wpisujesz w swoim czasie. Na stronie wyboru klient widzi ją przeliczoną na swoją strefę, a w kasie z dopiskiem UTC.

## Co widzi klient?

Pod tym samym linkiem przy środkowym pakiecie jest przekreślone 349 zł, cena 279 zł i napis **Promocja kończy się** z datą i godziną.

<figure><img src="/assets/blog/promocja-jednego-pakietu/pl/krok-2-wybor.webp" alt="Strona wyboru na telefonie z przekreśloną ceną 349 zł, ceną 279 zł i terminem" width="926" height="2875" loading="lazy" class="phone"></figure>

Po kliknięciu **Wybierz** kasa pokazuje te same 279 zł.

<figure><img src="/assets/blog/promocja-jednego-pakietu/pl/krok-3-kasa.webp" alt="Kasa z kwotą 279 zł do zapłaty" width="1006" height="1332" loading="lazy" class="phone"></figure>

Po terminie wraca 349 zł bez Twojego udziału. Strona otwarta wcześniej pokazuje promocję aż do odświeżenia, ale kto po terminie kliknie **Wybierz**, widzi w kasie 349 zł.

## Co ustawić w którym przypadku?

| Co chcę | Co ustawiam | Co widzi klient |
|---|---|---|
| Weekend z terminem | **Cena promocyjna** i **Koniec promocji** | przekreśloną cenę i datę końca |
| Pierwsze 20 osób | **Cena promocyjna** i **Limit ilości** 20 | przekreśloną cenę i napis „Tylko … szt. w tej cenie!” |
| Weekend i limit naraz | **Cena promocyjna**, **Koniec promocji** i **Limit ilości** | datę i licznik, decyduje to, co nastąpi pierwsze |
| Taniej tylko dla newslettera | [kod rabatowy z terminem](/blog/kody-rabatowe-na-premiere/) | rabat w kasie po wejściu z linku z kodem |

Kod obniża też cenę promocyjną, więc gdy nie chcesz łączyć rabatów, na weekend wstrzymaj kody. Sam limit sztuk przy jednym produkcie opisuje [promocja dla pierwszych 50 osób](/blog/pierwsze-50-sztuk-taniej/).

## Czy to się opłaca?

Przykład: na każdej sprzedaży po 279 zł Kuba bierze 70 zł mniej. Jeśli w zwykły weekend sprzedaje 10 kursów z ćwiczeniami, to 3490 zł. Po 279 zł potrzebuje 13 sprzedaży, żeby wyjść na to samo, bo 12 to 3348 zł, a 13 to 3627 zł. Rachunek pomija podatek i opłaty.

## Na co uważać

- Pakiet za 279 zł jest o 80 zł droższy od najtańszego za 199 zł. Gdyby kosztował prawie tyle co tani, ten tańszy przestałby się sprzedawać.
- Ktoś, kto kupił w zeszłym tygodniu za 349 zł, może zapytać o różnicę. Zaplanuj odpowiedź wcześniej.
- Termin w ogłoszeniu ma być ten sam co w produkcie, na przykład: „Do niedzieli do 20:00 kurs z ćwiczeniami kosztuje 279 zł zamiast 349 zł. Link ten sam co zawsze”.
- Przed ogłoszeniem sprawdź po swojej stronie najniższą cenę z ostatnich 30 dni.

Sprawdź, [co Sellf daje za darmo i w Pro](/#pricing).
