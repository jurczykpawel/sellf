---
title: Podatki
description: Stałe stawki, Stripe Tax i sprzedaż B2B za granicę.
---

Dla produktów w trybie Managed Payments podatek od sprzedaży rozlicza Stripe w krajach objętych usługą. Zobacz [Tryb płatności](/pl/payment-mode/).

## Sprzedaż B2B za granicę

Sellf zapisuje kraj i NIP / numer VAT nabywcy w zamówieniu. Inny odbiorca nie
wyznacza podatku. Dane są dostępne w panelu płatności i webhookach zakupu.
Reguła zależy od kraju z adresu firmy: Polska wymaga poprawnego NIP (suma kontrolna);
pozostałe kraje UE wymagają numeru VAT w formacie danego kraju (prefiks kraju dodamy,
jeśli kupujący go pominie; Grecja: EL); poza UE przyjmujemy dowolny identyfikator bez
sprawdzania formatu (opcjonalny, do 40 znaków, bez `<` i `>`). Zamówienie, faktura,
`purchase.completed` (`invoice.taxIdType`, `invoice.taxIdCountry`) i API płatności
dostają typ (`pl_nip`, `eu_vat`, `other`) i kraj. Pobieranie danych z GUS tylko dla Polski.

**Opcjonalne sprawdzenie w VIES.** Ustaw `SELLF_VIES_CHECK_ENABLED=true`, a Sellf przy
składaniu zamówienia zapyta unijny VIES o numer VAT UE. Nigdy nie blokuje zamówienia:
po 3 sekundach albo przy awarii wynik to `unavailable`. Wynik trafia do `order_details`
jako `tax_id_vies` (`valid`, `invalid`, `unavailable`) przy nabywcy.

Przy stałych stawkach wynik zapisuje się przy jednorazowych zakupach produktów
z profilem kasy (płatność kartą i przelew). Kasa produktu bez profilu nie pyta VIES
i nie zapisuje `tax_id_vies`. Numer wpisany w polu numeru podatkowego rysowanym
przez Stripe (osadzona kasa i subskrypcje, przy włączonym zbieraniu numeru) nie
przechodzi przez sprawdzenie VIES w Sellf.

## Co widzi kupujący w trybie Stripe Tax

Na stronie produktu kasa ponownie oblicza kwotę w Stripe po zmianie kraju,
edycji adresu firmy lub opuszczeniu pola z numerem VAT. Podsumowanie pokazuje
podatek, a przycisk „Zapłać” podaje całą kwotę do zapłaty, łącznie z podatkiem
doliczonym do ceny netto. Przycisk jest dostępny po zakończeniu obliczeń.
Jeśli przy płatności Stripe zwróci inną kwotę, kupujący zobaczy nową sumę.
Pieniądze zostaną pobrane dopiero po jej ponownym potwierdzeniu.

Przy abonamencie z bezpłatną próbą kasa pokazuje 0 zł do zapłaty dzisiaj
i sprawdza pierwszą płatność po próbie, jeśli Stripe podaje jej wysokość.
W przeciwnym razie pokazuje cenę abonamentu. Podatek na pierwszej fakturze
może zmienić tę kwotę.

Firma może kupić jako gość, również z linku z wpisanym adresem e-mail.
Przy zakupie jednorazowym Sellf przekazuje adres i dopuszczony numer VAT UE
do sesji płatności. Kupujący nie musi mieć zapisanego adresu w Stripe.
Przy abonamencie Stripe może zapisać nowy adres na koncie klienta.

Stripe może zastosować odwrotne obciążenie przy zakupie przez uprawnioną
firmę z innego kraju UE. Krajowy numer VAT nie uruchamia transgranicznego
odwrotnego obciążenia. Numer z innego kraju UE niż siedziba firmy w Stripe
Tax Sellf sprawdza w VIES, także bez `SELLF_VIES_CHECK_ENABLED`. Gdy VIES
odrzuci numer, Stripe nalicza podatek bez niego. Gdy VIES nie odpowie,
Sellf korzysta z odpowiedzi o tym numerze z ostatnich 24 godzin. Jeśli jej nie ma,
przekazuje numer i zapisuje `tax_id_vies: unavailable` przy zamówieniu
jednorazowym. Sprzedawca odpowiada za sprawdzenie danych.
Zobacz [zasady Stripe dla UE](https://docs.stripe.com/tax/supported-countries/european-union)
i [weryfikację numerów](https://docs.stripe.com/billing/customer/tax-ids).

Jeśli Stripe odrzuci format numeru VAT, kasa ponownie obliczy podatek bez tego
numeru. Numer pozostanie w danych do faktury. Gdy suma zmieni się przy płatności,
kupujący musi ją ponownie potwierdzić. Jeśli Stripe przestanie odpowiadać, kupujący
może ponowić próbę przyciskiem „Zapłać” lub zmienić dane rozliczeniowe.

### Ostrzeżenie o podatku w szczegółach zamówienia

Przy zakupie na stronie produktu Sellf sprawdza zamówienia jednorazowe
i pierwszą fakturę nowego abonamentu. Ostrzeżenie oznacza, że w opłaconej
sesji Stripe kraj nabywcy, numer VAT lub oba te pola różnią się od danych
przyjętych do obliczenia podatku. Gdy kasa nie pyta o kraj (profil bez
modułu „Nabywca” albo z nabywcą będącym osobą), Sellf korzysta z kraju
zapisanego na koncie zalogowanego kupującego jako dwuliterowy kod, np. `DE`.
Dla gościa, konta bez kraju i kraju zapisanego inaczej przyjmuje Polskę. Ta
reguła nie zmienia adresu do faktury.

Sprawdź w Stripe dane rozliczeniowe, naliczony podatek, ewentualne odwrotne
obciążenie i fakturę. Zamówienie pozostaje opłacone, a kupujący zachowuje
dostęp. Ostrzeżenie znajdziesz też w [webhookach](/pl/webhooks/) w polu
`order.taxMismatch` dla zakupu lub `invoice.taxMismatch` dla pierwszej
faktury abonamentu. Przy odnowieniu Sellf nie powtarza porównania.

Włącz Stripe Tax i ustaw w Stripe adres firmy oraz rejestracje podatkowe. W ustawieniach
podatków Stripe wybierz też domyślny kod podatkowy pasujący do tego, co sprzedajesz: poza
Managed Payments Sellf nie wysyła kodu dla każdego produktu, a bez domyślnego kodu Stripe
odrzuca płatność. Potem wybierz Stripe Tax w ustawieniach podatków Sellf.
Sprawdź zakup krajowy i zagraniczny B2B w trybie testowym.
W trybie **stałej stawki lokalnej** obowiązuje skonfigurowana stawka niezależnie
od zagranicznego numeru VAT. Nie ma automatycznego odwrotnego obciążenia, a wynik
VIES nie zmienia stawki.

Gdy zapisany wynik Stripe zawiera `reverse_charge`, integracja Fakturowni wysyła
stawkę NP i oznaczenie odwrotnego obciążenia. Sam podatek równy zero nie włącza
tej adnotacji. Właściwy rodzaj sprzedaży NP potwierdź z księgowością w Fakturowni,
szczególnie przy KSeF; Sellf nie wyznacza go na podstawie kraju nabywcy.
Zobacz [API Fakturowni](https://github.com/fakturownia/API).
