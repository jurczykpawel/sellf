import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pcmOf } from '../scripts/tutorial/film.mjs';

const chunk = (id, body) => {
  const head = Buffer.alloc(8);
  head.write(id, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body, Buffer.alloc(body.length % 2)]);
};
const wav = (...chunks) => Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE', 'latin1'), ...chunks]);
const voice = Buffer.from([1, 2, 3, 4]);

test('the voice ends where the WAV data chunk ends, so a signature after it is not played as noise', () => {
  assert.deepEqual(pcmOf(wav(chunk('fmt ', Buffer.alloc(16)), chunk('data', voice), chunk('C2PA', Buffer.alloc(50, 7)))), voice);
});

test('a chunk before the voice may contain the word data', () => {
  assert.deepEqual(pcmOf(wav(chunk('LIST', Buffer.from('odd data')), chunk('data', voice))), voice);
});

test('plain PCM is kept as it is', () => {
  assert.deepEqual(pcmOf(voice), voice);
});
