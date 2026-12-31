---
title: "Formularz zapisu w odtwarzaczu wideo na stronie"
keyword: "formularz zapisu w odtwarzaczu wideo"
description: "Formularz zapisu w odtwarzaczu wideo: widz zostawia e-mail w trakcie filmu, a materiał dostaje po kliknięciu w link z maila. Zobacz, jak to ustawić."
date: 2026-12-30
topic: integrations
draft: true
cover:
  product: "Lista farb i pędzli"
  price: "0 zł"
  field: "twoj@email.com"
  button: "Wyślij link"
  result: "Zapis prosto z filmu"
---

Formularz zapisu w odtwarzaczu wideo pokazujesz na swojej stronie w PlayerStacku, naszym darmowym odtwarzaczu, i łączysz z darmowym produktem w Sellfie. Widz wpisuje e-mail w okienku filmu, klika link w mailu i dopiero wtedy dostaje materiał.

<figure class="film">
<player-stack src="/assets/blog/lead-magnet-z-filmem/film-pl.mp4" poster="/assets/blog/lead-magnet-z-filmem/film-pl.webp" title="Zapis w trakcie filmu"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/lead-magnet-z-filmem/film-pl.webp" src="/assets/blog/lead-magnet-z-filmem/film-pl.mp4"></video></noscript>
<figcaption>Lekcja pokazowa, zapis i mail z linkiem, na wymyślonych danych.</figcaption>
</figure>

## Jak zbierać zapisy w trakcie filmu na własnej stronie?

Przykład: Hania uczy akwareli i ma na stronie lekcję pokazową. W połowie lekcji film staje, a w odtwarzaczu pojawia się pole na e-mail. Iga wpisuje adres, czyta „Sprawdź pocztę” i film leci dalej.

<figure><img src="/assets/blog/lead-magnet-z-filmem/pl/formularz.webp" alt="Formularz zapisu w odtwarzaczu na stronie z lekcją akwareli" width="1037" height="974" loading="lazy" class="phone"></figure>

Iga klika link w mailu, potem **Zaloguj się**, i dostaje listę farb i pędzli. Zapis jest potwierdzony dopiero po kliknięciu linku, więc wpisanie cudzego adresu nic nie daje. Niepotwierdzone zgłoszenie wygasa po dobie.

<figure><img src="/assets/blog/lead-magnet-z-filmem/pl/lista.webp" alt="Lista farb i pędzli otwarta po kliknięciu linku z maila" width="1056" height="785" loading="lazy" class="phone"></figure>

Hania widzi ją potem w **Użytkownicy**, gdzie **Zarządzaj dostępem** pokazuje, co dostała.

<figure><img src="/assets/blog/lead-magnet-z-filmem/pl/panel.webp" alt="Dostęp nowej osoby do listy farb w panelu sklepu" width="979" height="1061" loading="lazy" class="phone"></figure>

## Jak ustawić formularz zapisu w odtwarzaczu wideo?

1. Dodaj produkt ze scenariuszem **Darmowy materiał** i włóż do niego swoją listę.
2. W sekcji **Sprzedaż i rozliczenia** włącz **Pozwól osadzić koszyk tego produktu na cudzej stronie**.
3. W sekcji **Dane w koszyku** znajdziesz **Formularz zgłoszeń PlayerStack**. Wpisz **Treść zgody (polski)** i **Wersja zgody**. Gdy zmieniasz treść, zmień też wersję.

   <figure><img src="/assets/blog/lead-magnet-z-filmem/pl/ustawienia.webp" alt="Formularz zgłoszeń PlayerStack z treścią i wersją zgody" width="934" height="698" loading="lazy" class="phone"></figure>

4. Dopisz adres swojej strony do dozwolonych adresów sklepu i poproś osobę od strony o wklejenie odtwarzacza. Szczegóły ma [instrukcja formularzy PlayerStack](https://docs.sellf.app/pl/playerstack-leads/).

Zgoda na newsletter jest domyślnie niezaznaczona i opcjonalna, więc materiał dostaje także ktoś, kto jej nie zaznaczy. Ustawienie **Zapis na listę wymagany** to zmienia, ale jak pisze panel, może to wpływać na dobrowolność zgody, więc decyzja należy do Ciebie i warto ją skonsultować z prawnikiem.

Sam Sellf nie wysyła newslettera. Do Twojego programu do maili osoba trafia przez webhook `lead.captured`, czyli automatyczne powiadomienie, które wymaga darmowej rejestracji sklepu. Dodawaj tylko osoby, które zaznaczyły zgodę. Jak to połączyć, pokazuje wpis [klient na liście mailingowej po zakupie](/blog/po-zakupie-klient-na-liscie-mailowej/).

## Kiedy pokazać formularz?

| Kiedy | Co zyskujesz | Co ryzykujesz |
|---|---|---|
| Przed filmem | Każdy widz zobaczy pole na e-mail | Część osób wyjdzie, zanim cokolwiek zobaczy |
| W trakcie | Widz już wie, czy lekcja mu się podoba | Bez adresu nie obejrzy reszty |
| Po filmie | Prosisz osoby, które obejrzały całość, i można pominąć | Kto wyjdzie wcześniej, formularza nie zobaczy |

Domyślnie formularz pojawia się po filmie. Inny moment ustawia osoba od strony w kodzie odtwarzacza.

## Co sprawdzić przed publikacją?

Zanim roześlesz link do lekcji, przejdź całą drogę na własnym adresie. Obejrzyj film do momentu, w którym pojawia się formularz, wpisz e-mail i otwórz wiadomość ze sklepu. Sprawdź, czy link prowadzi do właściwego materiału i czy zgoda brzmi tak, jak chcesz. Zajrzyj też do spamu, bo tam czasem lądują pierwsze wiadomości z nowego sklepu.

Przygotuj też sam film. Formularz przyjmuje zgłoszenia tylko z filmu pod adresem zaczynającym się od `https`, więc plik z dysku nie wystarczy. [PlayerStack jest darmowy i ma otwarty kod](https://github.com/jurczykpawel/playerstack). Warto też wybrać materiał, który pasuje do lekcji: lista farb po lekcji akwareli ma dla widza sens od razu, a ogólny poradnik mniej.

Potrzebujesz zapisu bez filmu? Zobacz [formularz na własnej stronie](/blog/formularz-zapisu-na-wlasnej-stronie/). Chcesz rozdać darmowy rozdział przed sprzedażą? Pomoże [mail przed premierą](/blog/maile-przed-premiera/). A [co jest w Sellfie za darmo](/#feature-leads), sprawdzisz na stronie.
