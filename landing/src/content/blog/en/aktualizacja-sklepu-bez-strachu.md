---
title: "Update a self-hosted store without losing data"
keyword: "update a self-hosted store"
description: "How to update a self-hosted store: click Upgrade now and your orders and customers stay. See what to do before the click and what to check after it."
topic: selling
draft: true
cover:
  product: "Woodworking course"
  price: "$59"
  button: "Upgrade now"
  result: "Customers stay"
---

To update a self-hosted store in Sellf, you usually click one button, **Upgrade now**: orders and customers stay, and if the new version will not start, the old one comes back. The button works on a ready PM2 install, such as one from StackPilot; other setups show instructions.

<figure class="film">
<player-stack src="/assets/blog/aktualizacja-sklepu-bez-strachu/film-en.mp4" poster="/assets/blog/aktualizacja-sklepu-bez-strachu/film-en.webp" title="A new version in the panel and a free test sign-up"></player-stack>
<noscript><video controls preload="none" poster="/assets/blog/aktualizacja-sklepu-bez-strachu/film-en.webp" src="/assets/blog/aktualizacja-sklepu-bez-strachu/film-en.mp4"></video></noscript>
<figcaption>Tom sees the notice, then checks the version and tries a free sign-up after the update. Version numbers and data are examples; the update itself is not filmed.</figcaption>
</figure>

## How do you update a self-hosted store and keep your data?

Tom sells a woodworking course and has no admin. The shop runs on his server, so he does the clicking. Example: a window about the new version shows up in the panel, with **Upgrade now** and **Remind me later**. He sees the same under **Settings → System**.

<figure><img src="/assets/blog/aktualizacja-sklepu-bez-strachu/en/nowa-wersja.webp" alt="New version window with a backup warning and the Upgrade now button" width="1229" height="528" loading="lazy"></figure>

After the click, the new version first starts on trial, and the shop is down for a moment. If the trial fails, the old version returns and the database is untouched. Stripe will resend payment notices. Database changes go in completely or not at all.

From version 2026.12.7, before it changes the database, the updater saves a copy on your server, in the `.database-backups` folder inside the shop directory, and keeps the last two. If it cannot make one, it says so at the end, so a copy of your own still helps. The copy holds customer data, so limit access to it.

In the rare case where the shop cannot tell whether the database changed, it stays on the maintenance page. The panel then points to the update log on the server; show it to whoever helps you with the server.

## What should you do before the click?

1. Pick a quiet hour, outside a campaign.
2. Make your own database copy. It takes a moment and you sleep better. Not sure how? Ask whoever set up your server.
3. Note your current version under **Settings → System**.
4. If you added your own files to `public/`, keep them at hand.

On version 2026.10.6 or older there is an extra step first, described in the [update guide](https://docs.sellf.app/ui-upgrades/).

## And after the update?

1. Check the version under **Settings → System**.

<figure><img src="/assets/blog/aktualizacja-sklepu-bez-strachu/en/wersja-po.webp" alt="Settings, System tab with the current version and a note that it is the latest" width="1440" height="435" loading="lazy"></figure>

2. Try a free sign-up, or a full test purchase as in [test a purchase before launch](/en/blog/test-zakupu-przed-startem/).

<figure><img src="/assets/blog/aktualizacja-sklepu-bez-strachu/en/probny-zapis.webp" alt="A test sign-up for a free lesson with a note that the magic link was sent" width="936" height="994" loading="lazy" class="phone"></figure>

3. Add your own `public/` files again. The previous folder stays in `.backup/public` until the next update.
4. If you use hosted Supabase, upload the new email templates when the release guide asks you to.

If you want to go back, only the program goes back. Database changes stay, and restoring the copy removes orders placed after it was made, so do that only if the old version cannot work with the new database.

## What do you do on other setups?

| How you run the shop | What you do |
|---|---|
| Ready PM2 install, e.g. from StackPilot | **Upgrade now** in the panel |
| From source, PM2 or systemd | New program version and a restart |
| Docker, Compose, Coolify | New image and a new container |
| Vercel, Netlify | A new deployment |

Outside the first row you update the database first, then the program. The order and commands are in the [update guide](https://docs.sellf.app/ui-upgrades/), and you make the database copy yourself.

See what the latest release brought in the [post on 2026.12.7](/en/blog/co-nowego-2026-12-7/), and the cost of Sellf on the [pricing](/en/#pricing) section.
