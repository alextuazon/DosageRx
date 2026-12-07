// Hash-chained prescription log. Each entry carries the hash of the entry before it, so editing,
// removing or reordering any entry breaks every hash after it.
//
// Honest limit: this is tamper-EVIDENT, not tamper-proof. It catches partial edits and
// corruption. Someone with the passcode could rebuild the whole chain; the short log hash
// printed on each paper prescription (M6) lets those copies vouch for the log.
//
// Hashes: SHA-256, lowercase hex, of canonicalJSON (keys sorted at every level, null/undefined
// dropped, numbers as JavaScript prints them, which ECMAScript specifies exactly).

import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { canonicalJSON } from '../engine'
import type { LogEntry } from './types'

export const GENESIS_HASH = '0'.repeat(64)

export const hashOf = (value: unknown): string => bytesToHex(sha256(utf8ToBytes(canonicalJSON(value))))

/** Hash of an entry: everything except its own `hash` field. */
export const entryHash = (e: Omit<LogEntry, 'hash'>): string =>
  hashOf({ seq: e.seq, at: e.at, type: e.type, rxId: e.rxId, recordHash: e.recordHash, prevHash: e.prevHash })

export function nextEntry(head: LogEntry | null, fields: Pick<LogEntry, 'at' | 'type' | 'rxId' | 'recordHash'>): LogEntry {
  const base = { ...fields, seq: head ? head.seq + 1 : 1, prevHash: head ? head.hash : GENESIS_HASH }
  return { ...base, hash: entryHash(base) }
}

export type ChainCheck =
  | { ok: true; length: number; head: LogEntry | null }
  | { ok: false; brokenAt: number; reason: string }

/** Entries must be sorted by seq. Checks numbering, links and each entry's own hash. */
export function verifyChain(entries: readonly LogEntry[]): ChainCheck {
  let prev: LogEntry | null = null
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]
    const seq = i + 1
    if (e.seq !== seq) return { ok: false, brokenAt: seq, reason: `entry ${seq} is missing or out of order` }
    if (e.prevHash !== (prev ? prev.hash : GENESIS_HASH)) return { ok: false, brokenAt: seq, reason: `entry ${seq} does not follow entry ${seq - 1}` }
    if (entryHash(e) !== e.hash) return { ok: false, brokenAt: seq, reason: `entry ${seq} was changed` }
    prev = e
  }
  return { ok: true, length: entries.length, head: prev }
}

/** Every finalize/void record must match the hash its log entry holds. */
export function verifyRecords(
  entries: readonly LogEntry[],
  recordFor: (e: LogEntry) => unknown | undefined,
): { ok: true } | { ok: false; seq: number; reason: string } {
  for (const e of entries) {
    const r = recordFor(e)
    if (r === undefined) return { ok: false, seq: e.seq, reason: `the ${e.type === 'void' ? 'void' : 'prescription'} for entry ${e.seq} is missing` }
    if (hashOf(r) !== e.recordHash) return { ok: false, seq: e.seq, reason: `the ${e.type === 'void' ? 'void' : 'prescription'} for entry ${e.seq} was changed` }
  }
  return { ok: true }
}

/** How a backup's log relates to the one on the phone. */
export function compareLogs(current: readonly LogEntry[], incoming: readonly LogEntry[]): 'same' | 'ahead' | 'behind' | 'diverged' {
  const n = Math.min(current.length, incoming.length)
  for (let i = 0; i < n; i++) if (current[i].hash !== incoming[i].hash) return 'diverged'
  if (current.length === incoming.length) return 'same'
  return incoming.length > current.length ? 'ahead' : 'behind'
}

/** Short form printed on paper copies (first 12 hex chars, grouped). */
export const shortHash = (h: string) => `${h.slice(0, 4)}-${h.slice(4, 8)}-${h.slice(8, 12)}`
