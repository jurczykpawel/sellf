---
title: "Conversions API, co to daje przy reklamach Meta?"
keyword: "Conversions API co to"
description: "Jak liczyć zakupy z reklam na Facebooku i Instagramie? Ustaw Pixel i Conversions API w Sellfie i sprawdź, co sklep wysyła do Meta po odmowie zgody."
date: 2026-12-26
topic: integrations
cover:
  product: "Kurs gry na ukulele"
  price: "89 zł"
  button: "Kupuję"
  result: "Zakup z reklamy?"
draft: true
---

Conversions API, co to takiego? To sposób, w jaki Twój sklep wysyła do Meta informację o zakupie z własnego serwera, a Pixel wysyła ją z przeglądarki kupującego. W Sellfie wklejasz dwie rzeczy z Menedżera zdarzeń Meta i włączasz baner, żeby sklep zapytał o zgodę, zanim cokolwiek wyśle do Meta.

<figure class="film">
<player-stack src="/assets/blog/reklamy-i-zgoda-na-ciasteczka/film-pl.mp4" poster="/assets/blog/reklamy-i-zgoda-na-ciasteczka/film-pl.webp" title="Conversions API, co to daje przy reklamach Meta?"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/reklamy-i-zgoda-na-ciasteczka/film-pl.webp" src="/assets/blog/reklamy-i-zgoda-na-ciasteczka/film-pl.mp4"></video></noscript>
<figcaption>Tomek ustawia pomiar i sprawdza baner na telefonie. Dane są wymyślone.</figcaption>
</figure>

## Conversions API, co to zmienia, gdy klient zamknie kartę?

Załóżmy, że Tomek sprzedaje kurs gry na ukulele za 89 zł. Ania klika reklamę na Instagramie, zgadza się na pomiar i płaci. Bank potwierdza płatność, a Ania odkłada telefon. Po co ma wracać do sklepu, skoro zaraz dostanie kurs na maila?

Pixel to kawałek kodu, który działa w przeglądarce Ani. Jeśli Ania nie otworzy strony z podziękowaniem, Pixel może nie odnotować zakupu. Sellf pamięta jej zgodę przy zamówieniu, więc może wysłać informację o zakupie, nawet gdy Ania zamknęła kartę.

A gdy Ania wróci? Obie wiadomości o zakupie mają tę samą nazwę i ten sam numer. Dzięki temu Meta może rozpoznać, że Ania kupiła jeden kurs za 89 zł.

## Jak ustawić pomiar zakupów z Facebooka i Instagrama?

1. Otwórz Menedżera zdarzeń Meta. W ustawieniach zestawu danych znajdź numer Pixela i wygeneruj token do Conversions API. Token pozwala Twojemu sklepowi wysyłać informacje do Meta.
2. W Sellfie otwórz **Integracje** i kartę **Marketing**. Wklej numer w **Pixel ID**, a token w **Token CAPI**. Zaznacz **Włącz Conversions API (Server-Side)** i kliknij **Zapisz Konfigurację**.
3. Na karcie **Zgody** wybierz **Baner Sellf**. Sprawdź, czy masz zaznaczone **Wymagaj Zgody (Zalecane)**. Ustaw tryb **Ścisły** i zapisz zmiany.
4. Otwórz link do kursu w nowym oknie prywatnym. Zaakceptuj ciasteczka i zrób [próbny zakup](/blog/test-zakupu-przed-startem/). W Menedżerze zdarzeń sprawdź, czy przy właściwym Pixelu pojawił się zakup za 89 zł.

<figure><img src="/assets/blog/reklamy-i-zgoda-na-ciasteczka/pl/meta.webp" alt="Numer Pixela, zasłonięty token i włączone Conversions API" width="920" height="760" loading="lazy" class="phone"></figure>

Do pomiaru z banerem Sellfa wystarczy [darmowy plan](/#pricing). Jeśli chcesz korzystać z banera ze swojej strony, potrzebujesz Pro.

## Co się dzieje, gdy kupujący odmówi?

Nadal może kupić kurs. O tym, co sklep wyśle do Meta ze swojego serwera, decyduje **Tryb wysyłania konwersji**.

| Tryb | Co dostanie Meta po odmowie? |
| --- | --- |
| Ścisły | Nic. |
| Ograniczony | Informację o zakupie z prośbą o ograniczenie użycia danych. |
| Pełny | Pełną informację o zakupie. |

<figure><img src="/assets/blog/reklamy-i-zgoda-na-ciasteczka/pl/strict.webp" alt="Zaznaczony tryb Ścisły na karcie Zgody" width="920" height="760" loading="lazy" class="phone"></figure>

Panel podpowiada tryb ograniczony. Na początek polecam domyślny tryb ścisły. Możesz wtedy powiedzieć Ani wprost „Jeśli odmówisz, nie wyślę do Meta informacji o Twoim zakupie”. Pozostałe tryby wybierz po rozmowie z prawnikiem.

<figure><img src="/assets/blog/reklamy-i-zgoda-na-ciasteczka/pl/banner.webp" alt="Baner na telefonie z przyciskami akceptacji i odmowy" width="920" height="760" loading="lazy" class="phone"></figure>

## Dlaczego Meta pokazuje mniej zakupów niż sklep?

Powiedzmy, że z reklamy przyszło dziesięć osób i każda kupiła kurs. Dwie odmówiły. Tomek sprzedał dziesięć kursów po 89 zł, czyli ma 890 zł przychodu. W trybie ścisłym do Meta może trafić tylko osiem zakupów, czyli 712 zł. Sprzedaż sprawdzaj w sklepie. Jeśli reklamujesz kurs w kilku miejscach, zobacz też, [jak rozróżnić linki do kursu](/blog/skad-przychodza-kupujacy/).

## A Google Analytics?

GA4 podłączysz przez Google Tag Manager na karcie **Analityka**. Do wysyłki zakupów z serwera potrzebujesz [własnego kontenera serwerowego](https://docs.sellf.app/pl/cookie-consent/).

## Czy inne sklepy też to mają?

Tak. W [Shopify](https://help.shopify.com/en/manual/promoting-marketing/analyze-marketing/meta-data-sharing) aplikacja Facebook and Instagram by Meta obsługuje obie drogi. Sam numer Pixela dodasz też w [Stan Store](https://help.stan.store/article/153-how-do-i-add-pixel-ids-for-analytics) od planu Creator Pro za 99 $ miesięcznie i w [Beacons](https://beacons.ai/i/plans) od Creator Plus za 30 $ miesięcznie. W Sellfie masz gotowe ustawienia dla Meta i Google. Osobnego pola dla TikToka nie ma.
