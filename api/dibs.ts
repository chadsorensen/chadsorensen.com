import { timingSafeEqual } from 'node:crypto'
import { Redis } from '@upstash/redis'
import {
  MAX_ITEMS,
  MAX_LISTS,
  cleanDate,
  cleanName,
  cleanText,
  cleanTitle,
  cleanUrl,
  isId,
  sameName,
  type DibsItem,
  type DibsList,
  type DibsMutation,
  type DibsState,
  type ItemFields,
} from '../shared/dibs.js'
import { findProductImage } from './_preview.js'

/**
 * Shared family gift lists for /dibs.
 *
 * Lists and items live in two Redis hashes (field = id), so edits from
 * different phones touch separate fields and can't overwrite each other.
 *
 *   GET  /api/dibs              -> DibsState
 *   POST /api/dibs  { op, ... } -> DibsState
 *
 * Every request needs `Authorization: Bearer <DIBS_PASSPHRASE>`.
 * Redis credentials come from the same Upstash integration Shopper uses.
 */

const LISTS = 'dibs:lists'
const ITEMS = 'dibs:items'

let client: Redis | undefined
const redis = () => (client ??= Redis.fromEnv())

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

function isAuthorized(request: Request): boolean {
  const expected = process.env.DIBS_PASSPHRASE
  if (!expected) return false
  const given = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

async function readState(): Promise<DibsState> {
  const [lists, items] = await Promise.all([
    redis().hgetall<Record<string, DibsList>>(LISTS),
    redis().hgetall<Record<string, DibsItem>>(ITEMS),
  ])
  return {
    lists: Object.values(lists ?? {}).sort((a, b) => a.createdAt - b.createdAt),
    items: Object.values(items ?? {}).sort((a, b) => a.createdAt - b.createdAt),
  }
}

/** Validates the optional item fields; returns the cleaned subset or an error string. */
function itemFields(input: ItemFields): Partial<DibsItem> | string {
  const out: Partial<DibsItem> = {}
  if (input.title !== undefined) {
    const title = cleanTitle(input.title)
    if (!title) return 'Give the item a name'
    out.title = title
  }
  if (input.url !== undefined) {
    const url = cleanUrl(input.url)
    if (url === null) return "That link doesn't look right"
    out.url = url
  }
  for (const [key, max] of [['store', 60], ['price', 30], ['note', 500]] as const) {
    if (input[key] !== undefined) {
      const text = cleanText(input[key], max)
      if (text === null) return `${key} is too long`
      out[key] = text
    }
  }
  if (input.top !== undefined) out.top = Boolean(input.top)
  if (input.image !== undefined) {
    const image = cleanUrl(input.image)
    if (image === null) return "That image link doesn't look right"
    out.image = image
  }
  return out
}

async function apply(m: DibsMutation): Promise<Response | null> {
  if (!isId(m.id)) return json({ error: 'Invalid id' }, 400)

  switch (m.op) {
    case 'addList': {
      const name = cleanTitle(m.name)
      const date = cleanDate(m.date ?? '')
      if (!name || date === null) return json({ error: 'Invalid list' }, 400)
      if ((await redis().hlen(LISTS)) >= MAX_LISTS) return json({ error: 'Too many lists' }, 409)
      const list: DibsList = { id: m.id, name, date, createdAt: Date.now() }
      await redis().hsetnx(LISTS, m.id, list)
      return null
    }

    case 'updateList': {
      const current = await redis().hget<DibsList>(LISTS, m.id)
      if (!current) return null
      const next = { ...current }
      if (m.name !== undefined) {
        const name = cleanTitle(m.name)
        if (!name) return json({ error: 'Give the list a name' }, 400)
        next.name = name
      }
      if (m.date !== undefined) {
        const date = cleanDate(m.date)
        if (date === null) return json({ error: 'Invalid date' }, 400)
        next.date = date
      }
      await redis().hset(LISTS, { [m.id]: next })
      return null
    }

    case 'removeList': {
      const items = (await redis().hgetall<Record<string, DibsItem>>(ITEMS)) ?? {}
      const ids = Object.values(items)
        .filter((item) => item.listId === m.id)
        .map((item) => item.id)
      if (ids.length) await redis().hdel(ITEMS, ...ids)
      await redis().hdel(LISTS, m.id)
      return null
    }

    case 'addItem': {
      if (!isId(m.listId) || !(await redis().hexists(LISTS, m.listId))) {
        return json({ error: 'That list is gone' }, 404)
      }
      const fields = itemFields(m)
      if (typeof fields === 'string') return json({ error: fields }, 400)
      if (!fields.title) return json({ error: 'Give the item a name' }, 400)
      if ((await redis().hlen(ITEMS)) >= MAX_ITEMS) return json({ error: 'Too many items' }, 409)
      const item: DibsItem = {
        id: m.id,
        listId: m.listId,
        title: fields.title,
        url: fields.url ?? '',
        store: fields.store ?? '',
        price: fields.price ?? '',
        note: fields.note ?? '',
        top: fields.top ?? false,
        image: fields.image || (fields.url ? await findProductImage(fields.url) : ''),
        imageManual: Boolean(fields.image),
        status: 'open',
        by: null,
        createdAt: Date.now(),
      }
      await redis().hsetnx(ITEMS, m.id, item)
      return null
    }

    case 'updateItem': {
      const current = await redis().hget<DibsItem>(ITEMS, m.id)
      if (!current) return null
      const fields = itemFields(m)
      if (typeof fields === 'string') return json({ error: fields }, 400)
      // A new link means the old store label no longer applies.
      if (fields.url !== undefined && fields.url !== current.url && m.store === undefined) fields.store = ''

      const next: DibsItem = { ...current, ...fields }
      const urlChanged = fields.url !== undefined && fields.url !== current.url
      if (fields.image) {
        // Pasted by hand: always wins, never auto-replaced.
        next.imageManual = true
      } else if (fields.image === '' && current.imageManual) {
        // Hand-pasted photo cleared: go back to finding one automatically.
        next.imageManual = false
        next.image = next.url ? await findProductImage(next.url) : ''
      } else if (!current.imageManual && (urlChanged || !current.image)) {
        next.imageManual = false
        next.image = next.url ? await findProductImage(next.url) : ''
      } else {
        next.image = current.image ?? ''
      }
      await redis().hset(ITEMS, { [m.id]: next })
      return null
    }

    case 'removeItem': {
      await redis().hdel(ITEMS, m.id)
      return null
    }

    case 'claim':
    case 'bought':
    case 'release':
    case 'unbuy': {
      const by = cleanName(m.by)
      if (!by) return json({ error: 'Tell us your name first' }, 400)

      // A short lock so two people tapping "Dibs" at once can't both win.
      const lock = `dibs:lock:${m.id}`
      if ((await redis().set(lock, by, { nx: true, ex: 5 })) !== 'OK') {
        return json({ error: 'Someone else is grabbing that one right now' }, 409)
      }
      try {
        const current = await redis().hget<DibsItem>(ITEMS, m.id)
        if (!current) return json({ error: 'That item is gone' }, 404)

        let next: DibsItem
        if (m.op === 'claim') {
          if (current.status !== 'open') return json({ error: `${current.by ?? 'Someone'} already called dibs` }, 409)
          next = { ...current, status: 'claimed', by }
        } else {
          if (current.status === 'open') return null
          if (!sameName(current.by, by)) return json({ error: `Only ${current.by ?? 'whoever claimed it'} can change that` }, 403)
          if (m.op === 'unbuy' && current.status !== 'bought') return null
          next =
            m.op === 'bought'
              ? { ...current, status: 'bought' }
              : m.op === 'unbuy'
                ? { ...current, status: 'claimed' }
                : { ...current, status: 'open', by: null }
        }
        await redis().hset(ITEMS, { [m.id]: next })
        return null
      } finally {
        await redis().del(lock)
      }
    }

    default:
      return json({ error: 'Unknown op' }, 400)
  }
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (!isAuthorized(request)) return json({ error: 'Unauthorized' }, 401)

    try {
      if (request.method === 'GET') return json(await readState())

      if (request.method === 'POST') {
        const mutation = (await request.json().catch(() => null)) as DibsMutation | null
        if (!mutation || typeof mutation !== 'object') return json({ error: 'Bad request' }, 400)
        const error = await apply(mutation)
        return error ?? json(await readState())
      }

      return json({ error: 'Method not allowed' }, 405)
    } catch (error) {
      console.error('dibs api error', error)
      return json({ error: 'Server error' }, 500)
    }
  },
}
