---
title: Wydarzenia i progi cen
description: Terminy, pula miejsc i automatyczne przechodzenie na kolejną cenę.
---

Ukryte wydarzenie można kupić z bezpośredniego linku; nie pojawia się ono w katalogu sklepu.

W edycji produktu otwórz sekcję **Terminy i miejsca** i włącz **Tryb wydarzenia**. Wydarzenie jest produktem jednorazowym; nie może być zestawem, subskrypcją ani produktem z własną ceną kupującego. Przy pierwszym włączeniu trybu Sellf automatycznie zezwala na ponowny zakup.

Dodaj termin: daty początku i końca, strefę czasową, tytuł, miejsce, opcjonalne dodatkowe dni i pulę miejsc. Pola dat przyjmują UTC; kupujący widzi czas w wybranej strefie. Puste pole puli oznacza brak limitu. Link online musi używać HTTPS; pojawia się wyłącznie w dostępie do kupionego terminu i mailu dostępu. Wyłącz sprzedaż, aby zatrzymać nowe zakupy bez usuwania terminu.

Każdy termin wymaga przynajmniej jednego progu. Przykład: **30 miejsc po 47 zł** do określonej daty, następnie **67 zł** bez limitu progu. Limit progu i wspólna pula terminu są niezależne. Sellf wybiera najtańszy dostępny próg; rezerwacje zmniejszają dostępność przez 30 minut. Zamówienie opłacane przelewem trzyma miejsca dłużej, zobacz [Przelew tradycyjny](/pl/bank-transfers/). Uruchamiaj `/api/cron?job=seat-reservations-expire` co minutę z istniejącym `CRON_SECRET`, aby wygasłe rezerwacje zwalniały miejsca. Podaj etykietę, cenę, limit miejsc, opcjonalny koniec sprzedaży i unikalną kolejność każdego progu.

Liczba nieopłaconych zamówień trzymających miejsca jest ograniczona w każdym terminie: 3 na adres e-mail i sieć, 5 na sieć i 10 łącznie na adres e-mail.

Zapisz produkt, otwórz ponownie ustawienia i wybierz **Co zobaczy kupujący / zamówienia**. Podgląd korzysta z tego samego wyliczenia dostępności co checkout i pokazuje liczbę miejsc w bieżącej cenie, następną cenę i termin zakończenia sprzedaży. Widok terminu zawiera sprzedane, zarezerwowane i wolne miejsca oraz stronicowaną listę zamówień z uczestnikami. **Eksport uczestników CSV** obejmuje potwierdzonych uczestników i wymaga tej samej licencji Sellf co eksport płatności.

Zamówienie grupowe ma tylu uczestników, za ile miejsc zapłacono. Zamówienie opłacone z pominięciem przycisku płatności w kasie zachowuje miejsca, a w jego szczegółach widać, że zapłacono z pominięciem formularza.

## Darmowe terminy

Próg za 0 zł (albo kupon 100%) zapisuje kupującego bez płatności. Zalogowany ma miejsce od razu. Gość podaje e-mail i dostaje link; miejsce zajmuje się po kliknięciu, więc nikt nie zapełni terminu cudzymi adresami. Jeśli przed kliknięciem skończą się miejsca albo termin przestanie być darmowy, strona to mówi i można wybrać inny. Zapis to zakończone zamówienie na 0 ze zwykłym potwierdzeniem, ilością, uczestnikami, polami dodatkowymi i regulaminem. Nie ma zwrotu ani faktury; **Anuluj zapis** w szczegółach zamówienia zwalnia miejsce i odbiera dostęp.

## Zwroty i spory

Zwrot całości zwalnia miejsce; uczestnicy zamówienia grupowego tracą to, co dało im zamówienie, także składniki, które od tego czasu usunięto z zestawu. Częściowy zwrot niczego w wydarzeniu nie zmienia.

Dopóki spór jest otwarty, miejsce pozostaje zajęte, a lista zamówień oznacza je jako **W sporze**; kupujący nie widzi linku z tego zamówienia, a CSV je pomija. Po wygranej wszystko wraca do stanu sprzed sporu. Po przegranej miejsce wraca do sprzedaży.

Gdy zwrot całości nie dojdzie do skutku i pieniądze zostają u Ciebie, miejsce kupującego jest znów potwierdzone; jeśli w międzyczasie ktoś je kupił, zamówienie dostaje oznaczenie nadsprzedaży. Aktualizacja do 2026.12.6 zwalnia miejsca z przegranych już sporów na terminy, które się jeszcze nie zaczęły.

Możesz zmienić datę i miejsce kupionego terminu. Terminów i progów powiązanych z rezerwacjami nie można usuwać; zamknij ich sprzedaż. API v1 zwraca `event_mode` i `sessions` z tablicami `tiers`. POST/PATCH obsługuje te same pola. Pominięcie `sessions` zachowuje terminy; przesłanie tablicy zastępuje całą listę. Zachowaj istniejące identyfikatory terminów i progów. Usunięcie powiązanych wpisów zwraca HTTP 409. Narzędzia produktowe MCP przyjmują ten sam format.

Pozycje produktu i bumpów w `purchase.completed` zawierają dla wydarzeń `sessionId`, `sessionStartsAt`, `sessionLabel`, `tierId` i `tierLabel`. Data i etykiety pochodzą ze snapshotu zamówienia. Webhook nie zawiera linków online.

Aby pokazać dostępność na własnej stronie, dodaj jej origin do dozwolonych originów osadzania i pobierz publiczne dane:

```js
const response = await fetch(
  'https://sklep.example.com/api/public/products/warsztat/availability',
  { cache: 'no-store' }
);
if (!response.ok) throw new Error('Brak dostępności');
const { currency, sessions } = await response.json();
for (const session of sessions) {
  console.log(session.startsAt, session.currentTier?.price, currency,
    session.currentTier?.seatsLeft, session.nextTierPrice);
}
```

Odpowiedź nie zawiera linków online ani danych uczestników. Odśwież ją przed rozpoczęciem zakupu, bo liczba miejsc może się zmienić.

**Omnibus:** Sellf traktuje rosnące progi wydarzeń jako harmonogram cen i nie pokazuje dla nich porównania z najniższą ceną z 30 dni. To decyzja do potwierdzenia przez sprzedawcę dla jego oferty i właściwych wymagań.

Na własnym serwerze zaktualizuj szablon magic linka z `admin-panel/public/auth-email-templates/magic-link.html`, aby mail dostępu pokazywał termin i link online. Własne szablony wymagają opcjonalnych pól danych `event_date` i `event_online_url`.

## Limit nieopłaconych miejsc

Jedna sieć może trzymać najwyżej tyle nieopłaconych miejsc na termin, ile wynosi największe zamówienie, na jakie pozwalasz (maksimum modułu ilości), i nie mniej niż pięć. Dotyczy to też nieopłaconych przelewów. Dla adresu e-mail liczy się liczba nieopłaconych zamówień, a nie miejsc, bo dowolna osoba może wpisać dowolny adres. Jeśli pozwalasz na 20 miejsc, firma zamówi 20 naraz; drugie nieopłacone zamówienie na 20 z tej samej sieci poczeka, aż pierwsze zostanie opłacone albo wygaśnie.
