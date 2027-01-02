---
title: "Aktualizacja sklepu na własnym serwerze: co robić"
keyword: "aktualizacja sklepu na własnym serwerze"
description: "Aktualizacja sklepu na własnym serwerze: kliknij Aktualizuj teraz, a zamówienia i klienci zostają. Zobacz, co zrobić przed kliknięciem i po nim."
date: 2026-12-29
topic: selling
draft: true
cover:
  product: "Kurs stolarstwa"
  price: "249 zł"
  button: "Aktualizuj teraz"
  result: "Klienci zostają"
---

Aktualizacja sklepu na własnym serwerze w Sellfie to zwykle jeden przycisk **Aktualizuj teraz**: zamówienia i klienci zostają, a gdy nowa wersja nie wystartuje, wraca poprzednia. Przycisk działa przy gotowej instalacji PM2, na przykład ze StackPilot; przy innych panel pokazuje instrukcję.

<figure class="film">
<player-stack src="/assets/blog/aktualizacja-sklepu-bez-strachu/film-pl.mp4" poster="/assets/blog/aktualizacja-sklepu-bez-strachu/film-pl.webp" title="Nowa wersja w panelu i próbny zapis za 0 zł"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/aktualizacja-sklepu-bez-strachu/film-pl.webp" src="/assets/blog/aktualizacja-sklepu-bez-strachu/film-pl.mp4"></video></noscript>
<figcaption>Tomek widzi powiadomienie, a po aktualizacji sprawdza wersję i robi próbny zapis. Numery wersji i dane są przykładowe, samej aktualizacji w filmie nie ma.</figcaption>
</figure>

## Aktualizacja sklepu na własnym serwerze: jak nie stracić danych?

Tomek sprzedaje kurs stolarstwa i nie ma administratora. Sklep jest u niego na serwerze, więc to on klika. Przykład: w panelu pojawia się okno z nową wersją, a w nim **Aktualizuj teraz** i **Przypomnij później**. Tę samą informację widzi w **Ustawienia → System**.

<figure><img src="/assets/blog/aktualizacja-sklepu-bez-strachu/pl/nowa-wersja.webp" alt="Okno o nowej wersji z ostrzeżeniem o kopii bazy i przyciskiem Aktualizuj teraz" width="1229" height="528" loading="lazy"></figure>

Po kliknięciu nowa wersja najpierw startuje na próbę, a sklep przez chwilę nie działa. Jeśli próba się nie uda, wraca poprzednia wersja i baza zostaje nietknięta. Stripe ponowi w tym czasie powiadomienia o płatnościach. Zmiany w bazie przechodzą w całości albo wcale.

Od wersji 2026.12.7 przed zmianą bazy aktualizator zapisuje jej kopię na Twoim serwerze, w folderze `.database-backups` w katalogu sklepu, i trzyma dwie ostatnie. Gdy nie może jej utworzyć, mówi o tym na końcu, dlatego własna kopia i tak się przydaje. Kopia zawiera dane klientów, więc ogranicz do niej dostęp.

W rzadkim przypadku, gdy sklep nie wie, czy baza się zmieniła, zostaje na stronie przerwy technicznej. Panel odsyła wtedy do logu aktualizacji na serwerze; pokaż go osobie, która pomaga Ci z serwerem.

## Co zrobić przed kliknięciem?

1. Wybierz spokojną godzinę, poza kampanią.
2. Zrób własną kopię bazy. Zajmie chwilę, a śpisz spokojnie. Nie wiesz jak? Poproś osobę, która stawiała Ci serwer.
3. Zapisz numer obecnej wersji z **Ustawienia → System**.
4. Jeśli masz własne pliki w folderze `public/`, miej je pod ręką.

Gdy masz wersję 2026.10.6 lub starszą, najpierw jest krok pośredni, opisany w [instrukcji aktualizacji](https://docs.sellf.app/pl/ui-upgrades/).

## A po aktualizacji?

1. Sprawdź numer wersji w **Ustawienia → System**.

<figure><img src="/assets/blog/aktualizacja-sklepu-bez-strachu/pl/wersja-po.webp" alt="Ustawienia, zakładka System z obecną wersją i komunikatem, że jest najnowsza" width="1440" height="435" loading="lazy"></figure>

2. Zrób próbny zapis za 0 zł albo pełną próbę zakupu, tak jak w [teście zakupu przed startem](/blog/test-zakupu-przed-startem/).

<figure><img src="/assets/blog/aktualizacja-sklepu-bez-strachu/pl/probny-zapis.webp" alt="Próbny zapis na darmową lekcję z komunikatem o wysłanym magicznym linku" width="936" height="1061" loading="lazy" class="phone"></figure>

3. Dodaj ponownie własne pliki z `public/`. Poprzedni folder leży w `.backup/public` do następnej aktualizacji.
4. Jeśli korzystasz z hostowanego Supabase, wgraj nowe szablony maili, gdy instrukcja wydania o to prosi.

Chcesz wrócić? Cofa się tylko program. Zmiany w bazie zostają, a odtworzenie kopii usuwa zamówienia złożone po jej wykonaniu, więc zrób to tylko wtedy, gdy stara wersja nie działa z nową bazą.

## Co klikasz przy innych instalacjach?

| Jak masz sklep | Co robisz |
|---|---|
| Gotowa instalacja PM2, np. ze StackPilot | **Aktualizuj teraz** w panelu |
| Ze źródeł, PM2 albo systemd | Nowa wersja programu i restart |
| Docker, Compose, Coolify | Nowy obraz i nowy kontener |
| Vercel, Netlify | Nowe wdrożenie |

Poza pierwszym wierszem najpierw aktualizujesz bazę, potem program. Kolejność i polecenia są w [instrukcji aktualizacji](https://docs.sellf.app/pl/ui-upgrades/), a kopię bazy robisz samodzielnie.

Co przyniosło ostatnie wydanie, pokazuje [wpis o 2026.12.7](/blog/co-nowego-2026-12-7/). Ile kosztuje Sellf, zobaczysz w [cenniku](/#pricing).
