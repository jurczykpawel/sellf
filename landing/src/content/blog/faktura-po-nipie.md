---
title: "Dane firmy po NIP: sklep wypełnia je za klienta"
keyword: "dane firmy po NIP"
description: "Dane firmy po NIP w sklepie internetowym: klient wpisuje numer, a nazwa i adres polskiej firmy pojawiają się same. Zobacz, jak to włączyć w Sellfie."
date: 2026-12-24
topic: products
cover:
  product: "Szkolenie dla firmy"
  price: "400 zł"
  field: "NIP 1234563218"
  button: "Kupuję"
  result: "Dane same z NIP"
draft: true
---

Nie, klient nie musi przepisywać danych firmy do faktury. W Sellfie wpisuje NIP, a dane firmy po NIP, czyli nazwa i adres polskiej firmy, pojawiają się same. Może je jeszcze poprawić przed zakupem.

<figure class="film">
<player-stack src="/assets/blog/faktura-po-nipie/film-pl.mp4" poster="/assets/blog/faktura-po-nipie/film-pl.webp" title="Dane firmy po NIP w kasie Sellfa"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/faktura-po-nipie/film-pl.webp" src="/assets/blog/faktura-po-nipie/film-pl.mp4"></video></noscript>
<figcaption>Zamówienie z fakturą na firmę i dane firmy w panelu, na wymyślonych danych.</figcaption>
</figure>

## Jak pobrać dane firmy po NIP w koszyku?

Przykład: Tomek sprzedaje szkolenie za 400 zł. Kupuje je kadrowa z firmy, która potrzebuje faktury. Zaznacza **Chcę fakturę na firmę**, wpisuje NIP i widzi kartę z nazwą i adresem swojej firmy. Jeśli coś się zmieniło, klika **Popraw dane**. Literówkę w NIP zobaczy od razu po wyjściu z pola: kasa prosi wtedy, żeby sprawdzić cyfry. Kto kupuje prywatnie, po prostu nie zaznacza faktury i niczego dodatkowego nie widzi.

Tomek ustawia to raz:

1. Zdobywa klucz do rejestru GUS. Pisze na regon_bir@stat.gov.pl i podaje dane swojej firmy i adres IP serwera, na którym działa sklep. Usługa jest bezpłatna, a listę potrzebnych danych znajdzie na [stronie GUS](https://api.stat.gov.pl/Home/RegonApi).
2. W panelu otwiera **Ustawienia → Integracje → GUS** i wkleja klucz w polu **Klucz API GUS REGON**.
3. Zaznacza **Włącz automatyczne pobieranie danych z GUS** i klika **Zapisz konfigurację**.

   <figure><img src="/assets/blog/faktura-po-nipie/pl/krok-1-klucz.webp" alt="Ustawienia integracji GUS z polem na klucz i włączonym pobieraniem danych" width="797" height="768" loading="lazy" class="phone"></figure>

4. Otwiera kasę i próbuje z NIP-em własnej firmy. Powinny pojawić się jej nazwa i adres.

<figure><img src="/assets/blog/faktura-po-nipie/pl/krok-2-karta.webp" alt="Kasa z zaznaczoną fakturą, numerem NIP i kartą z danymi firmy" width="754" height="955" loading="lazy" class="phone"></figure>

## Co wpisuje klient z innego kraju

| Kto kupuje | Co wpisuje w kasie |
|---|---|
| Polska firma | sam NIP, nazwa i adres pojawiają się same |
| Firma z innego kraju UE | numer VAT UE, a nazwę i adres wpisuje sam |
| Firma spoza UE albo bez NIP | klika **Nie mam NIP albo firma jest spoza UE**, potem podaje kraj, nazwę i adres |

Rejestr czasem nie odpowie. Wtedy klient wpisuje dane ręcznie i kupuje dalej. To samo, gdy firmy nie ma w rejestrze. To wszystko dotyczy kasy na stronie Twojego sklepu.

Zakup przez szkołę lub oddział? Gdy sklep zbiera odbiorcę faktury, klient zaznacza **Faktura dla innej placówki (odbiorca)** i wpisuje drugi NIP. Dane odbiorcy pojawiają się tak samo jak dane nabywcy.

Dla Tomka to mniej maili po sprzedaży. Kadrowa widzi w kasie, co trafi do dokumentu, i poprawia to przed zapłatą, a nie po wystawieniu faktury. Przy kilku miejscach dla jednej firmy robi to tylko raz, w jednym zamówieniu.

## Faktura po zakupie

Sam Sellf nie wystawia faktury. Robi to podłączone konto Fakturowni albo Ty, z danych w **Płatnościach**: otwierasz zamówienie i widzisz nazwę firmy, NIP i adres. To te same dane, które klient potwierdził w kasie, więc nie piszesz do niego z prośbą o NIP. Zanim włączysz sprzedaż, złóż jedno próbne zamówienie i sprawdź, co widzisz w panelu.

<figure><img src="/assets/blog/faktura-po-nipie/pl/krok-3-panel.webp" alt="Szczegóły płatności z nazwą firmy, numerem NIP i adresem nabywcy" width="898" height="734" loading="lazy" class="phone"></figure>

Kupuje gmina dla szkoły albo ktoś płaci przelewem? Zobacz [fakturę dla gminy i przelew](/blog/przelew-i-faktura-dla-firmy/). A gdy jedna firma zapisuje kilka osób naraz, pomoże [formularz zgłoszeniowy na szkolenie](/blog/szkola-jezykowa-zapis-grupy/). Ustawienia faktur opisuje [instrukcja faktur](https://docs.sellf.app/pl/invoicing/).

Zobacz, [co Sellf daje za darmo i w Pro](/#pricing).
