---
title: "Płatny serwer Discord. Jak zarabiać w Polsce?"
keyword: "płatny serwer Discord"
description: "Jak prowadzić płatny serwer Discord z Polski? Ustaw 39 zł miesięcznie za klub książki, pokaż zaproszenie po zakupie i sprawdź, komu nadać rolę na serwerze."
date: 2026-12-26
topic: integrations
cover:
  product: "Klub książki"
  price: "39 zł / mc"
  button: "Dołączam"
  result: "Zaproszenie"
draft: true
---

Płatny serwer Discord możesz prowadzić z Polski, jeśli sprzedajesz dostęp na własnej stronie i pokazujesz zaproszenie po zapłacie. Wbudowane subskrypcje Discorda są dostępne tylko dla właścicieli serwerów z USA.

<figure class="film">
<player-stack src="/assets/blog/platny-serwer-discord/film-pl.mp4" poster="/assets/blog/platny-serwer-discord/film-pl.webp" title="Płatny serwer Discord z Polski. Jak pobierać opłaty?"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/platny-serwer-discord/film-pl.webp" src="/assets/blog/platny-serwer-discord/film-pl.mp4"></video></noscript>
<figcaption>Od edycji produktu po zaproszenie, które czytelniczka widzi po zakupie. Dane są wymyślone.</figcaption>
</figure>

## Czy Discord ma własne płatności?

Tak. Żeby włączyć [subskrypcje serwera](https://creator-support.discord.com/hc/en-us/articles/10424143128343-Creator-Revenue-FAQ), musisz mieszkać w USA, mieć tam konto bankowe i amerykański dokument tożsamości. Samo konto w dolarach Ci nie wystarczy.

Z każdych 10 dolarów dla Ciebie jest 9, a dla Discorda 1, jeszcze przed innymi opłatami. Przy zakupie w aplikacji na iOS dochodzi 30% dla Apple. Sprawdź [zasady podziału wpłat](https://creator-support.discord.com/hc/en-us/articles/10423011974551-Server-Shop-For-Server-Owners-and-Admins).

## Jak ustawić płatny serwer Discord za 39 zł miesięcznie?

Załóżmy, że Kasia prowadzi klub książki. Co miesiąc czytelnicy głosują, co czytać, a w ostatni czwartek spotykają się na Discordzie. Przy 30 osobach po 39 zł Kasia zbiera 1170 zł miesięcznie przed opłatami i podatkami.

1. W Sellfie dodaje produkt „Klub książki” i wybiera **Abonament**. W polu **Cena cykliczna** wpisuje 39 zł. Jako **Okres rozliczeniowy** wybiera **Miesiąc**. Tu znajdziesz [ustawienia abonamentu krok po kroku](/blog/sprzedaz-abonamentu/).
2. Na Discordzie tworzy [zaproszenie](https://support.discord.com/hc/en-us/articles/208866998-Invites-101). Ustala, jak długo link ma działać i ile osób może go użyć. Jeśli ustawi limit 30 wejść, przed zapisem kolejnej osoby musi sprawdzić, czy link jeszcze działa.
3. W sekcji **Co dostaje klient** klika **Dodaj element treści** i wybiera **Tekst (Markdown)**. Wkleja zaproszenie i pisze, do kogo odezwać się po wejściu. W publicznym opisie podaje tylko termin spotkania i zasady klubu.
4. Robi próbny zakup na inny adres. Sprawdza na telefonie, czy przed zapłatą widać cenę, a po płatności kartą i potwierdzeniu adresu da się otworzyć zaproszenie.

<figure><img src="/assets/blog/platny-serwer-discord/pl/krok-1.webp" alt="Treść zaproszenia i jej podgląd w panelu Kasi" width="826" height="766" loading="lazy" class="phone"></figure>

<figure><img src="/assets/blog/platny-serwer-discord/pl/krok-2.webp" alt="Klub książki na telefonie z ceną 39 zł miesięcznie" width="1056" height="1397" loading="lazy" class="phone"></figure>

<figure><img src="/assets/blog/platny-serwer-discord/pl/krok-3.webp" alt="Zaproszenie na Discorda i instrukcja dla czytelniczki po zakupie" width="917" height="451" loading="lazy" class="phone"></figure>

Sellf pokazuje tę treść tylko kupującym z aktywnym dostępem. Kiedy abonament się kończy, Sellf zamyka dostęp w sklepie, a rolę na Discordzie zdejmujesz Ty albo Twój automat.

## Jak wpuścić tylko tych, którzy zapłacili?

Co jeśli czytelniczka prześle zaproszenie koleżance? Obie mogą wejść na serwer, bo link jest wspólny. Dlatego Kasia pokazuje nowym osobom tylko kanał **#powitanie**. Głosowanie i rozmowy o książce widzą osoby z rolą **Czytelnik**.

Kasia prosi czytelniczkę, żeby z adresu użytego przy zakupie wysłała jej swój nick z Discorda. Dzięki temu nikt nie podaje maila na publicznym kanale. Kasia sprawdza zakup, nadaje rolę i zapisuje nick przy adresie. Za miesiąc będzie wiedziała, komu ją zdjąć.

## Co zrobić, gdy ktoś przestanie płacić?

W poniedziałek czytelniczka klika **Anuluj subskrypcję** w **Moich zakupach**. Zapłaciła do piątku, więc w czwartek nadal może przyjść na spotkanie. Kasia raz w tygodniu sprawdza, kto zrezygnował, i zapisuje sobie, kiedy zdjąć rolę. Czeka do końca opłaconego okresu.

Chcesz to robić automatycznie? Z darmową licencją Registered otwórz **Integracje Webhook**, kliknij **Dodaj Endpoint** i wybierz **Subskrypcja anulowana**. Po zakończeniu subskrypcji Twoje narzędzie, np. n8n, może [odebrać wiadomość z Sellfa](https://docs.sellf.app/pl/webhooks/) i zdjąć rolę, jeśli wie, które konto na Discordzie należy do kupującego.

## Kiedy lepszy będzie Patreon albo Whop?

Gdy co miesiąc zmienia Ci się kilkadziesiąt osób, ręczne sprawdzanie adresów może zająć więcej czasu niż przygotowanie spotkania. [Patreon](https://support.patreon.com/hc/en-us/articles/213552323-Setting-up-Discord-for-your-members) sam przydziela role według poziomu członkostwa. W [Whop](https://docs.whop.com/memberships-and-access/access-discord-server/access-a-discord-server) czytelnik łączy konto Discord i wchodzi na serwer przez swoje członkostwo.

Porównaj [koszty Patreona](/blog/alternatywa-dla-patreon/) i [opłaty Whop](/blog/alternatywa-dla-whop/) albo zobacz, [jak działają abonamenty w Sellfie](/#feature-subscriptions).
