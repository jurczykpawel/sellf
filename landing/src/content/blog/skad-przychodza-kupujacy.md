---
title: "Linki UTM: która kampania naprawdę sprzedaje?"
keyword: "linki UTM"
description: "Linki UTM w sklepie: dwa gotowe linki na Instagram i do newslettera, a potem raport, który pokazuje, ile zamówień i pieniędzy przyniósł każdy."
date: 2026-12-25
topic: integrations
cover:
  product: "Planer do druku"
  price: "49 zł"
  button: "Kupuję"
  result: "Skąd ten klient?"
draft: true
---

Linki UTM to adresy z krótkim dopiskiem na końcu, który mówi, skąd ktoś przyszedł. Daj osobny link do każdego miejsca, a Sellf zapisze dopisek przy zamówieniu. W raporcie **Źródła sprzedaży** zobaczysz, ile zamówień i pieniędzy przyniósł każdy.

<figure class="film">
<player-stack src="/assets/blog/skad-przychodza-kupujacy/film-pl.mp4" poster="/assets/blog/skad-przychodza-kupujacy/film-pl.webp" title="Skąd przychodzą kupujący w Sellfie"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/skad-przychodza-kupujacy/film-pl.webp" src="/assets/blog/skad-przychodza-kupujacy/film-pl.mp4"></video></noscript>
<figcaption>Zakup z linku z Instagrama, potem raport i szczegóły zamówienia, na wymyślonych danych.</figcaption>
</figure>

## Jak sprawdzić linkami UTM, skąd przychodzą kupujący?

Lena sprzedaje planer za 49 zł. Jeden link wrzuca na Instagram, drugi wkleja do newslettera. Oba prowadzą prosto na stronę produktu:

```
https://twojsklep.pl/pl/p/planer?utm_source=instagram&utm_medium=social&utm_campaign=premiera
https://twojsklep.pl/pl/p/planer?utm_source=newsletter&utm_medium=email&utm_campaign=premiera
```

- **utm_source** mówi, skąd jest link, na przykład instagram.
- **utm_medium** mówi, jaki to rodzaj miejsca, na przykład social.
- **utm_campaign** to nazwa Twojej akcji, na przykład premiera.

Te dopiski są te same, których [używa Google](https://support.google.com/analytics/answer/10917952). Skopiuj link, podmień adres sklepu i produktu, a resztę dopisz według tabeli. Nazwy wpisuj małymi literami, wtedy łatwiej je powtórzyć:

| Gdzie wrzucasz link | utm_medium |
|---|---|
| Instagram i Facebook bez reklamy | social |
| Reklama na Instagramie i Facebooku | paid_social |
| Newsletter | email |
| Reklama w Google | cpc |

## Gdzie widać wynik

W panelu otwórz **Sprzedaż i raporty**, potem **Źródła sprzedaży**. Raport pokazuje ostatnie 30 dni, a w wierszu masz między innymi kolumny **Źródło**, **Kampania**, **Zamówienia** i **Przychód netto**. Kolumna **Kanał** ma angielskie nazwy, na przykład organic_social. Do decyzji wystarczą Źródło i Kampania.

Na górze raportu ustawisz daty w polach **Od** i **Do** i klikniesz **Pokaż**. Pole **Przypisanie** ma domyślnie **Ostatni kontakt**, czyli liczy się ostatni link, z którego klient przyszedł przed zakupem. Przed publikacją otwórz każdy link raz samemu: ma pokazać od razu stronę tego produktu. Potem użyj dokładnie tego skopiowanego adresu w poście i w mailu.

<figure><img src="/assets/blog/skad-przychodza-kupujacy/pl/krok-1-zrodla.webp" alt="Raport Źródła sprzedaży z wierszami z newslettera i z Instagrama" width="917" height="922" loading="lazy" class="phone"></figure>

Jedno zamówienie sprawdzisz w **Płatnościach**. Kliknij **Szczegóły** i znajdź pole **Skąd przyszedł kupujący**.

<figure><img src="/assets/blog/skad-przychodza-kupujacy/pl/krok-2-skad.webp" alt="Pole Skąd przyszedł kupujący ze źródłem instagram i kampanią premiera" width="898" height="1464" loading="lazy" class="phone"></figure>

## Przykład decyzji

To przykład na wymyślonych liczbach. Po tygodniu Lena widzi:

| Źródło | Zamówienia | Przychód netto |
|---|---|---|
| instagram | 12 | 588 zł |
| newsletter | 30 | 1470 zł |

Newsletter przyniósł dwa i pół raza więcej zamówień, więc następny tydzień idzie w newsletter. Jeśli Instagramowi poświęciła dużo więcej czasu, ten wynik tym bardziej przemawia za mailem.

## O czym pamiętać

- **Dopisuj zawsze.** Link bez dopisku otwarty w aplikacji często wpada do wejść bezpośrednich.
- **Pisz nazwy tak samo.** „premiera” i „Premiera” to dwa osobne wiersze.
- **Linkuj prosto do produktu.** Pierwszą wizytę Sellf pamięta tylko u osób, które zgodziły się na ciasteczka. U pozostałych zapisuje źródło z linku, którym weszły do zakupu.
- **Stare zamówienia zostają** z tym, co zapisano przy zakupie.
- **Netto** znaczy tu po odjęciu zwrotów. Podatku i opłat Stripe raport nie odejmuje.
- **Partner z kodem** ma w raporcie osobną kolumnę **Partner**. Zobacz [program partnerski](/blog/program-partnerski/).

Dopisek łączy się też z promocją: [kod rabatowy na premierę](/blog/kody-rabatowe-na-premiere/) wyślesz jednym linkiem, a [po zakupie klient trafi na Twoją listę mailową](/blog/po-zakupie-klient-na-liscie-mailowej/). Wszystkie szczegóły są w [dokumentacji źródeł zakupów](https://docs.sellf.app/pl/purchase-attribution/), a zakres wersji w [cenniku Sellfa](/#pricing).
