/** What the vertical cut (`FILM=pion`) adds for social apps: captions of the spoken text and the closing card. */
import sharp from 'sharp';

export const pion = process.env.FILM === 'pion';
// Apps lay their own buttons over the top 250 px and the bottom 400 px of a 1080×1920 video.
const safe = { top: 250, bottom: 1520 };
const size = 58;
const leading = 76;
const font = "font-family=\"Helvetica Neue, Arial, sans-serif\" font-weight=\"700\" text-anchor=\"middle\"";
const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');

/** The words as one line or two even ones; nothing when they need more. */
function lines(text, width) {
  if (text.length <= width) return [text];
  const words = text.split(' ');
  const pairs = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')]);
  const longest = (pair) => Math.max(pair[0].length, pair[1].length);
  const best = pairs.sort((a, b) => longest(a) - longest(b))[0];
  return best && longest(best) <= width ? best : undefined;
}

/** A part too long for one piece is cut into two of a similar length, as often as it takes. */
function halve(text, width) {
  const fits = lines(text, width);
  if (fits) return [fits];
  const spaces = [...text.matchAll(/ /g)].map((m) => m.index);
  const middle = spaces.sort((a, b) => Math.abs(a - text.length / 2) - Math.abs(b - text.length / 2))[0];
  return [...halve(text.slice(0, middle), width), ...halve(text.slice(middle + 1), width)];
}

/** The spoken text in pieces of one or two lines, cut at punctuation; a sentence never shares a piece with the next one. */
export function pieces(text, width = 29) {
  return text.split(/(?<=[.?!:])\s+/).flatMap((sentence) => {
    const parts = [];
    for (const clause of sentence.split(/(?<=,)\s+/)) {
      if (parts.length && lines(`${parts.at(-1)} ${clause}`, width)) parts[parts.length - 1] += ` ${clause}`;
      else parts.push(clause);
    }
    return parts.flatMap((part) => halve(part, width));
  });
}

/** Captions of one scene: `at(seconds)` is the piece on screen, each one lasting in proportion to its length. */
export async function captions(text, { lead, spoken }) {
  const all = pieces(text);
  const length = (lines) => lines.join(' ').length;
  const total = all.reduce((sum, lines) => sum + length(lines), 0);
  let end = lead;
  const timed = [];
  for (const lines of all) {
    const height = lines.length * leading + 44;
    const rows = lines.map((line, i) => `<text x="480" y="${22 + size + i * leading}" font-size="${size}" fill="#f1f5f9" ${font}>${escape(line)}</text>`).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="${height}"><rect width="960" height="${height}" rx="28" fill="#0a1628" fill-opacity=".93" stroke="#38bdf8" stroke-width="3"/>${rows}</svg>`;
    end += (spoken * length(lines)) / total;
    timed.push({ id: lines.join(' '), end, height, input: await sharp(Buffer.from(svg)).png().toBuffer() });
  }
  return (seconds) => timed.find((piece) => seconds < piece.end) ?? timed.at(-1);
}

/** Where the piece goes: low in the safe field; above `target` (top and height in output pixels) when it would cover it, else at the top. */
export function place(piece, target) {
  const low = safe.bottom - piece.height;
  const covered = (top) => (target ? Math.max(0, Math.min(top + piece.height, target.y + target.h) - Math.max(top, target.y)) : 0);
  const above = covered(low) && target.y - piece.height - 24;
  return { input: piece.input, left: 60, top: !covered(low) ? low : above >= safe.top ? Math.round(above) : safe.top };
}

/** The closing card, as one raw frame. */
export const endCard = ({ width, height }) =>
  sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#0a1628"/><text x="50%" y="50%" font-size="150" fill="#f1f5f9" ${font}>sellf<tspan fill="#38bdf8">.app</tspan></text></svg>`))
    .removeAlpha()
    .raw()
    .toBuffer();
