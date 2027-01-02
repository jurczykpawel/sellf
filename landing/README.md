# Sellf landing

Independent Astro marketing site. Static HTML at `/` (Polski) and `/en/` (English), with reciprocal hreflang, canonical URLs, generated OG cards, sitemap and a real 404 page. No database, Stripe SDK or application server is needed.

```sh
cd landing
bun install --frozen-lockfile
bun run dev                 # http://127.0.0.1:4404
bun run typecheck
bun run lint
bun run build
bun run test
bun run preview             # built artifact, including Pages headers
```

Node 22.18+ is required for the test runner's TypeScript support. Use Bun 1.3.14 for the lockfile. The build output is `landing/dist/`. Run commands from this directory independently of the admin panel.

The copy in `src/messages/{pl,en}.json` originated in the application's `/about` route. The components now render without React hydration. Screenshots come from `admin-panel/public/screenshots/` and are optimized to responsive AVIF/WebP at build time. The fee calculator works locally. Checkout, login wall and subscription flows are explicitly marked static previews; the live demo is at `https://demo.sellf.app`. Deployment links go to the maintained documentation. Pro pricing links to the current offer.

## Adding a blog post

One post is two files with the same name: `src/content/blog/<slug>.md` (Polish) and `src/content/blog/en/<slug>.md` (English). The file name is the address: `/blog/<slug>/` and `/en/blog/<slug>/`.

1. `bun run new:post -- maile-przed-premiera "maile przed premierą"` creates both files as drafts. The second argument is the phrase buyers search for; put its English form in `keyword` of the English file.
2. Fill in the front matter of both files:
   - `title` (with the added ` · Sellf`: 50–58 characters), `description` (140–155), `keyword`;
   - `date` (Polish file, `YYYY-MM-DD`); add `updated` after a later change, so the sitemap and feed say so;
   - `topic`: one of the categories below, the same in both files (`new:post` writes `funnels`; change it);
   - `cover`: `product`, `price`, `field` (optional), `button`, `result`. The cover and the share image are drawn from these texts, so keep them short. No graphics needed;
   - `filmEnd` (optional), for this post only: `title` and `cta` reword the sign-up form after the film; `url` (with `title`, `cta`) shows a button instead, e.g. `url: https://demo.sellf.app`. The shared texts are `film` and `form` in `src/blog.ts`.
3. Write the text in Markdown: a first paragraph of 2–3 sentences and at most 60 words, at least 300 words, two `##` headings, the phrase in the first 40 words and in a heading that is the buyer’s question, and one link to the offer (`/#pricing`, `/#features`; in English `/en/#…`).
4. Pictures and films go to `public/assets/blog/<slug>/`. A picture needs alt text. A film uses the self-hosted player; copy the `<figure class="film">` block of an existing post and give it a `poster`. Its look and labels come from `BlogPost.astro`, the same for every film.
5. Preview the draft: `bun run build:drafts && bun run preview:drafts`, then open `http://127.0.0.1:4404/blog/`. `bun run dev` shows drafts too.
6. Publish: remove `draft: true` from **both** files in the same change. Run `bun run build && bun run preview` to see the result.

`bun run check:blog` (`build` and `build:drafts` run it first) holds drafts to the same rules as ready posts. It stops on a missing language version, a missing or wrong field, length limits, a title, description or phrase used by another post, a link to a place the site does not have and a published post linking a draft. Each message names the file to open. `bun run dev` does not check, so write there.

After the build `scripts/publishing.mjs` reads every post page without JavaScript and fails on a missing `h1`, canonical, hreflang, `BlogPosting`, `BreadcrumbList`, `VideoObject` (posts with a film), visible author and date or `robots` value, on a published post absent from the sitemap, RSS or `llms.txt`, on a category page without its `h1`, canonical, hreflang, breadcrumbs, post links or sitemap entry, and on a `robots.txt` that shuts out search and answer bots.

Publishing adds the post to the sitemap, to `/blog/rss.xml` or `/en/blog/rss.xml`, to `llms.txt`, and draws its 1200×630 share image (`dist/og/blog/<slug>-<lang>.png`). Drafts appear in none of these, and their films and pictures stay out of `dist`.

## Sign-up form after a film

Set both build variables and every film ends with an e-mail form instead of the demo button: `PUBLIC_LEADS_SHOP_URL` (the Sellf shop, HTTPS) and `PUBLIC_LEADS_PRODUCT` (slug of a free product with embed enabled). The build lets the page call only that shop. In the shop, add `https://sellf.app` to the embed origins and give the product the consent version `1` and the two consent texts of `form.consent` in `src/blog.ts`, word for word.

## Categories

`topics` in `blog-validation.mjs` holds the seven categories: `selling`, `funnels`, `payments`, `access`, `integrations`, `comparisons` and `news`. Each has its own page at `/blog/kategoria/<slug>/` and `/en/blog/kategoria/<slug>/` (the same slug in both languages), linked from the blog, from every card and from the breadcrumbs of a post. A category gets its page and its links with its first published post; the sitemap follows.

- A new comparison also goes into one group of `comparisonGroups` in the same file: the groups are the headings of its page, and `check:blog` stops on a comparison outside them.
- A new category is one `category(…)` entry in `topics`: slug, names, and per language a title (50–58 characters with „ · Sellf”), a lead of 2–3 sentences saying which questions the posts answer, and a description of 140–155 characters. A test holds the lengths; the texts need the owner's approval like a post.

## From a feature to a post

1. Pick a feature that answers a buyer's question ("how do I sell X"). One post, one question; the file name is the Polish search phrase. Two questions make two posts that link to each other where the reader asks the next one, as `jak-zwiekszyc-wartosc-zamowienia` (a second product before payment) and `oferta-po-zakupie` (an offer right after it) do.
2. Check the behaviour on `main` in `../admin-panel/src/` and `../docs-site/src/content/docs/`. Note `file:line` for every claim about Sellf.
3. Check the licence in `../admin-panel/src/lib/license/features.ts`. State a Registered or Pro requirement before the first step that needs it.
4. Copy panel labels exactly from `../admin-panel/src/messages/{pl,en}.json`, and confirm a component renders the control. Set labels in bold, so the steps can be scanned.
5. Structure, 450–800 words:
   - first paragraph: the answer to the buyer's question, with the keyword;
   - one person, one product, amounts with the arithmetic shown, called an example (never a customer result);
   - numbered panel steps, then what the buyer sees, then what to watch out for (cron, currency, consent);
   - a link to the offer (`/#feature-…`, `/#pricing`).
6. English is a full text for a seller outside Poland: amounts in `$`, same headings and links.
7. Language gate: run every Polish text through `/ghost` and its `harness.md`. No em dashes.
8. Commands: `bun run new:post -- <slug> "<phrase>"`, write with `bun run dev`, then `bun run lint && bun run typecheck && bun run test`
   and `bun run build:drafts`. Drafts are checked like ready posts.
9. Search and AI answers. The build measures the lengths, the question heading and the page data; check by hand:
   - the first paragraph really answers the buyer's question and reads well on its own;
   - the question heading is how buyers ask: type the phrase into a search engine and its suggestions in each
     language (Polish: "lista mailingowa"); after a later change of substance set `updated`.
10. Keep `draft: true` in both files until the owner approves.

### Film and pictures of a post

Order: scenario → recording → pictures in the text. Write `tutorials/<slug>.mjs` (sample data, then per step: what to click, the sentence in PL and EN, optionally `shot` with alt texts), then:

```sh
GEMINI_API_KEY=… bun run tutorial -- <slug> [pl|en]   # e.g. oferta-po-zakupie
```

The voice model allows 100 sentences a day; `TTS_MODEL=gemini-3.8-flash-tts` takes over when they are used up.

It starts a throwaway Supabase stack (`sellf-film`) and the panel from `../admin-panel`, and writes `film-<lang>.mp4`, its poster and `<lang>/*.webp` to `public/assets/blog/<slug>/`, then prints the `<img>` tags. The two `.mp4` files are ignored by git, so they do not grow the public history: deploy from a folder that has them. Needs Docker, ffmpeg, `bun install` in both folders and Stripe test keys in `admin-panel/.env.local`; the webhook film also needs `cloudflared`.

## Optional analytics

Defaults: disabled, no external analytics requests, no consent banner. Copy `.env.example` to `.env` and set build-time variables only after choosing the landing's measurement accounts. Preview hosts and localhost cannot send events even when configured. Umami is the primary optional tool; GTM is separately optional and requires marketing consent. No identifiers are embedded in source.

- `PUBLIC_ANALYTICS_ENABLED=true` explicitly enables configuration.
- `PUBLIC_UMAMI_WEBSITE_ID` and `PUBLIC_UMAMI_SCRIPT_URL` enable Umami together (HTTPS).
- `PUBLIC_GTM_ID` enables a GTM container.
- `ANALYTICS_EXTRA_ORIGINS` lists additional HTTPS origins required by that container, separated by spaces, for the generated CSP. Do not add a wildcard.

Umami sets no cookies, so on `sellf.app` it counts visits from the first page view, without a banner (house rule for all our sites). The consent dialog appears only with `PUBLIC_GTM_ID`, and GTM never loads before consent. Reject and accept have equal prominence. Visitors can save granular choices, reopen settings, or withdraw consent. The choice is kept in local storage for 180 days. CTA and section events carry a shared `event_id` across Umami/GTM. Configure server-side deduplication in the chosen container. Withdrawal reloads the page and clears common first-party measurement cookies. Complete provider/retention disclosures in the privacy pages before enabling a real container; container tags and server-side destinations require separate verification.

## Verification

`bun run test` checks the built PL/EN documents, local assets, anchor targets, metadata, fee examples and publishing files. Browser checks use installed Chrome and WebKit. On a shared machine, acquire the coordinator's browser slot before running them:

```sh
bun run preview
bun run test:browser
```

Artifacts, screenshots and recordings go to ignored `artifacts/`. Analytics tests use a separate build and local fixtures; all requests to the simulated site and trackers are intercepted, with no remote traffic:

```sh
PUBLIC_ANALYTICS_ENABLED=true PUBLIC_UMAMI_WEBSITE_ID=00000000-0000-0000-0000-000000000000 PUBLIC_UMAMI_SCRIPT_URL=https://metrics.example.test/script.js PUBLIC_GTM_ID=GTM-TEST bunx astro build --outDir artifacts/analytics-dist
PUBLIC_ANALYTICS_ENABLED=true PUBLIC_UMAMI_WEBSITE_ID=00000000-0000-0000-0000-000000000000 PUBLIC_UMAMI_SCRIPT_URL=https://metrics.example.test/script.js PUBLIC_GTM_ID=GTM-TEST PUBLISH_DIR=../artifacts/analytics-dist/ node scripts/publishing.mjs
# the same two commands without PUBLIC_GTM_ID, into artifacts/umami-dist
bun run test:consent
```

## Future hosting

Cloudflare Pages: root directory `landing`, install `bun install --frozen-lockfile`, build `bun run build`, output `dist`. The generated `_headers` sets CSP, HSTS, framing restrictions, content-type/referrer/permissions policies and immutable caching for fingerprinted assets. Pages preview hosts receive `noindex`; `X-Sellf-Build` uses `CF_PAGES_COMMIT_SHA`. Plain local preview defaults to `local`. `functions/assets/blog/[[path]].js` answers byte ranges for films, which Pages does not do; without it Chrome cannot seek. Deploy from `landing/` so that Pages picks it up. It counts towards the free 100,000 function requests a day.

This change does not deploy the site, change DNS, add redirects or remove the application's `/about` route. Domain cutover and old-URL redirects must be coordinated separately. Do not enable a general redirect from `demo.sellf.app/` to this site: the demo CTA must still open the application.

The current demo-mode root redirects to `/about` in the application. Change that entry to an application route before redirecting the old demo `/about` URL during cutover, or the demo CTA will return to the marketing site.

The local HTTP preview excludes the HTTPS-upgrade directive from its response headers: it has no local TLS endpoint. All other generated policies remain active. The generated Pages `_headers` retains `upgrade-insecure-requests` for the HTTPS deployment.
