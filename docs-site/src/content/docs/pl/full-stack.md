---
title: "Aktualizacja Sellf z własnym Supabase i Dockerem"
description: "Jak zmienić obraz Sellf w instalacji full-stack."
---

[Pełna instrukcja instalacji po angielsku](/full-stack/)

## Aktualizacja Sellf

Zrób kopię bazy i zastosuj migracje z docelowego wydania poleceniem `bunx supabase db push --db-url ...`. Kontener nie uruchamia migracji automatycznie.

Jeśli w `.env` jest `SELLF_IMAGE`, w katalogu wydania `v<wersja>` uruchom `scripts/verify-image.sh <wersja>` i zastąp starą linię `SELLF_IMAGE` wypisaną linią. Tylko bez `SELLF_IMAGE` ustaw `SELLF_VERSION=<wersja>`. W katalogu z `docker-compose.yml` sprawdź, czy `docker compose config --images` pokazuje nowy adres obrazu. Następnie uruchom `docker compose pull sellf` i `docker compose up -d --force-recreate sellf`.
