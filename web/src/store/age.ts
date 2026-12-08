// Age from a birth date, in whole calendar months (feeds the dose engine).

/** Today's date on this device, as YYYY-MM-DD in local time. */
export function todayISO(now = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function shortDate(iso: string, withYear = false): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-PH', {
    month: 'short', day: 'numeric', year: withYear ? 'numeric' : undefined, timeZone: 'UTC',
  })
}

function parse(iso: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  // Reject impossible dates such as 2024-02-30.
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null
  return [y, mo, d]
}

export const isValidDate = (iso: string) => parse(iso) != null

/**
 * Completed calendar months between birth and today. A month counts only once the day of
 * the month is reached (born 15 Mar: 1 month on 15 Apr, still 0 on 14 Apr).
 * Returns null for an invalid date or a birth date in the future.
 */
export function ageFromBirthDate(birthISO: string, today: string = todayISO()): { years: number; months: number; totalMonths: number } | null {
  const b = parse(birthISO)
  const t = parse(today)
  if (!b || !t) return null
  let total = (t[0] - b[0]) * 12 + (t[1] - b[1])
  if (t[2] < b[2]) total -= 1
  if (total < 0 || birthISO > today) return null
  return { years: Math.floor(total / 12), months: total % 12, totalMonths: total }
}
