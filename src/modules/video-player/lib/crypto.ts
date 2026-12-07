import { db } from '../db';

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (u: Uint8Array) => { let s = ''; u.forEach((c) => (s += String.fromCharCode(c))); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function hashPin(pin: string, salt?: string) {
  const saltBytes = salt ? unb64(salt) : crypto.getRandomValues(new Uint8Array(16));
  const k = await crypto.subtle.importKey('raw', enc.encode(pin) as BufferSource, 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes as BufferSource, iterations: 150_000, hash: 'SHA-256' }, k, 256);
  return { hash: b64(new Uint8Array(bits)), salt: b64(saltBytes) };
}

export async function checkPin(pin: string, salt: string, hash: string) {
  return (await hashPin(pin, salt)).hash === hash;
}

/** Non-extractable AES-GCM key kept in IndexedDB. Protects stored stream credentials from being
 *  read out of backups/exports. It is NOT protection against code running inside the same origin. */
async function getKey(): Promise<CryptoKey> {
  const row = await db.keys.get('main');
  if (row) return row.key;
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await db.keys.put({ id: 'main', key });
  return key;
}

export async function encryptText(text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await getKey(), enc.encode(text) as BufferSource);
  return `${b64(iv)}.${b64(new Uint8Array(ct))}`;
}

export async function decryptText(payload: string): Promise<string> {
  const [iv, ct] = payload.split('.');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) as BufferSource }, await getKey(), unb64(ct) as BufferSource);
  return dec.decode(pt);
}

export async function sha1Hex(buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest('SHA-1', buf);
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
