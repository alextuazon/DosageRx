// The encrypted on-device vault: create, unlock (passcode or Face ID passkey), lock,
// read/write records, change passcode, wipe. Nothing here talks to a network.
//
// Every record is sealed with AAD = "<id>|<kind>|v<schema>", so a ciphertext copied into
// another record's slot fails to decrypt instead of showing the wrong patient.
// Failed-attempt counters live in the meta record so a reload does not reset them. They only
// slow down guessing in the app; someone with a copy of the data can still guess offline,
// which is why a long passcode matters.

import { z } from 'zod'
import {
  fromB64,
  importDek,
  open,
  openJSON,
  passcodeKey,
  PBKDF2_ITERATIONS,
  prfKey,
  randomBytes,
  seal,
  sealJSON,
  toB64,
  type B64,
  type Sealed,
} from './crypto'
import { deleteDb, openDb, type Db } from './db'
import { DoctorSchema, PatientSchema, type Doctor, type Patient } from './types'

export const MIN_PASSCODE_LENGTH = 6
const FREE_ATTEMPTS = 5
const BASE_WAIT_MS = 30_000
const MAX_WAIT_MS = 60 * 60_000
const DEK_AAD_PASSCODE = 'dosagerx|dek|passcode|v1'
const DEK_AAD_PASSKEY = 'dosagerx|dek|passkey|v1'
const SCHEMA_VERSION = 1

export interface PasskeyWrap {
  credentialId: B64
  prfSalt: B64
  wrapped: Sealed
}

export interface VaultMeta {
  id: 'vault'
  version: 1
  kdf: { name: 'PBKDF2-SHA256'; iterations: number; salt: B64 }
  wrapped: Sealed
  passkey: PasskeyWrap | null
  failedAttempts: number
  lockedUntil: number
  createdAt: string
}

export type Kind = 'doctor' | 'patient'
interface StoredRecord extends Sealed {
  id: string
  kind: Kind
  v: number
}

export type UnlockResult =
  | { ok: true }
  | { ok: false; reason: 'wrong'; waitMs: number }
  | { ok: false; reason: 'lockedOut'; waitMs: number }

export class PasscodeTooShort extends Error {}

const aadFor = (id: string, kind: Kind, v: number) => `${id}|${kind}|v${v}`

/** Wait after the n-th consecutive wrong passcode: none for the first 5, then 30 s doubling, max 1 h. */
export function lockoutWaitMs(failedAttempts: number): number {
  if (failedAttempts < FREE_ATTEMPTS) return 0
  return Math.min(BASE_WAIT_MS * 2 ** (failedAttempts - FREE_ATTEMPTS), MAX_WAIT_MS)
}

export class Vault {
  private dek: CryptoKey | null = null
  private db: Db
  private meta: VaultMeta | null
  private readonly now: () => number
  private constructor(db: Db, meta: VaultMeta | null, now: () => number) {
    this.db = db
    this.meta = meta
    this.now = now
  }

  static async open(opts: { name?: string; factory?: IDBFactory; now?: () => number } = {}): Promise<Vault> {
    const db = await openDb(opts.name, opts.factory)
    const meta = (await db.get<VaultMeta>('meta', 'vault')) ?? null
    return new Vault(db, meta, opts.now ?? Date.now)
  }

  get status(): 'empty' | 'locked' | 'unlocked' {
    if (!this.meta) return 'empty'
    return this.dek ? 'unlocked' : 'locked'
  }
  get hasPasskey(): boolean {
    return !!this.meta?.passkey
  }
  get passkeyCredentialId(): B64 | null {
    return this.meta?.passkey?.credentialId ?? null
  }
  get passkeyPrfSalt(): B64 | null {
    return this.meta?.passkey?.prfSalt ?? null
  }
  /** ms until another passcode try is allowed (0 = now). */
  get waitMs(): number {
    return this.meta ? Math.max(0, this.meta.lockedUntil - this.now()) : 0
  }

  async create(passcode: string, iterations = PBKDF2_ITERATIONS): Promise<void> {
    if (this.meta) throw new Error('A vault already exists on this device.')
    if (passcode.length < MIN_PASSCODE_LENGTH) throw new PasscodeTooShort()
    const raw = randomBytes(32)
    const salt = randomBytes(16)
    const wrapped = await seal(await passcodeKey(passcode, salt, iterations), raw, DEK_AAD_PASSCODE)
    const meta: VaultMeta = {
      id: 'vault',
      version: 1,
      kdf: { name: 'PBKDF2-SHA256', iterations, salt: toB64(salt) },
      wrapped,
      passkey: null,
      failedAttempts: 0,
      lockedUntil: 0,
      createdAt: new Date(this.now()).toISOString(),
    }
    await this.db.put('meta', meta)
    this.meta = meta
    this.dek = await importDek(raw)
  }

  /** Unwraps the raw DEK bytes with the passcode. Caller must zero them. Throws if wrong. */
  private async rawDekFromPasscode(passcode: string): Promise<Uint8Array<ArrayBuffer>> {
    const m = this.requireMeta()
    const kek = await passcodeKey(passcode, fromB64(m.kdf.salt), m.kdf.iterations)
    return open(kek, m.wrapped, DEK_AAD_PASSCODE)
  }

  async unlock(passcode: string): Promise<UnlockResult> {
    const m = this.requireMeta()
    const wait = this.waitMs
    if (wait > 0) return { ok: false, reason: 'lockedOut', waitMs: wait }
    let raw: Uint8Array<ArrayBuffer>
    try {
      raw = await this.rawDekFromPasscode(passcode)
    } catch {
      const failed = m.failedAttempts + 1
      const waitMs = lockoutWaitMs(failed)
      await this.saveMeta({ ...m, failedAttempts: failed, lockedUntil: waitMs ? this.now() + waitMs : 0 })
      return { ok: false, reason: 'wrong', waitMs }
    }
    this.dek = await importDek(raw)
    if (m.failedAttempts || m.lockedUntil) await this.saveMeta({ ...m, failedAttempts: 0, lockedUntil: 0 })
    return { ok: true }
  }

  /** True if this is the passcode. Only while unlocked (to confirm before a backup or Face ID setup). */
  async unlockCheck(passcode: string): Promise<boolean> {
    this.requireKey()
    try {
      ;(await this.rawDekFromPasscode(passcode)).fill(0)
      return true
    } catch {
      return false
    }
  }

  /** Unlock with the 32-byte PRF output of the enrolled Face ID passkey. Throws if it does not fit. */
  async unlockWithPrf(prfOutput: Uint8Array<ArrayBuffer>): Promise<void> {
    const m = this.requireMeta()
    if (!m.passkey) throw new Error('Face ID is not set up.')
    const raw = await open(await prfKey(prfOutput), m.passkey.wrapped, DEK_AAD_PASSKEY)
    this.dek = await importDek(raw)
    if (m.failedAttempts || m.lockedUntil) await this.saveMeta({ ...m, failedAttempts: 0, lockedUntil: 0 })
  }

  /** Forget the key. Records stay encrypted on disk. */
  lock(): void {
    this.dek = null
  }

  async changePasscode(current: string, next: string, iterations = PBKDF2_ITERATIONS): Promise<void> {
    if (next.length < MIN_PASSCODE_LENGTH) throw new PasscodeTooShort()
    const m = this.requireMeta()
    const raw = await this.rawDekFromPasscode(current)
    try {
      const salt = randomBytes(16)
      const wrapped = await seal(await passcodeKey(next, salt, iterations), raw, DEK_AAD_PASSCODE)
      await this.saveMeta({ ...m, kdf: { name: 'PBKDF2-SHA256', iterations, salt: toB64(salt) }, wrapped })
    } finally {
      raw.fill(0)
    }
  }

  /** Store a second wrap of the DEK under a passkey's PRF output. Needs the current passcode. */
  async addPasskey(currentPasscode: string, credentialId: B64, prfSalt: B64, prfOutput: Uint8Array<ArrayBuffer>): Promise<void> {
    const m = this.requireMeta()
    const raw = await this.rawDekFromPasscode(currentPasscode)
    try {
      const wrapped = await seal(await prfKey(prfOutput), raw, DEK_AAD_PASSKEY)
      await this.saveMeta({ ...m, passkey: { credentialId, prfSalt, wrapped } })
    } finally {
      raw.fill(0)
    }
  }

  async removePasskey(): Promise<void> {
    await this.saveMeta({ ...this.requireMeta(), passkey: null })
  }

  // MARK: records

  async putDoctor(d: Doctor): Promise<void> {
    await this.putRecord('doctor', 'doctor', DoctorSchema.parse(d))
  }
  async getDoctor(): Promise<Doctor | null> {
    const r = await this.db.get<StoredRecord>('records', 'doctor')
    return r ? DoctorSchema.parse(await this.openRecord(r)) : null
  }
  async putPatient(p: Patient): Promise<void> {
    await this.putRecord(`patient:${p.id}`, 'patient', PatientSchema.parse(p))
  }
  async listPatients(): Promise<Patient[]> {
    const all = await this.db.getAll<StoredRecord>('records')
    const out: Patient[] = []
    for (const r of all) if (r.kind === 'patient') out.push(PatientSchema.parse(await this.openRecord(r)))
    return out.sort((a, b) => (a.lastName + a.firstName).localeCompare(b.lastName + b.firstName))
  }
  async deletePatient(id: string): Promise<void> {
    await this.db.delete('records', `patient:${id}`)
  }

  /** Everything decrypted, for a backup. */
  async exportAll(): Promise<{ doctor: Doctor | null; patients: Patient[] }> {
    return { doctor: await this.getDoctor(), patients: await this.listPatients() }
  }

  /** Replace all records with these (restore from backup). */
  async replaceAll(data: { doctor: Doctor | null; patients: Patient[] }): Promise<void> {
    const dek = this.requireKey()
    const recs: StoredRecord[] = []
    const add = async (id: string, kind: Kind, value: unknown) =>
      recs.push({ id, kind, v: SCHEMA_VERSION, ...(await sealJSON(dek, value, aadFor(id, kind, SCHEMA_VERSION))) })
    if (data.doctor) await add('doctor', 'doctor', DoctorSchema.parse(data.doctor))
    for (const p of data.patients) await add(`patient:${p.id}`, 'patient', PatientSchema.parse(p))
    await this.db.putMany('records', recs, true)
  }

  /** Delete every record, the key and the database itself. */
  async wipe(name?: string, factory?: IDBFactory): Promise<void> {
    this.dek = null
    this.meta = null
    this.db.close()
    await deleteDb(name, factory)
  }

  close(): void {
    this.db.close()
  }

  // MARK: internals

  private requireMeta(): VaultMeta {
    if (!this.meta) throw new Error('No vault on this device.')
    return this.meta
  }
  private requireKey(): CryptoKey {
    if (!this.dek) throw new Error('The vault is locked.')
    return this.dek
  }
  private async saveMeta(m: VaultMeta): Promise<void> {
    await this.db.put('meta', m)
    this.meta = m
  }
  private async putRecord(id: string, kind: Kind, value: unknown): Promise<void> {
    const sealed = await sealJSON(this.requireKey(), value, aadFor(id, kind, SCHEMA_VERSION))
    const rec: StoredRecord = { id, kind, v: SCHEMA_VERSION, ...sealed }
    await this.db.put('records', rec)
  }
  private async openRecord(r: StoredRecord): Promise<unknown> {
    return openJSON(this.requireKey(), r, aadFor(r.id, r.kind, r.v))
  }
}

// MARK: backup file

export const BackupFileSchema = z.object({
  format: z.literal('dosagerx-backup'),
  version: z.literal(1),
  createdAt: z.string(),
  kdf: z.object({ name: z.literal('PBKDF2-SHA256'), iterations: z.number().int().min(100_000).max(5_000_000), salt: z.string() }),
  iv: z.string(),
  ct: z.string(),
})
export type BackupFile = z.infer<typeof BackupFileSchema>
const BACKUP_AAD = 'dosagerx|backup|v1'
const BackupContentSchema = z.object({ doctor: DoctorSchema.nullable(), patients: z.array(PatientSchema) })

/** Encrypts a backup with its own fresh salt, under the given passcode. */
export async function makeBackup(
  data: { doctor: Doctor | null; patients: Patient[] },
  passcode: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<BackupFile> {
  const salt = randomBytes(16)
  const sealed = await sealJSON(await passcodeKey(passcode, salt, iterations), data, BACKUP_AAD)
  return {
    format: 'dosagerx-backup',
    version: 1,
    createdAt: new Date().toISOString(),
    kdf: { name: 'PBKDF2-SHA256', iterations, salt: toB64(salt) },
    ...sealed,
  }
}

export class BackupPasscodeWrong extends Error {}

/** Decrypts and checks a backup file. Throws BackupPasscodeWrong or a parse error. */
export async function readBackup(file: unknown, passcode: string): Promise<{ doctor: Doctor | null; patients: Patient[] }> {
  const b = BackupFileSchema.parse(file)
  let content: unknown
  try {
    content = await openJSON(await passcodeKey(passcode, fromB64(b.kdf.salt), b.kdf.iterations), b, BACKUP_AAD)
  } catch {
    throw new BackupPasscodeWrong()
  }
  return BackupContentSchema.parse(content)
}
