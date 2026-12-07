// WebCrypto helpers for the on-device vault. No third-party crypto.
//
// Layout: one random 256-bit data key (DEK) encrypts every record with AES-GCM.
// The DEK is stored only wrapped: by a key derived from the passcode (PBKDF2-SHA256), and
// optionally by a key derived from a Face ID passkey's PRF output (HKDF-SHA256).
// While unlocked, the DEK lives in memory as a non-extractable CryptoKey only.

export const PBKDF2_ITERATIONS = 600_000
const te = new TextEncoder()
const td = new TextDecoder()

export type B64 = string

export function toB64(bytes: Uint8Array): B64 {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}
export function fromB64(b64: B64): Uint8Array<ArrayBuffer> {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

export function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(n))
}

export const utf8 = (s: string): Uint8Array<ArrayBuffer> => te.encode(s) as Uint8Array<ArrayBuffer>

/** Passcodes are compared as typed, after Unicode NFC normalisation (so é typed two ways matches). */
export const normalizePasscode = (p: string) => p.normalize('NFC')

export async function passcodeKey(passcode: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', utf8(normalizePasscode(passcode)), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function prfKey(prfOutput: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', prfOutput, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: utf8('dosagerx-prf-v1'), info: utf8('dek-wrap') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export interface Sealed {
  iv: B64
  ct: B64
}

export async function seal(key: CryptoKey, plain: Uint8Array<ArrayBuffer>, aad: string): Promise<Sealed> {
  const iv = randomBytes(12)
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(aad) }, key, plain))
  return { iv: toB64(iv), ct: toB64(ct) }
}

/** Throws if the key is wrong, the data was changed, or the AAD does not match. */
export async function open(key: CryptoKey, s: Sealed, aad: string): Promise<Uint8Array<ArrayBuffer>> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(s.iv), additionalData: utf8(aad) }, key, fromB64(s.ct))
  return new Uint8Array(plain)
}

export async function sealJSON(key: CryptoKey, value: unknown, aad: string): Promise<Sealed> {
  return seal(key, utf8(JSON.stringify(value)), aad)
}
export async function openJSON(key: CryptoKey, s: Sealed, aad: string): Promise<unknown> {
  return JSON.parse(td.decode(await open(key, s, aad)))
}

/** Imports raw DEK bytes as a non-extractable AES-GCM key, then zeroes the bytes. */
export async function importDek(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  try {
    return await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
  } finally {
    raw.fill(0)
  }
}
