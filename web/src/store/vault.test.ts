import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { ageFromBirthDate, isValidDate } from './age'
import { PBKDF2_ITERATIONS, randomBytes, toB64 } from './crypto'
import { openDb } from './db'
import type { Patient } from './types'
import { emptyDoctor } from './types'
import { BackupPasscodeWrong, lockoutWaitMs, makeBackup, PasscodeTooShort, readBackup, Vault } from './vault'

const IT = 1000 // low iteration count for speed; production default is tested separately
const BACKUP_IT = 100_000 // minimum a backup file may declare

function patient(id: string, last = 'Dela Cruz'): Patient {
  return {
    id,
    lastName: last,
    firstName: 'Juan',
    middleName: 'Santos',
    birthDate: '2022-03-15',
    sex: 'male',
    address: 'Quezon City',
    weights: [{ date: '2024-12-01', kg: 12 }],
    consent: { date: '2024-12-01', by: 'parent' },
    createdAt: '2024-12-01T00:00:00Z',
    updatedAt: '2024-12-01T00:00:00Z',
  }
}

async function fresh(now = () => Date.now()) {
  const factory = new IDBFactory()
  const v = await Vault.open({ factory, now })
  return { v, factory, reopen: () => Vault.open({ factory, now }) }
}

describe('vault', () => {
  it('production key derivation uses at least 600,000 PBKDF2 iterations', () => {
    expect(PBKDF2_ITERATIONS).toBeGreaterThanOrEqual(600_000)
  })

  it('creates, locks and unlocks with the right passcode', async () => {
    const { v, reopen } = await fresh()
    expect(v.status).toBe('empty')
    await v.create('tamarind42', IT)
    expect(v.status).toBe('unlocked')
    await v.putPatient(patient('a'))
    v.lock()
    expect(v.status).toBe('locked')
    await expect(v.listPatients()).rejects.toThrow(/locked/)
    expect(await v.unlock('tamarind42')).toEqual({ ok: true })
    expect((await v.listPatients())[0].id).toBe('a')
    // Survives a reload (new instance over the same database).
    const v2 = await reopen()
    expect(v2.status).toBe('locked')
    expect((await v2.unlock('tamarind42')).ok).toBe(true)
    expect(await v2.listPatients()).toHaveLength(1)
  })

  it('rejects a short passcode', async () => {
    const { v } = await fresh()
    await expect(v.create('12345', IT)).rejects.toBeInstanceOf(PasscodeTooShort)
  })

  it('rejects a wrong passcode', async () => {
    const { v } = await fresh()
    await v.create('tamarind42', IT)
    v.lock()
    const r = await v.unlock('tamarind43')
    expect(r.ok).toBe(false)
    expect(v.status).toBe('locked')
  })

  it('stores nothing readable: patient names are not in the database', async () => {
    const { v, factory } = await fresh()
    await v.create('tamarind42', IT)
    await v.putPatient(patient('a', 'Macapagal'))
    const db = await openDb(undefined, factory)
    const raw = JSON.stringify(await db.getAll('records'))
    expect(raw).not.toContain('Macapagal')
    expect(raw).not.toContain('Quezon')
    db.close()
  })

  it('rejects tampered ciphertext', async () => {
    const { v, factory, reopen } = await fresh()
    await v.create('tamarind42', IT)
    await v.putPatient(patient('a'))
    const db = await openDb(undefined, factory)
    const rec = await db.get<{ ct: string }>('records', 'patient:a')
    const bytes = Uint8Array.from(atob(rec!.ct), (c) => c.charCodeAt(0))
    bytes[0] ^= 1
    await db.put('records', { ...rec, ct: toB64(bytes) })
    db.close()
    const v2 = await reopen()
    await v2.unlock('tamarind42')
    await expect(v2.listPatients()).rejects.toThrow()
  })

  it('rejects a record copied into another record slot (AAD)', async () => {
    const { v, factory, reopen } = await fresh()
    await v.create('tamarind42', IT)
    await v.putPatient(patient('a', 'Aquino'))
    await v.putPatient(patient('b', 'Bonifacio'))
    const db = await openDb(undefined, factory)
    const a = await db.get<Record<string, unknown>>('records', 'patient:a')
    await db.put('records', { ...a, id: 'patient:b' })
    db.close()
    const v2 = await reopen()
    await v2.unlock('tamarind42')
    await expect(v2.listPatients()).rejects.toThrow()
  })

  it('changing the passcode keeps the data; the old passcode stops working', async () => {
    const { v, reopen } = await fresh()
    await v.create('tamarind42', IT)
    await v.putDoctor({ ...emptyDoctor(), fullName: 'Dr. Yee' })
    await expect(v.changePasscode('wrong-one', 'calamansi99', IT)).rejects.toThrow()
    await v.changePasscode('tamarind42', 'calamansi99', IT)
    const v2 = await reopen()
    expect((await v2.unlock('tamarind42')).ok).toBe(false)
    expect((await v2.unlock('calamansi99')).ok).toBe(true)
    expect((await v2.getDoctor())?.fullName).toBe('Dr. Yee')
  })

  it('lockout starts after 5 wrong tries and survives a reload', async () => {
    let t = 1_000_000
    const now = () => t
    const { v, reopen } = await fresh(now)
    await v.create('tamarind42', IT)
    v.lock()
    for (let i = 0; i < 4; i++) expect(await v.unlock('nope-nope')).toEqual({ ok: false, reason: 'wrong', waitMs: 0 })
    expect(await v.unlock('nope-nope')).toEqual({ ok: false, reason: 'wrong', waitMs: 30_000 })
    const v2 = await reopen()
    expect(v2.waitMs).toBe(30_000)
    // Even the right passcode is refused while locked out.
    expect((await v2.unlock('tamarind42')).ok).toBe(false)
    t += 30_000
    expect((await v2.unlock('tamarind42')).ok).toBe(true)
    // Success resets the counter.
    v2.lock()
    expect((await v2.unlock('nope-nope'))).toEqual({ ok: false, reason: 'wrong', waitMs: 0 })
  })

  it('lockout wait doubles and is capped at 1 hour', () => {
    expect(lockoutWaitMs(4)).toBe(0)
    expect(lockoutWaitMs(5)).toBe(30_000)
    expect(lockoutWaitMs(6)).toBe(60_000)
    expect(lockoutWaitMs(30)).toBe(3_600_000)
  })

  it('Face ID wrap: the PRF secret unlocks; a different secret does not', async () => {
    const { v, reopen } = await fresh()
    await v.create('tamarind42', IT)
    await v.putPatient(patient('a'))
    const prf = randomBytes(32)
    await expect(v.addPasskey('wrong-one', 'cred', 'salt', prf)).rejects.toThrow()
    await v.addPasskey('tamarind42', 'cred', 'salt', prf)
    const v2 = await reopen()
    expect(v2.hasPasskey).toBe(true)
    await expect(v2.unlockWithPrf(randomBytes(32))).rejects.toThrow()
    await v2.unlockWithPrf(prf)
    expect(await v2.listPatients()).toHaveLength(1)
    await v2.removePasskey()
    expect(v2.hasPasskey).toBe(false)
  })

  it('backup round-trips with its own passcode and refuses the wrong one', async () => {
    const { v } = await fresh()
    await v.create('tamarind42', IT)
    await v.putDoctor({ ...emptyDoctor(), fullName: 'Dr. Yee' })
    await v.putPatient(patient('a'))
    const file = await makeBackup(await v.exportAll(), 'tamarind42', BACKUP_IT)
    expect(JSON.stringify(file)).not.toContain('Dela Cruz')
    await expect(readBackup(file, 'wrong-one')).rejects.toBeInstanceOf(BackupPasscodeWrong)
    const data = await readBackup(JSON.parse(JSON.stringify(file)), 'tamarind42')
    const { v: other } = await fresh()
    await other.create('another-pass', IT)
    await other.putPatient(patient('zzz'))
    await other.replaceAll(data)
    expect((await other.listPatients()).map((p) => p.id)).toEqual(['a'])
    expect((await other.getDoctor())?.fullName).toBe('Dr. Yee')
  })

  it('a backup file asking for absurd key-derivation work is refused', async () => {
    const file = await makeBackup({ doctor: null, patients: [] }, 'tamarind42', BACKUP_IT)
    await expect(readBackup({ ...file, kdf: { ...file.kdf, iterations: 1e9 } }, 'tamarind42')).rejects.toThrow()
  })

  it('wipe leaves nothing behind', async () => {
    const { v, factory, reopen } = await fresh()
    await v.create('tamarind42', IT)
    await v.putPatient(patient('a'))
    await v.wipe(undefined, factory)
    const v2 = await reopen()
    expect(v2.status).toBe('empty')
    const db = await openDb(undefined, factory)
    expect(await db.getAll('records')).toEqual([])
    db.close()
  })

  it('wipe works even while another connection is open (second tab, dev double-mount)', async () => {
    const { v, factory, reopen } = await fresh()
    await v.create('tamarind42', IT)
    const other = await reopen()
    await v.wipe(undefined, factory)
    other.close()
    expect((await reopen()).status).toBe('empty')
  })

  it('deletes one patient', async () => {
    const { v } = await fresh()
    await v.create('tamarind42', IT)
    await v.putPatient(patient('a'))
    await v.putPatient(patient('b'))
    await v.deletePatient('a')
    expect((await v.listPatients()).map((p) => p.id)).toEqual(['b'])
  })
})

describe('age from birth date', () => {
  it('counts completed calendar months', () => {
    expect(ageFromBirthDate('2022-03-15', '2024-03-15')).toEqual({ years: 2, months: 0, totalMonths: 24 })
    expect(ageFromBirthDate('2022-03-15', '2024-03-14')).toEqual({ years: 1, months: 11, totalMonths: 23 })
    expect(ageFromBirthDate('2024-03-15', '2024-04-14')?.totalMonths).toBe(0)
    expect(ageFromBirthDate('2024-03-15', '2024-04-15')?.totalMonths).toBe(1)
  })
  it('born today is 0 months', () => {
    expect(ageFromBirthDate('2024-12-07', '2024-12-07')).toEqual({ years: 0, months: 0, totalMonths: 0 })
  })
  it('a birth date in the future is invalid', () => {
    expect(ageFromBirthDate('2024-12-08', '2024-12-07')).toBeNull()
    expect(ageFromBirthDate('2025-01-01', '2024-12-07')).toBeNull()
  })
  it('impossible dates are invalid', () => {
    expect(isValidDate('2024-02-30')).toBe(false)
    expect(isValidDate('2024-02-29')).toBe(true)
    expect(isValidDate('2023-02-29')).toBe(false)
    expect(ageFromBirthDate('2023-13-01', '2024-12-07')).toBeNull()
  })
  it('end-of-month birthdays count conservatively (31 Jan to 28 Feb is 0 months)', () => {
    expect(ageFromBirthDate('2024-01-31', '2024-02-29')?.totalMonths).toBe(0)
    expect(ageFromBirthDate('2024-01-31', '2024-03-01')?.totalMonths).toBe(1)
  })
})
