import { Redis } from '@upstash/redis'
import {
  MAX_SIGNUPS,
  cleanNames,
  cleanParty,
  nameKey,
  type BowlathonSignup,
  type BowlathonState,
} from '../shared/bowlathon.js'

/**
 * Public sign-up sheet for /boxing-day-bowl-a-thon.
 *
 * Sign-ups live in one Redis hash keyed by the lowercased name, so signing up
 * again with the same name (any capitalization) updates that party's size
 * instead of adding a row.
 *
 *   GET  /api/bowlathon                                  -> BowlathonState
 *   POST /api/bowlathon  { names, party }                -> add or update
 *   POST /api/bowlathon  { names, party, from }          -> rename + update
 *   POST /api/bowlathon  { op: 'remove', names }         -> remove
 *
 * No passphrase: anyone with the link can sign up. Abuse guards are a hidden
 * honeypot field, a per-IP rate limit and a cap on total rows.
 * Redis credentials come from the same Upstash integration Shopper and Dibs use.
 */

const KEY = 'bowlathon:2026:signups'
const RATE_WINDOW_SECONDS = 10 * 60
const RATE_MAX_POSTS = 15

let client: Redis | undefined
const redis = () => (client ??= Redis.fromEnv())

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

async function readState(): Promise<BowlathonState> {
  const all = (await redis().hgetall<Record<string, BowlathonSignup>>(KEY)) ?? {}
  return { signups: Object.values(all).sort((a, b) => a.createdAt - b.createdAt) }
}

function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return forwarded || request.headers.get('x-real-ip') || 'unknown'
}

/** True when this IP has posted too often in the current window. */
async function rateLimited(request: Request): Promise<boolean> {
  const key = `bowlathon:rl:${clientIp(request)}`
  const count = await redis().incr(key)
  if (count === 1) await redis().expire(key, RATE_WINDOW_SECONDS)
  return count > RATE_MAX_POSTS
}

async function save(body: Record<string, unknown>): Promise<Response | null> {
  const names = cleanNames(body.names)
  if (!names) return json({ error: 'Add your name first.' }, 400)
  const party = cleanParty(body.party)
  if (!party) return json({ error: 'Party size should be between 1 and 30.' }, 400)

  const field = nameKey(names)
  const now = Date.now()

  // Rename: move the entry to its new name, keeping its place in line.
  if (body.from !== undefined) {
    const fromNames = cleanNames(body.from)
    if (!fromNames) return json({ error: 'Bad request' }, 400)
    const fromField = nameKey(fromNames)
    const current = await redis().hget<BowlathonSignup>(KEY, fromField)
    if (current && fromField !== field) {
      if (await redis().hget(KEY, field)) {
        return json({ error: `"${names}" is already on the list.` }, 409)
      }
      await redis().hset(KEY, { [field]: { ...current, names, party, updatedAt: now } })
      await redis().hdel(KEY, fromField)
      return null
    }
    if (current) {
      // Same name, maybe different capitalization: take the new spelling.
      await redis().hset(KEY, { [field]: { ...current, names, party, updatedAt: now } })
      return null
    }
    // The old entry is gone (removed elsewhere): fall through and save as new.
  }

  const existing = await redis().hget<BowlathonSignup>(KEY, field)
  if (!existing && (await redis().hlen(KEY)) >= MAX_SIGNUPS) {
    return json({ error: 'The sheet is full. Please text Chad.' }, 409)
  }
  const next: BowlathonSignup = existing
    ? { ...existing, party, updatedAt: now } // keep the first spelling of the name
    : { names, party, createdAt: now, updatedAt: now }
  await redis().hset(KEY, { [field]: next })
  return null
}

async function remove(body: Record<string, unknown>): Promise<Response | null> {
  const names = cleanNames(body.names)
  if (!names) return json({ error: 'Bad request' }, 400)
  await redis().hdel(KEY, nameKey(names))
  return null
}

async function apply(body: Record<string, unknown>): Promise<Response | null> {
  // Bots fill every field; people never see this one.
  if (typeof body.website === 'string' && body.website.trim()) return null
  switch (body.op ?? 'save') {
    case 'save':
      return save(body)
    case 'remove':
      return remove(body)
    default:
      return json({ error: 'Unknown op' }, 400)
  }
}

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      if (request.method === 'GET') return json(await readState())

      if (request.method === 'POST') {
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
        if (!body || typeof body !== 'object') return json({ error: 'Bad request' }, 400)
        if (await rateLimited(request)) {
          return json({ error: 'Too many tries. Please wait a few minutes.' }, 429)
        }
        const error = await apply(body)
        return error ?? json(await readState())
      }

      return json({ error: 'Method not allowed' }, 405)
    } catch (error) {
      console.error('bowlathon api error', error)
      return json({ error: 'Server error' }, 500)
    }
  },
}
