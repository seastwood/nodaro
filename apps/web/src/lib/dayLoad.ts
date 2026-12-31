/** "1h", "1.5 hours", "1h30", "1 hour and 30 minutes", "1 hr. 30 min" – or only minutes – at the end of a text */
const LENGTH = /(~\s?)?(?:(\d{1,2}(?:[.,]\d{1,2})?)\s?(h|hrs?|hours?)(?:(?:\.?,?\s?(?:and\s|&\s?)?)(\d{1,2})\s?(?:m|mins?|minutes?)?)?|(\d{1,3})\s?(m|mins?|minutes?))\)?[\s.]*$/i

/**
 * How long a to-do takes, when its text ends with it: "Call the accountant, 30 min", "Mow the lawn 1h 30m",
 * "Taxes 1.5 hours", "Emails ~20m". In minutes; null without one.
 *
 * It's read from the words, so nothing new is kept in the note. When in doubt it's not a length, as a wrong
 * total is worse than none: "30m" alone can be metres ("Swim 100m"), and "15h", "at 9h" or "14-15h" is a time
 * of day in many languages. A "~" before it makes it one ("~30m").
 */
export function taskMinutes(text: string): number | null {
  const m = LENGTH.exec(text)
  if (!m) return null
  const [, about, hours, hourUnit, more, minutes, unit] = m
  const before = text.slice(0, m.index)
  // part of a word or a number ("B2h"), or the end of a range ("14-15h", "10 – 15 min")
  if (/[^\s,(–—-]$/.test(before) || /\d\s?(?:h|m|min)?\s?[–—-]\s?$/i.test(before)) return null
  if (!about) {
    if (unit?.toLowerCase() === 'm') return null
    if (hourUnit?.toLowerCase() === 'h' && (parseFloat(hours) > 8 || /\b(?:at|à|um|om|a las|kl\.?)\s*$/i.test(before))) return null
  }
  const n = hours ? Math.round(Number(hours.replace(',', '.')) * 60) + Number(more ?? 0) : Number(minutes)
  // "Open 24 hours" isn't a piece of work
  return n > 0 && n <= 16 * 60 ? n : null
}

/** 90 → "1 h 30 min" */
export function minutesText(n: number): string {
  const h = Math.floor(n / 60)
  return [h ? `${h} h` : '', n % 60 ? `${n % 60} min` : ''].filter(Boolean).join(' ')
}

/** What a day holds: the lengths added up, and how many of its to-dos have none. Null when none has. */
export function dayLoad(items: { text: string }[]): { minutes: number; unknown: number } | null {
  const known = items.map((r) => taskMinutes(r.text)).filter((n) => n !== null)
  return known.length ? { minutes: known.reduce((a, b) => a + b, 0), unknown: items.length - known.length } : null
}
