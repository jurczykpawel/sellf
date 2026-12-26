/** One Markdown file = one post: src/content/blog/<slug>.md (Polish) and en/<slug>.md. SEO rules: blog-validation.mjs. */
import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';
import { topics } from '../blog-validation.mjs';

const text = z.string().min(1);
const blog = defineCollection({
  loader: glob({ pattern: ['*.md', 'en/*.md'], base: './src/content/blog' }),
  schema: z.strictObject({
    title: text,
    keyword: text,
    description: text,
    date: z.coerce.date().optional(),
    updated: z.coerce.date().optional(),
    topic: z.enum(Object.keys(topics) as (keyof typeof topics)[]),
    cover: z.strictObject({ product: text, price: text, field: text.optional(), button: text, result: text }),
    /** What ends the film: `title` and `cta` reword the sign-up form, `url` puts a button there instead. */
    filmEnd: z.strictObject({ title: text.optional(), cta: text.optional(), url: z.url({ protocol: /^https$/ }).optional() }).optional(),
    draft: z.boolean().optional(),
  }),
});
export const collections = { blog };
