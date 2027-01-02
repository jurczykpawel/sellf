---
title: "Nowości w Sellfie 2026.12.6 dla Twojego sklepu"
keyword: "nowości w Sellfie 2026.12.6"
description: "Nowości w Sellfie 2026.12.6: sztuka w promocji czeka na płacącego klienta, dostęp idzie za pieniędzmi, a Ty ustawiasz dni po nieudanej płatności."
date: 2026-12-29
topic: news
draft: true
cover:
  product: "Wzornik haftu"
  price: "79 zł"
  button: "Zapłać"
  result: "Sztuka czeka"
---

Nowości w Sellfie 2026.12.6 z 26 grudnia 2026: ostatnia sztuka w promocji czeka na klienta, który właśnie płaci, a dostęp idzie za pieniędzmi. Te zmiany ma też każdy nowszy Sellf, więc aktualizuj od razu do [najnowszej wersji](/blog/co-nowego-2026-12-7/).

<figure class="film">
<player-stack src="/assets/blog/co-nowego-2026-12-6/film-pl.mp4" poster="/assets/blog/co-nowego-2026-12-6/film-pl.webp" title="Ostatnia sztuka w promocji czeka na płacącą klientkę"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/co-nowego-2026-12-6/film-pl.webp" src="/assets/blog/co-nowego-2026-12-6/film-pl.mp4"></video></noscript>
<figcaption>Zosia potwierdza płatność w banku, a w tym czasie Marek widzi już zwykłą cenę. Dane są przykładowe, płatność w trybie testowym Stripe.</figcaption>
</figure>

## Jakie są nowości w Sellfie 2026.12.6 i co z tego masz?

Sześć zmian, każda na jednej sytuacji. Pełna lista jest w [notatkach wydania na GitHubie](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.6).

### Ostatnia sztuka czeka na płacącego

Kasia sprzedaje wzornik haftu w promocji z limitem sztuk. Zosia klika **Zapłać** przy ostatniej i potwierdza płatność w banku. Marek otwiera w tym czasie kasę i widzi zwykłą cenę.

**Ty** nie sprzedajesz więcej tanich sztuk, niż planujesz. **Klientka** nie traci swojej ceny w trakcie płacenia. Tak samo działa kod rabatowy z limitem użyć, a sztuka czeka najdłużej godzinę. Jak ustawić taki limit, pokazuje [promocja dla pierwszych 50 osób](/blog/pierwsze-50-sztuk-taniej/).

<figure><img src="/assets/blog/co-nowego-2026-12-6/pl/zosia-bank.webp" alt="Kasa z ceną promocyjną i okno potwierdzenia płatności w banku" width="1056" height="2366" loading="lazy" class="phone"></figure>

Marek otwiera kasę chwilę później i widzi zwykłą cenę.

<figure><img src="/assets/blog/co-nowego-2026-12-6/pl/marek-cena.webp" alt="Kasa Marka z komunikatem o wyczerpanych sztukach i zwykłą ceną" width="943" height="943" loading="lazy" class="phone"></figure>

### Ty decydujesz o dniach po nieudanym odnowieniu

Magdzie z klubu robótek nie przeszła karta. W produkcie z abonamentem ustawiasz **Dostęp po nieudanej płatności (dni)**, od 0 do 90, na start 14.

**Ty** wiesz, jak długo czekasz na pieniądze. **Klientka** ma czas na nową kartę i dalej ogląda materiały. Abonament krok po kroku opisuje [sprzedaż subskrypcji](/blog/sprzedaz-abonamentu/).

### Zwrot zabiera tylko to, za co oddajesz pieniądze

Klientka kupiła dostęp na 30 dni i przed końcem dokupiła kolejne 30. Oddajesz pieniądze za drugi zakup, a dostęp z pierwszego zostaje. Pełny zwrot za abonament kończy za to cały abonament.

**Ty** nie liczysz terminów w głowie. **Klientka** ma dokładnie to, za co zapłaciła. Przelew też trzyma się tej zasady: dostęp przychodzi po zaksięgowaniu wpłaty. Zobacz [przyjmowanie zwrotów](/blog/przyjmowanie-zwrotow/) i [spór z bankiem a dostęp](/blog/spor-z-bankiem-a-dostep/).

### Odbierasz dostęp i zatrzymujesz opłaty

Usuwasz kogoś z klubu. Przy aktywnym abonamencie wybierasz **Zakończ opłaty i odbierz dostęp**.

**Ty** nie szukasz tej subskrypcji osobno w Stripe. **Klient** nie płaci dalej za coś, do czego nie ma już dostępu. Ta opcja kończy opłaty od razu i nie robi zwrotu.

### Dane z zamówienia potwierdza kupujący

Ktoś kupuje bez konta i wpisuje adres e-mail, nazwę firmy i NIP. Przy pierwszym logowaniu widzi te dane i wybiera **Potwierdzam dane** albo **To nie moje dane**.

**Ty** masz w profilu dane sprawdzone przez właściciela adresu. **Klient** nie zobaczy w kasie cudzych danych. Więcej o [zakupie bez zakładania konta](/blog/zakup-bez-zakladania-konta/).

### Nowe licencje po wymianie klucza

Sprzedajesz aplikację z licencją i podejrzewasz, że klucz do podpisywania wyciekł. Wymieniasz go, unieważniasz stary i zostawiasz zaznaczone **Wyślij kupującym nowe licencje**.

**Ty** nie wysyłasz setek maili ręcznie. **Klient** dostaje nową licencję na swoim koncie, a przy włączonych mailach także pocztą. Zacznij od [sprzedaży licencji do aplikacji](/blog/sprzedaz-licencji-do-aplikacji/).

## Co się zmienia w codziennej pracy?

Dostęp po przelewie przychodzi po zaksięgowaniu wpłaty, także w sklepie, który działał wcześniej. Jeśli chcesz dawać go od razu, włącz **Przyznaj dostęp przy złożeniu zamówienia**.

Abonamenty z zaległością mają domyślnie 14 dni dostępu, także w produktach, które już masz. Dane klientów są w tym wydaniu lepiej chronione.

## Jak zaktualizować?

1. Zaktualizuj sklep do najnowszej wersji według [instrukcji aktualizacji](https://docs.sellf.app/pl/ui-upgrades/).
2. Przejdź [listę ustawień po aktualizacji](https://github.com/jurczykpawel/sellf/releases/tag/v2026.12.6), między innymi szablony e-maili w Supabase.

Co Sellf potrafi, zobaczysz w [funkcjach Sellfa](/#features).
