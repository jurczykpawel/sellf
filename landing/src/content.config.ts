/** One Markdown file = one post: src/content/blog/<slug>.md (Polish) and en/<slug>.md. SEO rules: blog-validation.mjs. */
import { existsSync } from 'node:fs';
import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const inPublic = z.string().refine((src) => existsSync(`public${src}`), 'Brak pliku w public/');
const blog = defineCollection({
  loader: glob({ pattern: ['*.md', 'en/*.md'], base: './src/content/blog' }),
  schema: z.strictObject({
    title: z.string().min(1),
    keyword: z.string().min(1),
    description: z.string().min(1),
    date: z.coerce.date().optional(),
    image: z.strictObject({ src: inPublic, alt: z.string().min(1) }).optional(),
    imageAlt: z.string().optional(),
    draft: z.boolean().optional(),
  }),
});
export const collections = { blog };
