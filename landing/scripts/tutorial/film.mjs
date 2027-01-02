/** Voice (Gemini TTS) and picture: the camera follows the cursor, every step lasts as long as its sentence. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { captions, endCard, pion, place } from './pion.mjs';
import { scale, viewport } from './record.mjs';

// Each model has its own daily limit; TTS_MODEL picks another one when the default's is used up.
const model = process.env.TTS_MODEL ?? 'gemini-3.1-flash-tts-preview';
const voice = 'Charon';
const rate = 24000;
const fps = 25;
const out = pion ? { width: 1080, height: 1920 } : { width: 1280, height: 720 };
const ratio = out.width / out.height;
const direction = (language) => `AUDIO PROFILE
A warm, confident narrator of short product tutorials, speaking ${language}.
SCENE
Showing a friend across a desk how to set up their online shop.
DIRECTOR'S NOTES
Calm, brisk conversational pace, about 170 words per minute. Read amounts and button names clearly.`;
// Gemini 3.8 reads the whole text aloud, so its direction goes beside the transcript.
const style = 'warm, confident narrator of a short product tutorial, calm brisk pace';
const partOf = (text, prompt) => (model.startsWith('gemini-3.8') ? { text, speech_metadata: { style } } : { text: prompt });
const languages = { pl: 'native neutral Polish', en: 'clear natural English' };
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** Some models answer with a WAV file. The voice is its `data` chunk only: Gemini signs the file in a chunk after it. */
export function pcmOf(audio) {
  if (audio.toString('latin1', 0, 4) !== 'RIFF') return audio;
  for (let at = 12; at + 8 <= audio.length; ) {
    const size = audio.readUInt32LE(at + 4);
    if (audio.toString('latin1', at, at + 4) === 'data') return audio.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size % 2);
  }
  throw new Error('The WAV file has no data chunk');
}

/** One sentence as 16-bit mono PCM; the same text is read once and reused. */
export async function speak(text, locale, cacheDir) {
  const prompt = `${direction(languages[locale])}\nOnly the TRANSCRIPT is spoken.\nTRANSCRIPT:\n${text}`;
  const file = `${cacheDir}/${createHash('sha256').update(`${model}|${voice}|${prompt}`).digest('hex').slice(0, 24)}`;
  if (existsSync(`${file}.pcm`)) return { pcm: readFileSync(`${file}.pcm`), usage: JSON.parse(readFileSync(`${file}.json`)) };
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('Set GEMINI_API_KEY for the voice (https://aistudio.google.com/apikey)');
  mkdirSync(cacheDir, { recursive: true });
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ parts: [partOf(text, prompt)] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
      }),
      signal: AbortSignal.timeout(180_000),
    });
    const body = response.ok ? await response.json() : null;
    const data = body?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (data) {
      const pcm = pcmOf(Buffer.from(data, 'base64'));
      writeFileSync(`${file}.pcm`, pcm);
      writeFileSync(`${file}.json`, JSON.stringify(body.usageMetadata));
      return { pcm, usage: body.usageMetadata };
    }
    if (attempt === 6) throw new Error(`Gemini returned no audio (HTTP ${response.status})`);
    await pause(attempt * 15_000);
  }
}

const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const between = (a, b, t) => a + (b - a) * ease(Math.min(1, Math.max(0, t)));
const wide = { x: 0, y: 0, w: viewport.width };

/** A window of the film's proportions around an element, narrow enough to be read on a phone. */
function frameOf(box) {
  if (!box) return wide;
  const w = Math.min(viewport.width, Math.max(500, box.width * 1.1, box.height * 1.3 * ratio));
  const h = w / ratio;
  const clamp = (v, max) => Math.min(max, Math.max(0, v));
  return { x: clamp(box.x + box.width / 2 - w / 2, viewport.width - w), y: clamp(box.y + box.height / 2 - h / 2, viewport.height - h), w };
}

const arrow = (size) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24"><path d="M3 2l7 19 2.6-7.6L20 11z" fill="#fff" stroke="#0a1628" stroke-width="1.6"/></svg>`,
  );
const ring = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="76" height="76"><circle cx="38" cy="38" r="32" fill="#38bdf8" fill-opacity=".3" stroke="#0284c7" stroke-width="4"/></svg>',
);
const raw = { width: viewport.width * scale, height: viewport.height * scale, channels: 3 };

function renderer() {
  let lastKey;
  let last;
  const ids = new WeakMap();
  let next = 0;
  return async ({ image, camera, cursor, clicked, caption }) => {
    if (!ids.has(image)) ids.set(image, next++);
    const c = [camera.x, camera.y, camera.w].map((v) => Math.round(v * scale));
    const zoom = out.width / camera.w;
    const at = cursor && [Math.round((cursor.x - camera.x) * zoom), Math.round((cursor.y - camera.y) * zoom)];
    const key = `${ids.get(image)}|${c}|${at}|${clicked}|${caption?.id}|${caption?.target?.y}`;
    if (key === lastKey) return last;
    const width = Math.min(c[2], raw.width - c[0]);
    const height = Math.min(Math.round(c[2] / ratio), raw.height - c[1]);
    const layers = [];
    const inside = at && at[0] >= 0 && at[1] >= 0 && at[0] < out.width - 44 && at[1] < out.height - 44;
    if (inside && clicked && at[0] >= 38 && at[1] >= 38) layers.push({ input: ring, left: at[0] - 38, top: at[1] - 38 });
    if (inside) layers.push({ input: arrow(44), left: at[0], top: at[1] });
    if (caption) layers.push(place(caption, caption.target));
    let picture = sharp(image, { raw }).extract({ left: c[0], top: c[1], width, height }).resize(out.width, out.height);
    if (layers.length) picture = picture.composite(layers);
    last = await picture.removeAlpha().raw().toBuffer();
    lastKey = key;
    return last;
  };
}

/** `steps`: [{ events, pcm }]. Writes the mp4 and the poster, returns the length in seconds. */
export async function film(steps, { video, poster, wav }) {
  const lead = 0.25;
  let last;
  const timeline = steps.map((spoken) => {
    // A step that only speaks keeps the picture it speaks over; without frames its sentence would lose picture and captions.
    const step = spoken.events.length || !last ? spoken : { ...spoken, events: [{ ...last, before: undefined, click: false, typing: false }] };
    last = step.events.at(-1);
    const voice = step.pcm.length / 2 / rate;
    // A typed part is short; the other events share the rest of the sentence.
    const typing = step.events.filter((e) => e.typing).length * 0.2;
    const others = step.events.filter((e) => !e.typing).length;
    const seconds = Math.max(voice + 2 * lead, others * 0.9 + typing);
    return { ...step, seconds, each: (seconds - typing) / Math.max(1, others) };
  });
  const closing = pion ? 2 : 0;
  const total = timeline.reduce((sum, step) => sum + step.seconds, closing);
  const audio = Buffer.alloc(Math.ceil(total * rate) * 2);
  let offset = 0;
  for (const step of timeline) {
    step.pcm.copy(audio, Math.round((offset + lead) * rate) * 2);
    offset += step.seconds;
  }
  writeFileSync(wav, audio);

  const ffmpeg = spawn(
    'ffmpeg',
    ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${out.width}x${out.height}`, '-r', `${fps}`, '-i', '-', '-f', 's16le', '-ar', `${rate}`, '-ac', '1', '-i', wav, '-c:v', 'libx264', '-preset', 'slow', '-crf', '26', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '80k', '-movflags', '+faststart', '-shortest', video],
    { stdio: ['pipe', 'inherit', 'inherit'] },
  );
  const done = new Promise((ok, fail) => ffmpeg.on('close', (code) => (code ? fail(new Error(`ffmpeg ${code}`)) : ok())));
  const render = renderer();
  let camera = wide;
  let cursor = { x: viewport.width / 2, y: viewport.height / 2 };
  let frames = 0;
  let clock = 0;
  const send = async (frame) => {
    if (!ffmpeg.stdin.write(frame)) await new Promise((ok) => ffmpeg.stdin.once('drain', ok));
  };
  for (const step of timeline) {
    const starts = clock;
    const captionAt = pion && (await captions(step.text, { lead, spoken: step.pcm.length / 2 / rate }));
    for (const event of step.events) {
      const length = event.typing ? 0.2 : step.each;
      const from = { camera, cursor };
      const to = {
        camera: event.typing ? camera : frameOf(event.box),
        cursor: event.box && !event.typing ? { x: event.box.x + Math.min(event.box.width / 2, 120), y: event.box.y + event.box.height / 2 } : cursor,
      };
      const travel = Math.min(0.7, length * 0.6);
      clock += length;
      // What the step talks about, where it lands on the screen once the camera has arrived.
      const zoom = out.width / to.camera.w;
      // A step about a whole dialog keeps its captions at the top instead.
      const target = step.captionsHigh ? { y: 0, h: out.height } : event.box && { y: (event.box.y - (to.camera.y ?? 0)) * zoom, h: event.box.height * zoom };
      for (let t = 0; frames < Math.round(clock * fps); frames++, t = frames / fps - (clock - length)) {
        const p = travel ? t / travel : 1;
        const [a, b, k] = event.wide && t > travel + 0.15 ? [to.camera, wide, (t - travel - 0.15) / 0.5] : [from.camera, to.camera, p];
        camera = { x: between(a.x, b.x, k), y: between(a.y ?? 0, b.y ?? 0, k), w: between(a.w, b.w, k) };
        cursor = { x: between(from.cursor.x, to.cursor.x, p), y: between(from.cursor.y, to.cursor.y, p) };
        const acted = !event.before || t >= travel + 0.15;
        const clicked = Boolean(event.click) && t >= travel && t < travel + 0.3;
        const caption = captionAt && { ...captionAt(frames / fps - starts), target };
        const frame = await render({ image: acted ? event.after : event.before, camera, cursor, clicked, caption });
        if (frames === Math.round(fps * 1.5)) await sharp(frame, { raw: { ...out, channels: 3 } }).webp({ quality: 82 }).toFile(poster);
        await send(frame);
      }
    }
  }
  if (closing) {
    const card = await endCard(out);
    for (; frames < Math.round(total * fps); frames++) await send(card);
  }
  ffmpeg.stdin.end();
  await done;
  return total;
}
