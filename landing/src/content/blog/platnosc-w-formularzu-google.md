---
title: "Płatność w formularzu Google za udział w zajęciach"
keyword: "płatność w formularzu Google"
description: "Czy działa płatność w formularzu Google? Porównaj przelew, dodatek i stronę z płatnością na przykładzie warsztatu dla 12 osób po 120 zł za miejsce."
date: 2026-12-26
topic: integrations
cover:
  product: "Chleb na zakwasie"
  price: "120 zł"
  button: "Opłać miejsce"
  result: "Brak wolnych miejsc"
draft: true
---

Płatność w formularzu Google wymaga dodatku. Sam formularz zbiera odpowiedzi, więc możesz też podać numer konta albo wysłać ludzi na stronę, gdzie zapiszą się i zapłacą za jednym razem. Na jeden mały warsztat wśród znajomych wystarczy formularz z przelewem.

<figure class="film">
<player-stack src="/assets/blog/platnosc-w-formularzu-google/film-pl.mp4" poster="/assets/blog/platnosc-w-formularzu-google/film-pl.webp" title="Płatność w formularzu Google za udział w zajęciach"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/platnosc-w-formularzu-google/film-pl.webp" src="/assets/blog/platnosc-w-formularzu-google/film-pl.mp4"></video></noscript>
<figcaption>Ola kupuje ostatnie miejsce. Basia otwiera zamówienie w Sellfie. Dane są wymyślone.</figcaption>
</figure>

## Czy Formularz Google przyjmuje płatności?

Nie. W [Formularzach Google](https://support.google.com/docs/answer/6281888) możesz zapytać, kto przyjdzie w sobotę. Odpowiedzi [zapiszesz w arkuszu](https://support.google.com/docs/answer/2917686). Żeby sprawdzić, od kogo przyszło 120 zł, otwierasz jeszcze konto w banku.

## Jak działa płatność w formularzu Google i jakie są trzy drogi?

Weźmy przykład. Basia prowadzi warsztat „Chleb na zakwasie”. Przy stole ma miejsce dla 12 osób. W piątek wieczorem musi wiedzieć, dla ilu osób przygotować składniki.

1. **Formularz i przelew.** Podaj numer konta i termin wpłaty. Poproś, żeby w tytule przelewu każdy wpisał imię i nazwisko uczestnika. Przyda się, gdy za Olę zapłaci ktoś inny.
2. **Formularz z dodatkiem.** Jeśli masz już gotowe pytania, możesz dołożyć [Payable Forms](https://workspace.google.com/marketplace/app/payable_forms/353824655747) albo [Neartail](https://workspace.google.com/marketplace/app/neartail_payment_for_google_forms/1009337415848). Przed zakupem sprawdź, czy przyjmiesz złote i czy klient zapłaci BLIK-iem.
3. **Strona z płatnością.** W Sellfie Ola wybiera termin, odpowiada na pytanie i płaci. Basia widzi odpowiedź przy wpłacie.

## Ile to kosztuje przy 12 osobach?

Dwanaście wpłat po 120 zł daje 1440 zł. Liczymy jeden warsztat w miesiącu, bez VAT. Zakładamy darmowe przelewy, serwer za około 25 zł i standardowe karty z Unii. [Stripe](https://stripe.com/en-pl/pricing) pobiera 1,5% i 1 zł, czyli 2,80 zł od osoby. Stawki z 26.12.2026.

| Sposób | Opłaty | Zostaje | Kto sprawdza wpłaty |
| --- | --- | ---: | --- |
| Formularz i przelew | 0 zł | 1440 zł | Ty na wyciągu |
| Sellf | karty 33,60 zł i serwer ok. 25 zł | ok. 1381,40 zł | Sklep |

Najtańszy jest formularz z przelewem. Według [Jotform](https://www.jotform.com/google-forms/payable-forms-pricing/) Payable Forms przy wpłacie 30 USD kosztuje 0,49 USD od osoby. Do tego dolicz opłatę za kartę.

## Co z limitem miejsc?

Od stycznia 2026 możesz [zamknąć formularz po 12 odpowiedziach](https://workspaceupdates.googleblog.com/2026/01/forms-stop-collecting-responses.html). Jeśli zapłaciło dziesięć osób, formularz i tak się zamknie. Basia musi wtedy zapytać dwie osoby, czy przyjdą, zanim zaprosi kolejne.

W Sellfie miejsce czeka 30 minut na wpłatę. Jeśli klient nie zapłaci, serwer zwalnia rezerwację. Przy [sprzedaży miejsc na warsztaty](/blog/sprzedaz-miejsc-na-warsztaty/) włącz na serwerze cykliczne zwalnianie rezerwacji.

<figure><img src="/assets/blog/platnosc-w-formularzu-google/pl/session.webp" alt="Termin warsztatu Chleb na zakwasie z jednym wolnym miejscem" width="823" height="1063" loading="lazy" class="phone"></figure>

## Kiedy wystarczy sam formularz?

Gdy spotkanie jest darmowe, zbierasz opinie albo znasz wszystkich i przyjmujesz gotówkę na miejscu. Jeśli co miesiąc dzwonisz do kilku osób w sprawie przelewu, policz, ile czasu zajmują Ci te rozmowy. Porównaj to z [kosztem sklepu](/#pricing).

## Jak zebrać zapis i wpłatę na jednej stronie?

1. Dodaj produkt „Chleb na zakwasie”. Włącz **Tryb wydarzenia**. Dodaj termin z pulą 12 miejsc po 120 zł.
2. Otwórz **Dane w koszyku** i kliknij **Dodaj pole**. Wybierz **Tekst**. W polu **Etykieta** wpisz „Masz alergię pokarmową?”. Pytaj o to tylko wtedy, gdy potrzebujesz odpowiedzi do przygotowania zajęć, bo chodzi o zdrowie.
3. Zapisz produkt i wyślij Oli link do strony zakupu w Sellfie. Koszyk wklejony na inną stronę nie pokaże tego pytania.

<figure><img src="/assets/blog/platnosc-w-formularzu-google/pl/question.webp" alt="Pytanie o alergię pokarmową z odpowiedzią Oli" width="874" height="293" loading="lazy" class="phone"></figure>

Po wpłacie Oli następna osoba widzi **Brak wolnych miejsc**.

<figure><img src="/assets/blog/platnosc-w-formularzu-google/pl/full.webp" alt="Komunikat Brak wolnych miejsc przy terminie warsztatu" width="763" height="533" loading="lazy" class="phone"></figure>

W **Płatnościach** otwórz **Szczegóły** zamówienia. Odpowiedź znajdziesz w sekcji **Dane z koszyka**.

<figure><img src="/assets/blog/platnosc-w-formularzu-google/pl/order.webp" alt="Odpowiedź Oli w szczegółach zamówienia" width="826" height="163" loading="lazy" class="phone"></figure>

## Czy można zostawić formularz i dodać link do płatności?

Tak. Wklej link do strony zakupu w komunikacie po wysłaniu formularza. Zapis zostaje w arkuszu, a wpłata w sklepie. Poproś o ten sam adres e-mail w obu miejscach.

Jeśli firma kupuje cały stół, zobacz [zapis grupy](/blog/szkola-jezykowa-zapis-grupy/) i [przelew z fakturą](/blog/przelew-i-faktura-dla-firmy/). Gdy szukasz nowych uczestników, [porównaj sklep z Eventbrite](/blog/alternatywa-dla-eventbrite/).
