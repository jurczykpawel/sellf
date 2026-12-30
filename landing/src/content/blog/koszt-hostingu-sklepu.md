---
title: "Ile kosztuje hosting sklepu: 0 zł czy serwer?"
keyword: "ile kosztuje hosting sklepu"
description: "Ile kosztuje hosting sklepu w Sellfie: próba za 0 zł, mały serwer za ok. 31 zł z domeną i kiedy dopłacić do bazy. Ceny z 30.12.2026 i przykład Niny."
date: 2026-12-30
topic: payments
draft: true
cover:
  product: "E-book za 59 zł"
  price: "31 zł/mies."
  button: "Policz"
  result: "Jedna sprzedaż"
---

Ile kosztuje hosting sklepu w Sellfie? Próbujesz za 0 zł, a gdy sklep bierze pieniądze, licz ok. 31 zł miesięcznie za mały serwer i domenę. Rachunek rośnie, gdy płacisz za bazę albo za Vercela.

<figure class="film">
<player-stack src="/assets/blog/koszt-hostingu-sklepu/film-pl.mp4" poster="/assets/blog/koszt-hostingu-sklepu/film-pl.webp" title="Pierwsza sprzedaż w sklepie Niny"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/koszt-hostingu-sklepu/film-pl.webp" src="/assets/blog/koszt-hostingu-sklepu/film-pl.mp4"></video></noscript>
<figcaption>Ewa kupuje pierwszy e-book Niny, a Nina widzi przychód na pulpicie. Dane są przykładowe, płatność w trybie testowym Stripe.</figcaption>
</figure>

## Ile kosztuje hosting sklepu w miesiącu?

Program Sellf jest darmowy. Płacisz za trzy rzeczy: miejsce, w którym działa, bazę z zamówieniami i domenę, czyli adres sklepu.

Przykład. Nina szykuje pierwszy e-book za 59 zł i chce znać stały rachunek, zanim cokolwiek postawi. Ceny sprawdzone 30.12.2026, dolary po 4,1538 zł ([kurs NBP](https://api.nbp.pl/api/exchangerates/rates/a/usd/) z 29.12.2026):

| Sposób | Miesięcznie | Dla kogo |
|---|---|---|
| Darmowy Vercel i darmowa baza | 0 zł | próba z testowymi płatnościami |
| Mały serwer, darmowa baza, domena | ok. 31 zł | pierwszy sklep, który sprzedaje |
| Płatny Vercel, darmowa baza, domena | ok. 89 zł | bez obsługi serwera |
| Mały serwer, płatna baza, domena | ok. 135 zł | więcej miejsca i codzienne kopie |
| Płatny Vercel, płatna baza, domena | ok. 193 zł | bez serwera i z większą bazą |

Skąd te kwoty:

- **Mały serwer** z 1 GB pamięci: [6 $ w DigitalOcean](https://www.digitalocean.com/pricing/droplets), czyli 24,92 zł. Taniej jest na [mikr.us](https://mikr.us/): 75 zł rocznie za 1 GB, ok. 6 zł miesięcznie.
- **Domena .pl** po pierwszym roku: 58,99 zł netto rocznie [w OVH](https://www.ovhcloud.com/pl/domains/tld/pl/), z VAT ok. 6 zł miesięcznie.
- **Vercel Pro**: [20 $](https://vercel.com/docs/plans/pro-plan), czyli ok. 83 zł.
- **Płatna baza**: [od 25 $](https://supabase.com/pricing), czyli ok. 104 zł.

Ceny w dolarach są bez podatków, które dostawca może doliczyć. Opłata Stripe zależy od sprzedaży, więc nie jest kosztem utrzymania.

## Dlaczego nie 0 zł na zawsze?

Darmowy plan Vercela jest tylko do [użytku osobistego lub niekomercyjnego](https://vercel.com/legal/terms). Sklep, który przyjmuje pieniądze, liczymy jako komercyjny, więc 0 zł to koszt próby.

Darmowa baza Supabase ma [500 MB, 1 GB na pliki i 2 aktywne projekty](https://supabase.com/pricing), a po tygodniu bez ruchu jest wstrzymywana. Duże pliki i filmy możesz trzymać poza nią, co opisują [bezpieczne pliki do pobrania](/blog/bezpieczne-pliki-do-pobrania/).

## Kiedy dopłacić do bazy?

Gdy kończy się miejsce albo potrzebujesz codziennej kopii u dostawcy. Na własnym serwerze aktualizacja z panelu przed zmianami próbuje zapisać tam kopię bazy, ale nie robi tego codziennie. Szczegóły są w [opisie aktualizacji](https://docs.sellf.app/pl/ui-upgrades/).

## Ile sztuk pokrywa rachunek?

Opłata Stripe za standardową kartę z Europejskiego Obszaru Gospodarczego to [1,5% i 1 zł](https://stripe.com/en-pl/pricing). Od e-booka za 59 zł to 1,89 zł, więc zostaje 57,11 zł, bez liczenia podatków. Przy rachunku 31 zł wystarczy jedna sprzedaż w miesiącu, przy 135 zł potrzebne są trzy, a przy 193 zł cztery.

Tak wygląda strona e-booka, z której przychodzi ta sprzedaż.

<figure><img src="/assets/blog/koszt-hostingu-sklepu/pl/krok-1-produkt.webp" alt="Strona e-booka Niny z ceną 59 zł i polem na e-mail" width="1056" height="1342" loading="lazy" class="phone"></figure>

Po zakupie na pulpicie widać pierwszy przychód.

<figure><img src="/assets/blog/koszt-hostingu-sklepu/pl/krok-2-pulpit.webp" alt="Pierwszy przychód na pulpicie Sellfa" width="898" height="506" loading="lazy" class="phone"></figure>

## Kiedy własny sklep się nie opłaca?

Poniżej kilku sztuk miesięcznie taniej wychodzi konto bez abonamentu. Liczby są w [koszcie sprzedaży produktów cyfrowych](/blog/ile-kosztuje-sprzedaz-produktow-cyfrowych/). Policz też swój czas: instalacja i aktualizacje to praca. Ile zostaje z jednej sprzedaży, pokazuje [kurs za 299 zł po podatkach](/blog/ile-zostaje-z-kursu-za-299-zl/). Zobacz, [co Sellf daje za darmo i w Pro](/#pricing).
