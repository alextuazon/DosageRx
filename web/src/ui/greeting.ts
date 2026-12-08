// Home header greeting: "Good morning, Dr. Juan Dela Cruz". Morning until noon, afternoon until
// 6 pm, evening otherwise. "Dr." is not doubled when the name already starts with it.

export function greeting(now: Date, fullName?: string | null): string {
  const h = now.getHours()
  const part = h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 18 ? 'Good afternoon' : 'Good evening'
  const name = (fullName ?? '').trim()
  if (!name) return part
  return /^dr\.?\s/i.test(name) ? `${part}, ${name}` : `${part}, Dr. ${name}`
}
