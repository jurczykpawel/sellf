/** A theme file saved with a colour the editor no longer accepts is still read. */
import { expect, it, vi } from 'vitest';
const file = vi.hoisted(() => ({ text: '' }));
vi.mock('fs', async original => { const fs = await original<typeof import('fs')>(); return { ...fs, default: fs, promises: { ...fs.promises, readFile: async () => file.text } }; });
import { getActiveTheme } from '@/lib/actions/theme';

it('reads it', async () => {
  file.text = JSON.stringify({ name: 'Old', colors: { accent: 'red', 'accent-hover': 'red', 'accent-soft': 'red', 'bg-deep': 'black', 'text-heading': 'white' } });
  expect((await getActiveTheme())?.colors.accent).toBe('red');
});
