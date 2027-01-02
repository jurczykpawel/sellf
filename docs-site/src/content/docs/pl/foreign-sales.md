---
title: "Sprzedaż za granicę"
description: "Kupujący za granicą widzą ceny i płacą w swojej walucie: włączenie, marża, końcówki cen i to, co zostaje w walucie produktu."
---

Produkt ma jedną cenę w jednej walucie. Po włączeniu sprzedaży za granicę Sellf przelicza tę cenę dla kupującego i otwiera płatność w jego walucie. Cena na stronie, na przycisku **Zapłać** i w obciążeniu karty to ta sama liczba.

## Włączenie

Otwórz **Ustawienia → Płatności → Sprzedaż za granicę**, wybierz **Nasze przeliczanie** i zaznacz waluty, które przyjmujesz. Nowy sklep ma ustawienie **Wyłączona**: wszyscy płacą w walucie produktu.

| Ustawienie | Co robi |
|---|---|
| **Marża doliczana do kursu (%)** | Od 0 do 10%, doliczana do kursu rynkowego. Domyślne 2% ma pokryć opłatę, którą Stripe zwykle pobiera za przewalutowanie. |
| **Zachowaj końcówki cen** | Ceny z końcówką ,99 i pełne kwoty zaokrąglamy w górę do takiej samej końcówki. Jeśli wzrost przekroczy 5%, podajemy dokładną cenę. |
| **Waluty dla kupujących** | Waluty, które kupujący może wybrać. Waluty bez kursu z ostatnich 144 godzin nie proponujemy. |

Przykład przy kursie 1 zł = 0,2298 € razem z marżą: 99,99 zł to 22,99 €, cena regularna 119,99 zł to 27,99 €, a dodatek za 30 zł to 7,00 €. Kupon 10% liczymy od 29,99 €, więc kupujący płaci 26,99 €.

## Co widzi kupujący

- Kraj odczytujemy z nagłówka `cf-ipcountry` (Cloudflare) albo `x-vercel-ip-country` (Vercel) i na tej podstawie wybieramy walutę. Strona wyjaśnia, dlaczego pokazuje euro i jak to zmienić. Bez tych nagłówków pokazuje walutę produktu, a kupujący nadal może wybrać inną.
- Lista **Waluta** przy cenie zawiera walutę produktu i wszystkie włączone waluty. Po zmianie zostają e-mail, dodatki, kupon i pola formularza. Własną kwotę kupujący wpisuje od nowa.
- Przy Stripe Tax i cenie bez podatku zdanie pod zamówieniem mówi, że Stripe doliczy podatek do pokazanej kwoty.
- Kliknięty wybór pamięta ciasteczko `sellf_currency` przez 180 dni. Zobacz [zgody na ciasteczka](/pl/cookie-consent/#ciasteczko-z-wyborem-waluty).
- Kurs ustalamy przy otwarciu zamówienia. Późniejsza zmiana kursu, marży albo końcówek nie zmienia tego zamówienia.
- Gdy waluta przestaje być dostępna, nowe zamówienie wraca do waluty produktu: strona mówi o tym i czeka na ponowne kliknięcie **Zapłać**. Zamówienie już otwarte można nadal opłacić w wybranej walucie po ustalonym kursie. Gdy kursy nie nadejdą w 4 sekundy, strona sprzedaje w walucie produktu.

## Co zostaje w walucie produktu

- Wydarzenia, subskrypcje, produkty darmowe i produkty sprzedawane przez [Managed Payments](/pl/payment-mode/) (tam walutą kupującego zajmuje się Stripe).
- Płatne [przedłużenia dostępu](/pl/access-renewal/).
- Przelew tradycyjny. Kupujący, który widzi euro, dostaje link powrotu do waluty produktu.
- Ceny na stronie głównej sklepu, w katalogu i na stronach wariantów (`/v/…`).
- [Checkout osadzony](/pl/custom-checkout/) na Twojej stronie.

## Kupony i własna kwota

Kupon procentowy działa na przeliczonych cenach. Za darmo daje zamówienie tylko kupon 100%; niższy zawsze zostawia kwotę do zapłaty, co najmniej najmniejszą, jaką przyjmuje Stripe. Kupon kwotowy przeliczamy dokładnie, bez zaokrąglania do końcówki. Jeśli pokrywa całą cenę w walucie produktu, pokrywa ją też w walucie kupującego. Najniższą własną kwotę przeliczamy i zaokrąglamy w górę do najmniejszej jednostki.

Cena bardzo taniego produktu może w innej walucie spaść poniżej najmniejszej kwoty, którą przyjmuje Stripe. Kupujący płaci wtedy w walucie produktu.

## Po zapłacie

- **Wartość w walucie produktu.** Zamówienie przechowuje kwotę zapłaconą przez kupującego i jej wartość w walucie produktu: zapłaconą kwotę podzieloną przez kurs ustalony dla zamówienia. 22,99 € przy kursie 0,2298162 to 100,04 zł. Podatek, który Stripe Tax dolicza do ceny netto, wchodzi w zapłaconą kwotę, więc także w wartość.
- **Szczegóły zamówienia.** Panel pokazuje obie kwoty (22,99 € · 100,04 zł), zastosowany kurs, kurs rynkowy z marżą, źródło i datę kursu. Zwrot wpisujesz w walucie zapłaty, a widzisz w obu. Zwroty częściowe sumują się do pełnej wartości.
- **Statystyki przychodów** liczą przeliczone zamówienie w walucie produktu po kursie zamówienia, więc późniejsza zmiana kursów nie zmienia dawnej sprzedaży.
- **Faktura** jest wystawiana w walucie zapłaty. Fakturownia przelicza też VAT na złote po kursie NBP, z domyślną datą kursu; zapytaj księgową, czy ta data pasuje do Twojego przypadku. Program, który nie umie przeliczyć, pokazuje przy zamówieniu powód i niczego nie wystawia.
- **Integracje** dostają te wartości w [webhookach](/pl/webhooks/#pola-przeliczenia-waluty) i w [API](/pl/api/).

## Pomiar sprzedaży

Zdarzenia strony (`view_item`, `begin_checkout`, `purchase`) mają walutę, którą widział kupujący. Dla zamówienia opłaconego w przeliczonej walucie `purchase` podaje kwotę i walutę zamówienia.
