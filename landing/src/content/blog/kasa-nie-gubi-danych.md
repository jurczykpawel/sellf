---
title: "Zmiana ilości w koszyku: dane klienta zostają"
keyword: "zmiana ilości w koszyku"
description: "Zmiana ilości w koszyku bez ponownego wpisywania danych: suma się przelicza, a e-mail i dane do faktury zostają. Przykład, ustawienia i test sklepu."
date: 2026-12-29
topic: payments
cover:
  product: "Wzór umowy o dzieło"
  price: "400 zł"
  field: "magda@example.com"
  button: "Zapłać"
  result: "Dane zostają"
draft: true
---

Nie, klient nie musi wpisywać wszystkiego od nowa. W Sellfie zmiana ilości w koszyku bez ponownego wpisywania danych to zwykły ruch: zmienia się suma, a e-mail i dane do faktury zostają. Tak samo przy dodatku.

<figure class="film">
<player-stack src="/assets/blog/kasa-nie-gubi-danych/film-pl.mp4" poster="/assets/blog/kasa-nie-gubi-danych/film-pl.webp" title="Magda zmienia liczbę sztuk i płaci"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/kasa-nie-gubi-danych/film-pl.webp" src="/assets/blog/kasa-nie-gubi-danych/film-pl.mp4"></video></noscript>
<figcaption>Magda wpisuje e-mail i dane firmy, zmienia jedną sztukę na trzy, dodaje checklistę i płaci. Dane są przykładowe.</figcaption>
</figure>

## Jak działa zmiana ilości w koszyku?

Weźmy przykład. Piotr sprzedaje wzór umowy o dzieło za 120 zł od osoby i dodatek „Checklista” za 40 zł. Magda z biura wpisuje e-mail i dane firmy, a potem przypomina sobie, że umowę dostaną trzy osoby.

Zmienia liczbę sztuk z 1 na 3, a suma rośnie z 120 zł do 360 zł. Dodaje checklistę i płaci 400 zł. Dane firmy i e-mail są tam, gdzie były. Numer karty też zostaje. Jeśli każda osoba ma dostać własny dostęp, w **Danych w koszyku** włącz też **Uczestników**.

<figure><img src="/assets/blog/kasa-nie-gubi-danych/pl/email-i-suma.webp" alt="Kasa z dodatkiem: razem 400 zł, a pod spodem wpisany e-mail" width="1000" height="600" loading="lazy" class="phone"></figure>

A kod rabatowy? Trafia do kasy z linku z kodem, więc klient go nie przepisuje. Kod −10% bez ograniczenia do produktu liczy się od całego zamówienia razem z dodatkiem: 400 zł minus 40 zł to 360 zł. Więcej o tym we wpisie [o polu na kod](/blog/pole-na-kod-rabatowy/).

Dla Ciebie to mniej pytań typu „ile mam teraz zapłacić?”, bo suma na przycisku **Zapłać** zmienia się razem z koszykiem. Piotr dostaje zamówienie z kwotą, którą klientka widziała w koszyku.

<figure><img src="/assets/blog/kasa-nie-gubi-danych/pl/zamowienie.webp" alt="Zamówienie Magdy na 400 zł na liście płatności" width="1440" height="120" loading="lazy"></figure>

## Kiedy coś trzeba wpisać ponownie?

| Sytuacja | Co zostaje |
|---|---|
| Zmiana liczby sztuk, dodatku albo e-maila | Dane i karta |
| Liczba spoza dozwolonego zakresu | Dane zostają, **Zapłać** czeka. Po poprawieniu liczby numer karty trzeba wpisać jeszcze raz |
| Odświeżenie strony w tej samej karcie | E-mail. Dane do faktury i karta są puste, a liczba sztuk wraca do 1 |
| Powrót następnego dnia w nowym oknie | Klient bez logowania zaczyna od pustego koszyka |

Dlatego wygodniej dokończyć zakup za jednym razem. A gdy ktoś wyjdzie bez płacenia, zobacz, [co zrobić z porzuconą płatnością](/blog/porzucone-platnosci/).

## Gdzie to włączyć?

Liczbę sztuk ustawiasz w produkcie: **Dane w koszyku**, potem **Własny koszyk dla tego produktu** i **Ilość**. Pole **Maksimum** mówi, ile najwięcej można zamówić. To działa dla zwykłych produktów kupowanych raz, bez własnej kwoty.

Dodatek ustawiasz w panelu **Order Bumps**: kliknij **Utwórz Bump**, wybierz **Produkt Główny (Wyzwalacz)** i **Produkt Bump (Oferta)**, a potem **Zapisz Order Bump**. O tym, po co dodatek, piszemy w [jak zwiększyć wartość zamówienia](/blog/jak-zwiekszyc-wartosc-zamowienia/). Dane firmy z NIP opisuje [osobny wpis](/blog/faktura-po-nipie/).

## Test sklepu w pięciu ruchach

1. Otwórz koszyk z linku z kodem.
2. Wpisz swój e-mail.
3. Zmień liczbę sztuk.
4. Dodaj dodatek.
5. Sprawdź, czy e-mail i suma się zgadzają.

Przejdź te ruchy na telefonie i na komputerze, bo klienci kupują na jednym i drugim. Koszyk i dodatki bez prowizji od sprzedaży opisują [funkcje Sellfa](/#features).
