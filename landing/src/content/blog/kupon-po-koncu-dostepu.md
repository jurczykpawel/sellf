---
title: "Jak odzyskać klienta po końcu dostępu do kursu"
keyword: "jak odzyskać klienta po końcu dostępu"
description: "Jak odzyskać klienta po końcu dostępu? Gotowy szablon n8n pisze do niego od razu, a po dwóch dniach wysyła osobisty kupon. Zobacz teksty maili."
date: 2026-12-31
topic: integrations
draft: true
cover:
  product: "30 dni ćwiczeń na plecy"
  price: "64 zł"
  button: "Wróć z kodem"
  result: "Kupon wysyła się sam"
---

Jak odzyskać klienta po końcu dostępu? Gotowy szablon n8n wysyła mu krótką wiadomość, a dwa dni później osobisty kupon na ten sam produkt. Kod działa raz, tylko dla jego adresu e-mail, przez 14 dni.

<figure class="film">
<player-stack src="/assets/blog/kupon-po-koncu-dostepu/film-pl.mp4" poster="/assets/blog/kupon-po-koncu-dostepu/film-pl.webp" title="Kupon po końcu dostępu"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/kupon-po-koncu-dostepu/film-pl.webp" src="/assets/blog/kupon-po-koncu-dostepu/film-pl.mp4"></video></noscript>
<figcaption>Przykład na wymyślonych danych. Skrzynka pocztowa to rysunek z tekstem maila z tego wpisu.</figcaption>
</figure>

## Jak odzyskać klienta po końcu dostępu do ćwiczeń?

Magda sprzedaje 30 dni ćwiczeń na plecy za 80 zł. Robertowi właśnie minął miesiąc. To przykład. Sklep zgłasza koniec dostępu chwilę po terminie, a [szablon](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-access-expired-winback-PL.json) robi resztę:

1. Od razu wysyła wiadomość, że dostęp się skończył.
2. Czeka dwa dni.
3. Tworzy w Twoim sklepie kupon na 20% i wysyła go mailem.

Procent i liczbę dni zmieniasz w klocku **Configuration (EDIT ME)**.

<figure><img src="/assets/blog/kupon-po-koncu-dostepu/pl/wygasl.webp" alt="Ekran Dostęp wygasł z przyciskiem Kup ponownie" width="936" height="1642" loading="lazy" class="phone"></figure>

Dwa dni później kupon widać w panelu w **Kupony**.

<figure><img src="/assets/blog/kupon-po-koncu-dostepu/pl/kupon.webp" alt="Kupon BACK przypisany do adresu klienta" width="931" height="2830" loading="lazy" class="phone"></figure>

## Jakie teksty wkleić do maili?

Maile w szablonie są po angielsku, także w polskim pliku. Zdanie o bezpiecznych postępach („your progress is safe”) zostaw tylko, gdy to u Ciebie prawda. Poniżej są dwa krótkie teksty. W klockach **Send Expiry Notice** i **Send Win-back Email** przełącz pola **Subject** i **Text** na **Expression**, wtedy to w nawiasach zamieni się w nazwę, kod i datę. Wpisz swój adres sklepu i imię.

Pierwszy mail:

```text
Temat: Dostęp do „{{ $json.productName }}” się skończył

Cześć,
Twój dostęp do „{{ $json.productName }}” właśnie się skończył. Dziękuję za wspólne ćwiczenia. Masz pytanie? Po prostu odpisz.

Magda
```

Drugi mail:

```text
Temat: Kod na powrót do „{{ $('Extract Expiry Data').item.json.productName }}”

Cześć,
mam dla Ciebie kod na {{ $('Configuration (EDIT ME)').item.json.discountPercent }}% taniej: {{ $json.data.code }}
Działa raz, tylko dla tego adresu e-mail, do {{ $json.data.expires_at.slice(0, 10) }}.

https://twojsklep.pl/checkout/{{ $('Verify Signature').first().json.body.data.product.slug }}?coupon={{ $json.data.code }}

Jeśli cena się nie zmieniła, wpisz ten adres e-mail i kliknij Zastosuj.

Magda
```

<figure><img src="/assets/blog/kupon-po-koncu-dostepu/pl/mail.webp" alt="Drugi mail z kodem i linkiem do kursu" width="936" height="792" loading="lazy" class="phone"></figure>

Link w mailu jest ważny: zwykła kasa nie ma pola na kod, więc kod musi przyjść razem z linkiem. Link prowadzi prosto do kasy (`/checkout/`), bo strona produktu po końcu dostępu nie przenosi kodu dalej. Kto jest zalogowany i klika **Kup ponownie**, ma rabat nałożony sam.

<figure><img src="/assets/blog/kupon-po-koncu-dostepu/pl/kasa.webp" alt="Kasa z ceną 64 zł po rabacie 20%" width="1056" height="1373" loading="lazy" class="phone"></figure>

## Ile to może dać?

To przykład: w styczniu miesiąc kończy 30 osób. Trzy wracają z kodem i płacą po 64 zł, razem 192 zł. Ile osób wróci u Ciebie, pokaże dopiero Twój sklep.

## Na co uważać?

- Kto zdąży kupić ponownie przez te dwa dni, i tak dostanie kupon. Szablon tego nie sprawdza.
- Koniec dostępu zgłasza też zakończony abonament, a w kasie abonamentu kod nie działa. W Sellf Pro ustaw w webhooku **Zakres produktów** i wybierz tylko produkty z dostępem na czas.
- Przy zwrocie dostęp znika jako odebrany, więc szablon nic nie wysyła.
- Mail z rabatem to reklama. Wysyłaj go osobom, które zgodziły się na oferty, a wątpliwości rozstrzyga prawnik. Wiadomość ze sklepu nie mówi, kto się zgodził. Gdy nie masz jak tego sprawdzić, usuń w n8n połączenie za **Send Expiry Notice** i zostaw sam pierwszy mail.

## Co trzeba mieć?

- n8n (abonament albo [własny serwer](https://github.com/jurczykpawel/sellf/tree/main/n8n#shared-setup)) i skrzynkę do wysyłania maili. Ustawienie zleć osobie, która się na tym zna.
- Darmową rejestrację sklepu i klucz API ([cennik](/#pricing)). Zwykły klucz daje pełny dostęp do sklepu, a w Sellf Pro zawęzisz go do wybranych uprawnień.
- Webhook ze zdarzeniem **Dostęp wygasł**.

Jak sprzedać sam miesiąc, pokazuje [wyzwanie 30 dni](/blog/dostep-na-czas/). Kupon dla jednej osoby zrobisz też ręcznie, jak w [jednorazowym kodzie rabatowym](/blog/jednorazowy-kod-rabatowy/). Gdy płatność za abonament nie przeszła, przyda się [wpis o nieudanej płatności](/blog/nieudana-platnosc-za-abonament/). Zobacz też [kupony w Sellfie](/#feature-coupons).
