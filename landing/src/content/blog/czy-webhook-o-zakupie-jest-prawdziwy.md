---
title: "Podpis webhooka: jak sprawdzić zakup ze sklepu"
keyword: "podpis webhooka jak sprawdzić"
description: "Podpis webhooka: jak sprawdzić, że informacja o zakupie przyszła ze sklepu. Cztery pytania do programisty i krótki przykład kodu do sprawdzenia."
date: 2026-12-30
topic: integrations
draft: true
cover:
  product: "Degustacja serów"
  price: "89 zł"
  button: "Kup bilet"
  result: "Na liście tylko kupujący"
---

Podpis webhooka to sposób, w jaki sklep dowodzi Twojemu systemowi, że wiadomość o zakupie przyszła od niego. Jak sprawdzić go u siebie? System porównuje podpis z sekretem, który znasz tylko Ty i on, a wiadomość bez dobrego podpisu odrzuca.

<figure class="film">
<player-stack src="/assets/blog/czy-webhook-o-zakupie-jest-prawdziwy/film-pl.mp4" poster="/assets/blog/czy-webhook-o-zakupie-jest-prawdziwy/film-pl.webp" title="Czy to prawdziwy zakup?"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/czy-webhook-o-zakupie-jest-prawdziwy/film-pl.webp" src="/assets/blog/czy-webhook-o-zakupie-jest-prawdziwy/film-pl.mp4"></video></noscript>
<figcaption>Przykład na wymyślonych danych. Lista gości to mały serwer napisany na potrzeby filmu.</figcaption>
</figure>

## Jak sprawdzić podpis webhooka?

Webhook to wiadomość, którą sklep sam wysyła po zakupie na adres Twojego systemu. To przykład: Olek sprzedaje bilety na degustacje serów po 89 zł, a jego lista gości dopisuje każdego kupującego. Bez sprawdzania ktoś, kto pozna adres, mógłby wysłać zmyślony zakup i dopisać się za darmo.

1. Otwórz **Integracje Webhook** i kliknij **Dodaj Endpoint**.
2. Wpisz adres swojej listy i zaznacz **Zakup zakończony**.

   <figure><img src="/assets/blog/czy-webhook-o-zakupie-jest-prawdziwy/pl/endpoint.webp" alt="Nowy webhook z adresem listy gości i zdarzeniem Zakup zakończony" width="931" height="480" loading="lazy" class="phone"></figure>

3. Po utworzeniu skopiuj **Sekret Podpisu** i przekaż go programiście. W całości widzisz go tylko raz.
4. Kliknij **Wyślij Test**, żeby zobaczyć, czy system przyjmuje wiadomość.

Webhooki działają po [darmowej rejestracji sklepu](/#pricing). Po zakupie biletu osoba pojawia się na liście:

<figure><img src="/assets/blog/czy-webhook-o-zakupie-jest-prawdziwy/pl/lista.webp" alt="Lista gości z dopisaną kupującą po zakupie biletu" width="931" height="480" loading="lazy" class="phone"></figure>

A tu ktoś wysłał na ten sam adres zmyśloną wiadomość o zakupie:

<figure><img src="/assets/blog/czy-webhook-o-zakupie-jest-prawdziwy/pl/odrzucone.webp" alt="Lista gości z wpisem odrzucone: zły podpis" width="931" height="480" loading="lazy" class="phone"></figure>

## O co zapytać programistę?

- **Czy sprawdzasz podpis na oryginalnej treści?** Po to, żeby nikt nie zmienił kwoty ani adresu w drodze.
- **Czy odrzucasz stare wiadomości?** W podpisie jest czas wysłania, więc przechwyconej wiadomości nie da się użyć po pięciu minutach.
- **Czy ta sama wiadomość drugi raz nic nie dopisze?** Sklep może wysłać ją ponownie, a każda ma swój numer dostawy. Na liście ma zostać jedna osoba, nie dwie.
- **Gdzie trzymasz sekret?** Na serwerze, a nie w kodzie strony ani na czacie.

Jeśli sekret trafi w obce ręce, w edycji webhooka wybierz **Wygeneruj nowy sekret**. Stary przestaje działać od razu, więc nowy wklej programiście w tej samej chwili.

## Jak to wygląda w kodzie?

Ten kawałek jest dla programisty. Nagłówek `X-Sellf-Signature` ma postać `t=<sekundy>,v1=<HMAC-SHA256>`, a podpisany jest tekst `<t>.<oryginalna treść>`. Numer dostawy jest w nagłówku `X-Sellf-Delivery-Id` i w polu `id`.

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function isFromShop(rawBody, header, secret) {
  const [t, v1] = [/t=(\d+)/, /v1=([0-9a-f]+)/].map((part) => String(header).match(part)?.[1]);
  if (!t || !v1 || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
  const given = Buffer.from(v1, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
```

Gotowy przykład i reszta zasad są w [dokumentacji webhooków](https://docs.sellf.app/pl/webhooks/).

## Co, gdy nie masz programisty?

Zaimportuj w n8n gotowy szablon [sellf-webhooks-handler](https://github.com/jurczykpawel/sellf/blob/main/n8n/sellf-webhooks-handler-PL.json). Sprawdza podpis, odrzuca wiadomości starsze niż pięć minut i pomija powtórki. W n8n trzeba włączyć jedną opcję, opisuje ją [instrukcja szablonów](https://github.com/jurczykpawel/sellf/tree/main/n8n#shared-setup).

Do czego przydają się wiadomości o zakupie, pokazuje wpis o [dopisywaniu klienta do listy mailingowej po zakupie](/blog/po-zakupie-klient-na-liscie-mailowej/). Gdy programista ma też czytać dane ze sklepu, zacznij od [klucza API dla programisty](/blog/dostep-dla-programisty-bez-hasla/). O kluczu dla programu AI jest wpis o [agencie AI w sklepie](/blog/agent-ai-w-sklepie/). Więcej o tym, co sklep potrafi, znajdziesz na [liście funkcji](/#features).
