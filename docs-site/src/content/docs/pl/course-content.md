---
title: Strona kursu
description: Co widzi kupujący kurs, adresy lekcji, języki i obrazy.
---

Produkt z typem dostarczania **Elementy treści**, którego materiały są ułożone w sekcje i lekcje, otwiera się jako kurs. Produkt bez sekcji zachowuje zwykłą listę materiałów.

## Jak ułożyć kurs

Edytuj produkt i otwórz **Co dostaje klient**. W części **Dostarczanie treści** ustaw **Typ dostarczania treści** na **Elementy treści**. Działa to także na telefonie.

1. Dodaj materiały do listy jak zwykle, potem kliknij **Ułóż w sekcje**. Wybierz język lekcji. Dostaniesz jedną sekcję i po jednej lekcji na materiał; nic się nie zmieni, dopóki nie zatwierdzisz.
2. Nazwij sekcję. Kolejne dodasz przyciskiem **Dodaj sekcję**.
3. Otwórz lekcję, żeby zmienić tytuł, miejsce (**W górę**, **W dół** albo wybór w **Przenieś do…** i przycisk **Przenieś**) i materiały. W **Dodaj materiał** wybierz rodzaj i kliknij **Dodaj**: film, tekst, link albo plik oraz **Prompt** i **Obraz**, które wstawiają tekst z gotowym fragmentem Markdown.
4. Odznacz **Widoczny dla klienta**, żeby schować materiał bez usuwania.
5. Dla drugiego języka przełącz **Język lekcji**, dodaj sekcję i kliknij **Dodaj lekcję**. W polu **Połącz z tłumaczeniem** wskaż oryginał i zatwierdź, a potem dodaj przynajmniej jeden materiał. Przełącznik PL/EN klienta zostanie wtedy w tej samej lekcji.
6. Kliknij **Aktualizuj produkt**. Gdy któreś pole jest błędne, otworzy się jego lekcja z opisem przy polu.

![Edytor kursu w formularzu produktu](../../../assets/course-editor-pl.png)

**Wróć do listy** usuwa podział na lekcje i języki, a materiały zostają w kolejności kursu. Zmiana typu dostarczania na przekierowanie usuwa kurs i materiały; panel najpierw o to pyta. Gdy ktoś inny (np. Twój agent AI) zapisał produkt w trakcie edycji, zapis zostanie odrzucony, a wpisany tekst zostaje w formularzu. Skopiuj, co potrzebujesz, i otwórz produkt ponownie.

## Co widzi kupujący

**Start** pokazuje nazwę i opis produktu, status dostępu, datę końca przy dostępie czasowym, klucz licencji, jeśli go wydano, przycisk do pierwszej lekcji oraz wszystkie sekcje z lekcjami. Lekcje mają ciągłą numerację w obrębie języka. Obok lekcji stoi czas czytania (200 słów na minutę), a gdy lekcja nie ma tekstu, czas pierwszego filmu, jeśli podano go przez API w `config.duration`.

**Lekcja** pokazuje jedną lekcję naraz: jej materiały, odnośniki do nagłówków drugiego poziomu (gdy są co najmniej dwa) oraz przyciski do poprzedniej i następnej. Materiał o tytule takim samym jak lekcja jest nazwany raz. Pod linkiem widać domenę, do której prowadzi. Wyłączone materiały nie trafiają do przeglądarki, a lekcja i sekcja bez widocznej treści znikają. Podgląd administratora pokazuje te same lekcje i materiały co strona kupującego, z przykładowymi danymi dostępu.

Na komputerze spis lekcji stoi obok, na telefonie zwija się do **Spis lekcji**.

## Adresy lekcji

```
/pl/p/<produkt>?lesson=<id lekcji>
/pl/p/<produkt>?lang=en&lesson=<id lekcji>
```

Adres bez `lesson` otwiera Start. Każda lekcja ma własny link, więc możesz otworzyć ją w nowej karcie. Działają też Wstecz i Dalej. Osoba bez dostępu nie widzi tytułów lekcji.

## Języki

`lang` to `pl` lub `en` i wybiera lekcje; bez niego obowiązuje język strony. Przełącznik PL/EN zostawia Cię w tej samej lekcji, gdy oba języki używają tego samego identyfikatora. Gdy drugi język jej nie ma, otwiera się jego Start z wyjaśnieniem. Kurs w jednym języku pokazuje przełącznik tylko wtedy, gdy strona jest w drugim języku.

## Obrazy w tekście lekcji

Obraz musi mieć adres `https://` do 2048 znaków i opis od 1 do 300 znaków, inaczej kurs się nie zapisze. Ładuje się z opóźnieniem i bez informacji o stronie, z której przyszło żądanie. Serwer z obrazem nadal widzi adres IP czytelnika.
