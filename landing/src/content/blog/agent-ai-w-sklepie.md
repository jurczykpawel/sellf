---
title: "Agent AI w sklepie. Jak zlecić mu szkic i raport?"
keyword: "agent AI w sklepie"
description: "Agent AI w sklepie może dodać produkt i policzyć sprzedaż. Skopiuj trzy polecenia, podłącz Claude lub Codex i sprawdź, na co pozwala klucz w Sellfie."
date: 2026-12-26
topic: integrations
cover:
  product: "Zupy na zimę"
  price: "35 zł"
  button: "Dodaj szkic"
  result: "Do sprawdzenia"
draft: true
---

Tak, agent AI w sklepie może przygotować Ci produkt i policzyć sprzedaż. W Sellfie wystarczy dać mu klucz do sklepu. Na początek poproś o szkic, a publikację kliknij sam.

Działa to w Claude Code, Claude Desktop, Codex i Cursor. W czacie na stronie Claude.ai albo ChatGPT jeszcze tak nie podłączysz Sellfa. Program łączy się ze sklepem przez MCP. To taka wspólna wtyczka, dzięki której program AI potrafi korzystać z innych narzędzi.

<figure class="film">
<player-stack src="/assets/blog/agent-ai-w-sklepie/film-pl.mp4" poster="/assets/blog/agent-ai-w-sklepie/film-pl.webp" title="Zupy na zimę"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/agent-ai-w-sklepie/film-pl.webp" src="/assets/blog/agent-ai-w-sklepie/film-pl.mp4"></video></noscript>
<figcaption>Przykład na wymyślonych danych. Polecenie z notatki wykonuje skrypt przez to samo połączenie, z którego korzysta agent.</figcaption>
</figure>

## Co może zrobić agent AI w sklepie?

Weźmy Kasię. Ma gotowy PDF z przepisami i chce go sprzedać za 35 zł. W poniedziałek wysyła newsletter, a w środę wrzuca zdjęcie zupy na Instagram. W piątek chce wiedzieć, gdzie dać link do kolejnego zeszytu. Oto trzy polecenia do skopiowania.

**1. Przygotuj produkt**

> Przygotuj szkic: Zupy na zimę, 35 zł, 12 przepisów w PDF. Dodaj produkt jako nieaktywny szkic, niewidoczny na liście w sklepie. Napisz dwa zdania opisu. Nie publikuj.

<figure><img src="/assets/blog/agent-ai-w-sklepie/pl/draft.webp" alt="Nieaktywny produkt Zupy na zimę na liście produktów Kasi" width="1128" height="146" loading="lazy"></figure>

Kasia otwiera **Produkty**. Sprawdza cenę, walutę i opis. Jeśli agent obiecał przy każdym przepisie zdjęcie, a w środku są tylko trzy zdjęcia, Kasia poprawia opis. Jeszcze [dodaje plik do produktu](/blog/pierwszy-produkt-z-podpowiedziami/) i dopiero wtedy włącza sprzedaż.

**2. Policz sprzedaż**

> Co sprzedało się najlepiej w ostatnich 7 dniach? Pokaż nazwę produktu, liczbę sprzedaży i kwotę. Niczego w sklepie nie zmieniaj.

Jeśli dziesięć osób kupiło zeszyt po 35 zł, masz 350 zł sprzedaży. Z tego raportu nie dowiesz się, ile Ci zostało po zwrotach ani ile zarobiłeś po odjęciu kosztów.

**3. Sprawdź, skąd przyszli klienci**

> Pokaż źródła zakupów z ostatnich 7 dni. Porównaj newsletter i Instagram. Osobno pokaż zakupy bez znanego źródła. Nie zgaduj.

Zanim wyślesz newsletter, [oznacz linki](/blog/skad-przychodza-kupujacy/). Jeśli w obu miejscach wkleisz ten sam adres, możesz się potem nie dowiedzieć, który link doprowadził do zakupu.

## Jak podłączyć agenta do Sellfa?

Klucz utworzysz po bezpłatnej rejestracji sklepu. Do wyboru uprawnień w panelu potrzebujesz [Pro za 59 $ jednorazowo](/#pricing). Bez Pro klucz z panelu daje pełny dostęp, także do zwrotów. Ustaw datę wygaśnięcia i zostaw w programie pytanie o zgodę przed każdą zmianą.

1. Otwórz **Klucze API** i kliknij **Utwórz klucz API**.
2. W polu **Nazwa klucza** wpisz „Szkice Kasi”. W Pro wybierz **Tylko produkty**.
3. Kliknij **Pokaż opcje zaawansowane** i ustaw pole **Data wygaśnięcia**.
4. Utwórz klucz i od razu go skopiuj. Zobaczysz go tylko raz.
5. Otwórz [instrukcję dla swojego programu](https://docs.sellf.app/pl/connect-ai-agent/). Wpisz klucz w prywatnych ustawieniach programu. Trzymaj go poza rozmową z agentem.

<figure><img src="/assets/blog/agent-ai-w-sklepie/pl/key.webp" alt="Klucz Szkice Kasi z wybranym zestawem Tylko produkty" width="1027" height="576" class="phone" loading="lazy"></figure>

## Na co dać agentowi zgodę?

| Zadanie | Zestaw w Pro | Kto klika na końcu? |
|---|---|---|
| Szkic | Tylko produkty | Ty włączasz sprzedaż |
| Wyniki tygodnia | Tylko odczyt | Agent pokazuje tabelę |
| Źródła zakupów | Tylko odczyt | Ty wybierasz, gdzie dać link |

**Tylko produkty** pozwala też publikować. Dlatego sprawdź, co zatwierdzasz. Po pracy możesz unieważnić klucz na tej samej liście. Do raportów zrób sobie drugi klucz.

## Czy inne sklepy też to mają?

Tak. [Kajabi](https://www.kajabi.com/pricing) też obsługuje MCP. [systeme.io](https://help.systeme.io/article/9489-how-to-use-systeme-ios-mcp) połączysz bezpośrednio z Claude i ChatGPT. Jeśli chcesz zostać w czacie w przeglądarce, tam będzie Ci łatwiej.
