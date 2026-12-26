// @vitest-environment happy-dom
/** Exported cells are text, also after a separator inside a value. */
import { afterEach, expect, it, vi } from 'vitest';
import { csvField } from '@/lib/csv/sanitize';
import { exportProductsToCsv } from '@/utils/csvExport';
import type { Product } from '@/types';

afterEach(() => { vi.restoreAllMocks(); });

it.each([
  ['Jan;=1+1', "Jan;'=1+1"], ['Jan; +1', "Jan; '+1"], ['a\t-1', "a\t'-1"], ['a\n@x', "a\n'@x"], ['a\r\n=x;=y', "a\r\n'=x;'=y"],
  [';=1', ";'=1"], ['=a;=b', "'=a;'=b"],
])('neutralises a formula after a separator in %j', (value, cell) => {
  expect(csvField(value)).toBe(`"${cell}"`);
});
it.each([['Kowalska-Nowak', 'Kowalska-Nowak'], ['+48 600 100 200', "'+48 600 100 200"], ['\t=cmd()', "'\t=cmd()"], ['a; b - c', 'a; b - c']])
('keeps %j as before', (value, cell) => { expect(csvField(value)).toBe(`"${cell}"`); });

it('exports products with every cell guarded and the same columns', async () => {
  let blob!: Blob;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(value => { blob = value as Blob; return 'blob:x'; });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  exportProductsToCsv([{ id: 'p1', name: '=1+1', slug: 's', description: 'say "hi";=2', price: 5, is_active: true,
    created_at: '2026-01-02T00:00:00Z', updated_at: null, icon: null }] as unknown as Product[]);
  expect(await blob.text()).toBe('"ID","Name","Slug","Description","Price","Status","Created","Updated","Icon"\n'
    + `"p1","'=1+1","s","say ""hi"";'=2","5","Active","2026-01-02","",""`);
});
