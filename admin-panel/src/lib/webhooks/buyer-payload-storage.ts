import { encryptSecret, decryptSecret } from '@/lib/services/secret-encryption';
import type { Json } from '@/types/database';
import type { EncryptedConfig } from '@/lib/services/secret-encryption';
import { PROTECTED_BUYER_KEYS } from '@/lib/webhooks/payload-customization';

const STORAGE_VERSION = 'sellf:buyer-payload:v1';
type SealedValues = Record<string, EncryptedConfig>;
const WHOLE_PAYLOAD_EVENTS = ['license.issued', 'order.participants_needed'];

/** A recipient's answer to an event with one of these is not stored: it may repeat the value. */
const ANSWER_FREE_KEYS = ['token', 'licenseKey', 'participantsUrl', 'payUrl'];

function isStoredBuyerValue(value: unknown, path: string[], keys = PROTECTED_BUYER_KEYS): boolean {
  return typeof value === 'string' && keys.includes(path.at(-1) ?? '');
}
export function hasBuyerPayload(event: string, payload: unknown): boolean {
  function contains(value: unknown, path: string[]): boolean {
    if (isStoredBuyerValue(value, path, ANSWER_FREE_KEYS)) return true;
    return !!value && typeof value === 'object'
      && Object.entries(value).some(([key, item]) => contains(item, [...path, key]));
  }
  return WHOLE_PAYLOAD_EVENTS.includes(event) || ['purchase.completed', 'lead.captured'].includes(event) || contains(payload, []);
}
async function seal(value: unknown): Promise<EncryptedConfig> {
  const encrypted = await encryptSecret(JSON.stringify(value));
  return { encrypted_key: encrypted.encryptedKey, encryption_iv: encrypted.iv, encryption_tag: encrypted.tag };
}
async function mapValues(
  value: unknown, path: string[], transform: (value: unknown, path: string[]) => Promise<unknown>,
): Promise<unknown> {
  const mapped = await transform(value, path);
  if (mapped !== value || !value || typeof value !== 'object') return mapped;
  if (Array.isArray(value)) return Promise.all(value.map((item, index) => mapValues(item, [...path, String(index)], transform)));
  return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([key, item]) =>
    [key, await mapValues(item, [...path, key], transform)])));
}
/** `hidden`: paths of further values to protect, e.g. extra fields that copy a protected one. */
export async function storeBuyerPayload(event: string, payload: unknown, hidden: string[][] = []): Promise<Json> {
  const sealed: SealedValues = {};
  const extra = hidden.map((path) => JSON.stringify(path));
  let visible: unknown;
  if (WHOLE_PAYLOAD_EVENTS.includes(event)) {
    sealed['[]'] = await seal(payload);
    // Nothing of the body is readable here; the slot keeps the paths the log view hides.
    visible = extra.length ? extra : null;
  } else {
    visible = await mapValues(payload, [], async (value, path) => {
      if (!isStoredBuyerValue(value, path) && !(typeof value === 'string' && extra.includes(JSON.stringify(path)))) return value;
      sealed[JSON.stringify(path)] = await seal(value);
      return null;
    });
  }
  return Object.keys(sealed).length ? [STORAGE_VERSION, visible, sealed] as Json : payload as Json;
}
export async function readBuyerPayload(payload: unknown): Promise<unknown> {
  if (!Array.isArray(payload) || payload[0] !== STORAGE_VERSION) return payload;
  if (payload.length !== 3 || !payload[2] || typeof payload[2] !== 'object' || Array.isArray(payload[2])) {
    throw new Error('Invalid stored delivery payload');
  }
  const sealed = payload[2] as SealedValues;
  return mapValues(payload[1], [], async (value, path) => {
    const config = sealed[JSON.stringify(path)];
    return config ? JSON.parse(await decryptSecret(config)) : value;
  });
}

export async function readBuyerPayloadForLog(payload: unknown): Promise<unknown> {
  try {
    const plain = await readBuyerPayload(payload);
    const stored = Array.isArray(payload) && payload[0] === STORAGE_VERSION;
    // Partly sealed entries name the hidden paths as their sealed keys, wholly sealed ones in the second element.
    const hidden = new Set<string>(!stored ? [] : [...Object.keys(payload[2] as SealedValues).filter((key) => key !== '[]'),
      ...(payload[2] as SealedValues)['[]'] ? (payload[1] as string[] | null) ?? [] : []]);
    return await mapValues(plain, [], async (value, path) =>
      isStoredBuyerValue(value, path) || (typeof value === 'string' && hidden.has(JSON.stringify(path))) ? '[REDACTED]' : value);
  } catch {
    return null;
  }
}
