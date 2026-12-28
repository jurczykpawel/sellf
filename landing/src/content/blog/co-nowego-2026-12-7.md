---
title: "Co nowego w Sellfie 2026.12.7 dla Twojego sklepu"
keyword: "co nowego w Sellfie"
description: "Co nowego w Sellfie 2026.12.7: cena w walucie kupującego, zgoda na dostawę, promocja z limitem sztuk, sumy bez testów i bezpieczniejsze aktualizacje."
date: 2026-12-28
topic: products
cover:
  product: "Kurs akwareli"
  price: "22,99 €"
  button: "Zapłać"
  result: "Widzisz obie kwoty"
draft: true
---

Oto co nowego w Sellfie 2026.12.7: kupujący za granicą płacą w swojej walucie, możesz prosić o zgodę na natychmiastową dostawę, a pulpit pomija płatności testowe. Dzięki temu mniej tłumaczysz klientom i widzisz prawdziwą sprzedaż.

<figure class="film">
<player-stack src="/assets/blog/co-nowego-2026-12-7/film-pl.mp4" poster="/assets/blog/co-nowego-2026-12-7/film-pl.webp" title="Klientka płaci w euro, sklep widzi obie kwoty"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/co-nowego-2026-12-7/film-pl.webp" src="/assets/blog/co-nowego-2026-12-7/film-pl.mp4"></video></noscript>
<figcaption>Klientka zmienia walutę na euro, a w sklepie widać obie kwoty. Dane i kurs są przykładowe.</figcaption>
</figure>

## Co nowego w Sellfie zyska właściciel sklepu?

Sześć zmian, każda na jednej sytuacji. Pełna lista jest w [notatkach wydania na GitHubie](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.7).

### Cena w walucie kupującego

Klientka z Niemiec otwiera kurs, który kosztuje 99,99 zł. Wybiera euro i przy przykładowym kursie z marżą widzi 22,99 €. Tyle samo płaci.

**Ty** nie robisz osobnego produktu w euro, a w zamówieniu widzisz obie kwoty. **Klientka** wie, ile zapłaci, zanim wyjmie kartę. Włączasz to w **Ustawienia → Płatności → Sprzedaż za granicę**. Dotyczy zakupów jednorazowych; subskrypcje zostają w walucie produktu. Skąd bierze się kurs i jak ustawić stałą cenę w euro, pokazuje [sprzedaż w kilku walutach](/blog/sprzedaz-w-kilku-walutach/).

<figure><img src="/assets/blog/co-nowego-2026-12-7/pl/cena-w-euro.webp" alt="Strona kursu na telefonie z ceną 22,99 € po wyborze euro" width="1056" height="1500" loading="lazy" class="phone"></figure>

<figure><img src="/assets/blog/co-nowego-2026-12-7/pl/obie-kwoty.webp" alt="Sekcja Przeliczenie w szczegółach zamówienia z walutą zapłaty, kursem i marżą" width="1056" height="900" loading="lazy" class="phone"></figure>

### Możesz oddać sprzedaż Stripe

Sprzedajesz kurs do wielu krajów i nie chcesz liczyć podatku w każdym z nich. W trybie Managed Payments sprzedawcą jest Stripe pod marką Link: on wystawia dokument i rozlicza podatek w obsługiwanych krajach. Kosztuje to 3,5% od kwoty, obok opłaty za kartę.

**Ty** dalej dostarczasz materiały. **Klient** dostaje dokument od Link i dostęp od Twojego sklepu. Działa dla produktów cyfrowych, a kupujący płaci kartą. Szczegóły są w [opisie trybu płatności](https://docs.sellf.app/pl/payment-mode/). Jak różnią się sprzedawca i pośrednik, pokazuje wpis [Stripe czy Paddle](/blog/stripe-czy-paddle/).

### Zgoda na natychmiastową dostawę

Klient kupuje plik i od razu go pobiera. Możesz wymagać przy zakupie zaznaczenia zgody na natychmiastową dostawę, z Twoją treścią po polsku i po angielsku.

**Ty** masz w zamówieniu to, co klient zaakceptował. **Klient** dostaje potwierdzenie mailem. Treść uzgodnij z prawnikiem.

### Ostatnia sztuka w promocji

Ola i Kuba otworzyli kasę na tę samą ostatnią sztukę w promocji. Kuba kupił pierwszy. Gdy Ola klika **Zapłać**, płatność się zatrzymuje i widzi nową kwotę.

**Ty** nie tłumaczysz później, skąd inna cena na wyciągu. **Klientka** sama decyduje, czy płaci.

### Pulpit bez płatności testowych

Przed otwarciem sklepu robisz próbne zakupy kartą testową. Teraz przychód, wykresy i cele liczą tylko prawdziwą sprzedaż.

**Ty** widzisz, ile naprawdę zarabiasz. Żeby zobaczyć też testy, otwórz **⋯** obok filtra produktu i wybierz **Uwzględnij płatności testowe**. Dla klienta nic się nie zmienia.

### Aktualizacja z zabezpieczeniem

Klikasz aktualizację, a nowa wersja nie chce wystartować. Aktualizator z panelu najpierw próbuje ją uruchomić na próbę i przy kłopocie wraca do poprzedniej. Przed zmianą bazy zapisuje jej kopię na Twoim serwerze.

**Ty** mniej ryzykujesz przy każdej nowej wersji. **Klienci** rzadziej trafiają na niedziałający sklep.

## Co zyskuje klient?

- Widzi cenę w swojej walucie i płaci tyle, ile widzi.
- Przy promocji z limitem sztuk widzi nową cenę, zanim zapłaci.
- Dostaje mailem potwierdzenie zgody, którą zaznaczył.
- Na nowe prośby o zwrot czyta Twoją odpowiedź w **Moje zakupy**.

## Co się zmienia w codziennej pracy?

Nowe funkcje, sprzedaż za granicę i Managed Payments, są na start wyłączone. Włączasz je, kiedy chcesz.

Sumy na pulpicie mogą spaść, jeśli w sklepie były płatności testowe. To nie znaczy, że ubyło Ci sprzedaży.

Odpowiedź na nową prośbę o zwrot widzi też kupujący. Pisz ją tak, jakbyś pisał do niego.

## Jak zaktualizować?

1. Zaktualizuj sklep według [instrukcji aktualizacji](https://docs.sellf.app/pl/ui-upgrades/). Kopia bazy zawiera dane klientów, więc ogranicz dostęp do serwera.
2. W Supabase wgraj nowe szablony e-maili, żeby logotyp i potwierdzenie zgody były w mailach. Pokazuje to [konfiguracja e-maili](https://docs.sellf.app/pl/email-setup/).
3. W **Ustawienia → Płatności** włącz to, z czego chcesz korzystać.

Ile kosztuje Sellf i co ma w środku, zobaczysz w [funkcjach Sellfa](/#features).
