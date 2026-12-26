/** Languages and SEO rules of the blog; the build runs it first. */
import { fileURLToPath } from 'node:url';
import { blogProblems } from '../blog-validation.mjs';

const problems = blogProblems(fileURLToPath(new URL('../src/content/blog/', import.meta.url)));
if (problems.length) {
  console.error(`Blog nie spełnia zasad (${problems.length}):\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log('Blog: obie wersje językowe i zasady SEO w porządku.');
