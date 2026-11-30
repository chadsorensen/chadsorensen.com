/** Shared between the /dibs page and the api/dibs function. */

export type DibsStatus = 'open' | 'claimed' | 'bought'

export interface DibsList {
  id: string
  name: string
  /** YYYY-MM-DD, or '' for no date */
  date: string
  createdAt: number
}

export interface DibsItem {
  id: string
  listId: string
  title: string
  /** https product link, or '' */
  url: string
  store: string
  price: string
  note: string
  top: boolean
  /** https product photo, or '' / missing */
  image?: string
  /** true when someone pasted the photo by hand (never auto-replaced) */
  imageManual?: boolean
  status: DibsStatus
  /** Name of whoever called dibs, or null */
  by: string | null
  createdAt: number
}

export interface DibsState {
  lists: DibsList[]
  items: DibsItem[]
}

export interface ItemFields {
  title?: string
  url?: string
  store?: string
  price?: string
  note?: string
  top?: boolean
  /** A photo link pasted by hand; '' means "find one automatically" */
  image?: string
}

export type DibsMutation =
  | { op: 'addList'; id: string; name: string; date?: string }
  | { op: 'updateList'; id: string; name?: string; date?: string }
  | { op: 'removeList'; id: string }
  | ({ op: 'addItem'; id: string; listId: string } & ItemFields)
  | ({ op: 'updateItem'; id: string } & ItemFields)
  | { op: 'removeItem'; id: string }
  | { op: 'claim' | 'bought' | 'release' | 'unbuy'; id: string; by: string }

export const MAX_LISTS = 50
export const MAX_ITEMS = 1000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)

export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim().replace(/\s+/g, ' ')
  return text.length <= max ? text : null
}

export const cleanTitle = (value: unknown) => {
  const title = cleanText(value, 200)
  return title ? title : null
}

export const cleanName = (value: unknown) => {
  const name = cleanText(value, 40)
  return name ? name : null
}

export function cleanDate(value: unknown): string | null {
  if (value === '') return ''
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null
}

/** Accepts "amazon.com/…" or a full URL; always returns https, or '' for blank, or null if unusable. */
export function cleanUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  let raw = value.trim()
  if (!raw) return ''
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    url.protocol = 'https:'
    return url.href.length <= 2000 ? url.href : null
  } catch {
    return null
  }
}

export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

export const sameName = (a: string | null, b: string | null) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase()
