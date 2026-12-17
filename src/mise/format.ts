export function minutesLabel(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (!h) return `${m} min`
  return m ? `${h} hr ${m} min` : `${h} hr`
}

export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** Lowercase and strip accents so "creme" finds "Crème brûlée". */
export const fold = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')

/* ---------- Each recipe gets its own color ---------- */

const KEYWORD_TINTS: [RegExp, string][] = [
  [/orange|habanero|mango|citrus|peach/i, '#e5762c'],
  [/\bred\b|chipotle|tomato|roja|beet/i, '#c63f2a'],
  [/green|jalape|basil|herb|pesto|verde|lime/i, '#4c7d3a'],
  [/chocolate|cookie|brownie|cocoa|coffee|caramel/i, '#74492c'],
  [/lentil|curry|masala|turmeric|madras|saffron/i, '#d1951b'],
  [/blue|berry|plum|grape/i, '#6b3f73'],
]
const FALLBACK_TINTS = ['#c63f2a', '#d1951b', '#4c7d3a', '#6b3f73', '#2d6c8c', '#b5562b']

/** A color for the recipe: from words in its name if any match, else stable per title. */
export function tintFor(title: string): string {
  for (const [pattern, tint] of KEYWORD_TINTS) if (pattern.test(title)) return tint
  let hash = 0
  for (const ch of title) hash = (hash * 31 + ch.charCodeAt(0)) | 0
  return FALLBACK_TINTS[Math.abs(hash) % FALLBACK_TINTS.length]!
}

export const initialOf = (title: string) => title.trim().charAt(0).toUpperCase() || '·'
