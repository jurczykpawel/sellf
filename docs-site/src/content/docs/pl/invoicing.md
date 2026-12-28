---
title: Faktury
description: Konfiguracja Fakturowni i obsługa faktur zamówień.
---

Zamówienia opłacone w trybie Managed Payments dostają dokument od Link, więc Sellf nie wystawia za nie faktury. Zobacz [Tryb płatności](/pl/payment-mode/).

W **Ustawienia → Sklep → Faktury** wybierz Fakturownię, wpisz domenę konta
(`twoje-konto.fakturownia.pl`) i token API, a następnie **Sprawdź połączenie**.
Najpierw uzupełnij nazwę sprzedawcy, NIP i adres w ustawieniach danych firmy.
Przy **Dostawca: Wyłączone** Sellf nie wystawia faktur, a sekcja pokazuje tylko wybór dostawcy
i **Zapisz**; pola Fakturowni są ukryte i zachowują zapisane wartości na wypadek ponownego włączenia.
Serwer wymaga `APP_ENCRYPTION_KEY`. Puste pole tokenu zachowuje zapisany token;
przy zmianie domeny konta wpisz nowy token.

Tryb **Automatyczny** wystawia faktury po zakończeniu płatności. W trybie
**Ręcznym** użyj przycisku w szczegółach płatności. Błąd faktury nie przerywa
realizacji zamówienia. Lista płatności i szczegóły pokazują numer z linkiem do
Fakturowni. **Wystaw ponownie** pojawia się tylko dla błędu. Ponowienia zachowują
zewnętrzny identyfikator, również po wcześniejszym przyjęciu faktury przez dostawcę.

Na stronie **Płatności** wyszukaj zamówienie po adresie e-mail kupującego lub numerze
zamówienia, a potem otwórz **Szczegóły**. Wyszukiwarka obejmuje całą historię płatności.

Automatyczne wystawianie obejmuje zamówienia złożone od chwili włączenia.

Jeśli Sellf chwilowo nie może zapisać danych kupującego zebranych przez Stripe, automatyczne wystawienie faktury poczeka na kolejną weryfikację płatności lub powiadomienie ze Stripe. Kupujący może zostawić otwartą stronę potwierdzenia. Nie musi ponownie płacić.

Gdy imię i nazwisko lub adres przekraczają limit pola, Sellf zapisuje skrócony tekst. Jeśli baza trwale odrzuci dane kupującego, Sellf zapisze błąd w logach i zrealizuje opłacone zamówienie na podstawie dostępnych danych.

Dla produktów zwolnionych wpisz podstawę zwolnienia z VAT i włącz wybór podstawy
stawki zw w Fakturowni. Szablon pozycji obsługuje `{product}`, `{date}`, `{session}`
i `{tier}`. Ceny, ilości, podatki i rozdzielony kupon pochodzą z zapisanych pozycji
zamówienia. Dodatki są osobnymi pozycjami. Forma płatności na fakturze wynika z zamówienia: karta
(każda płatność online przez Stripe, także BLIK i Przelewy24) albo przelew dla zamówienia na przelew tradycyjny, także
gdy kupujący opłacił je potem online z linku do płatności.
Faktura dla nieopłaconego zamówienia na przelew ma formę przelew i termin płatności; po oznaczeniu
zamówienia jako opłaconego dostaje status opłaconej. Osobny odbiorca zachowuje nazwę, adres i NIP.
W zwykłym koszyku kupujący poda odbiorcę tylko wtedy, gdy włączysz Ustawienia → Sklep →
Odbiorca faktury (domyślnie wyłączone; nie dotyczy subskrypcji); firma kupująca bez NIP dostaje
fakturę z nazwą i adresem, bez numeru podatkowego. Odbiorca to zawsze placówka z polskim NIP-em,
również w koszyku z profilem.

Uruchamiaj `/api/cron?job=invoices-retry` co minutę z nagłówkiem Bearer zawierającym
`CRON_SECRET`. Ponowienia następują po 1, 2, 4 i 8 minutach, maksymalnie pięć prób.
Przerwane próby można odzyskać po dziesięciu minutach. Cron aktualizuje również
nieopłacone faktury po oznaczeniu zamówienia jako opłaconego.

Po pełnym zwrocie lub anulowaniu wystaw korektę w Fakturowni przez link do faktury,
a następnie wybierz **Oznacz jako skorygowaną** w szczegółach płatności. Przycisk
zapisuje informację o korekcie; nie tworzy dokumentu u dostawcy.

Wcześniej wystawiona faktura dodaje `invoice.number` i `invoice.viewUrl` do webhooka
zakupu. Faktura wystawiona później jest widoczna w panelu.
Integracja składania przelewu wywołuje `issueInvoiceForTransaction(id)`; termin
płatności zamówienia trafia do Fakturowni bez zmian.

Fakturownia podaje limit 1000 zapytań z IP na minutę i dwa równoczesne zapytania.
Do testów integracji używaj osobnego konta; wsparcie może oznaczyć je jako testowe.
Nie ma osobnego publicznego hosta API sandbox. Opcjonalny test połączenia wymaga
`FAKTUROWNIA_TEST_DOMAIN` i `FAKTUROWNIA_TEST_TOKEN`.

Tekst podstawy odwołujący się do art. 113, 43 lub 82 jest mapowany na udokumentowany
wybór zwolnienia KSeF Fakturowni; oryginalny tekst zostaje w uwagach faktury.
Autoryzację KSeF i automatyczną wysyłkę skonfiguruj w samej Fakturowni.

## Zamówienia w obcej walucie

Gdy kupujący zapłacił w [przeliczonej walucie](/pl/foreign-sales/) innej niż złoty, faktura jest w tej walucie, a Sellf prosi Fakturownię o przeliczenie VAT na złote po kursie NBP (`exchange_currency: PLN`, `exchange_kind: nbp`). Sellf nie wysyła daty kursu, więc Fakturownia bierze domyślną: jej pomoc opisuje dzień przed datą sprzedaży. Zapytaj księgową, czy to pasuje do Twojego przypadku. Zamówienia w walucie produktu są fakturowane jak dotąd.

## NIP i dane firmy

Zwykły koszyk i profil produktu korzystają z jednej sekcji faktury. Numer NIP lub VAT UE ustala kraj firmy; polski NIP może pobrać dane z GUS po skonfigurowaniu integracji sklepu. Firma bez NIP lub spoza UE wybiera kraj i wpisuje nazwę oraz adres ręcznie. Adres ma osobne pola ulicy, kodu pocztowego i miasta. Polski kod pocztowy ma format 00-000; pięć cyfr bez myślnika jest przyjmowane i formatowane. Osobny odbiorca wymaga polskiego NIP. Te same dane są używane przy płatności online i przelewie tradycyjnym. Zobacz [dane w koszyku](/pl/custom-checkout/).

Zapisane dane firmy z osadzonego Stripe Checkout są widoczne w **Płatności → Szczegóły**: nazwa firmy, NIP i adres, także bez profilu danych z koszyka. NIP zebrany przez Stripe oznacza prośbę o fakturę. Gdy kupujący płaci jako firma, Stripe podaje nazwę firmy jako nazwę klienta; Sellf zapisuje ją wyłącznie jako nazwę firmy, a imię i nazwisko kupującego bierze z imienia i nazwiska osoby zebranego przez Stripe (gdy go brak, zostają puste).

Przy zapisywaniu ustawień faktur błędna domena konta, brak tokenu API i błędny szablon opisu mają wyjaśnienie przy odpowiednim polu. Fokus przechodzi do pierwszego błędu; odrzucone ustawienia nie są zapisywane. Pusty token zachowuje zapisany token tylko dla tego samego konta.

Przy dostawcy **Wyłączone** możesz wyczyścić zapisaną domenę konta bez wpisywania tokenu. Zmiana domeny usuwa token poprzedniego konta. Włączenie innego konta wymaga nowego tokenu; zapis tej samej domeny z pustym polem tokenu zachowuje zapisany token.

## Dane kupującego z zamówienia bez konta

W kasie każdy może wpisać dowolny adres e-mail, dlatego imię, firma, NIP i adres z zamówienia bez konta nie trafiają same do profilu kupującego. Po pierwszym logowaniu kupujący widzi je raz i wybiera:

- **Potwierdzam dane**: zapisują się w profilu, a kasa podpowiada je przy następnych zakupach.
- **To nie moje dane**: przepadają. Zakup i dostęp do produktu zostają.
- **Zdecyduję później**: prośba czeka nad formularzem na stronie **Profil**. Do tego czasu kasa nic nie podpowiada.

Potem kupujący trafia tam, dokąd prowadził link logowania. Proponowane dane pochodzą z ostatniego opłaconego zamówienia sprzed pierwszego logowania; konto dostaje jedną propozycję. Zakup, dostęp i faktura z samego zamówienia nie zależą od tej decyzji.
