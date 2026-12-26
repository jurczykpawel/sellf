# Sellf landing (sellf.app)

Static Astro site, Polish at `/`, English at `/en/`. Details and the post walkthrough: [README.md](README.md).

- Posts: `src/content/blog/<slug>.md` (Polish) and `en/<slug>.md`; films and pictures in `public/assets/blog/<slug>/`.
- Blog rules: `blog-validation.mjs`. Sitemap, RSS, llms.txt, share images and headers: `scripts/publishing.mjs`.
- Every text people will read goes through `/ghost` and the owner's approval; a post stays `draft: true` until then.

```sh
bun install --frozen-lockfile
bun run new:post -- <slug> "<search phrase>"
bun run check:blog
bun run lint && bun run typecheck
bun run test                  # builds first
bun run preview               # port 4404; keep it running for the two checks below
bun run test:browser          # through the shared browser slot
bun run test:consent          # needs the analytics build, see README
```
