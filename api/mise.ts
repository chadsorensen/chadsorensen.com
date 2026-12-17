import { timingSafeEqual } from 'node:crypto'
import { Redis } from '@upstash/redis'
import {
  MAX_RECIPES,
  cleanName,
  cleanRecipeFields,
  isId,
  newRecipe,
  type MiseMutation,
  type MiseResponse,
  type MiseRole,
  type Recipe,
} from '../shared/mise.js'

/**
 * Recipes for /mise.
 *
 * Recipes live in one Redis hash (field = recipe id), so edits from different
 * phones touch separate fields and can't overwrite each other. A version
 * counter lets the page's polls skip the download when nothing changed.
 *
 *   GET  /api/mise?since=N         -> MiseState, or MiseUnchanged if still at N
 *   POST /api/mise  { op, ... }    -> MiseState (editors only)
 *
 * Every request needs `Authorization: Bearer <passphrase>`:
 *   MISE_EDIT_PASSPHRASE -> editor (can change recipes)
 *   MISE_VIEW_PASSPHRASE -> viewer (read only)
 * Redis credentials come from the same Upstash integration Shopper uses.
 */

const RECIPES = 'mise:recipes'
const VERSION = 'mise:version'

let client: Redis | undefined
const redis = () => (client ??= Redis.fromEnv())

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

function matches(given: string, expected: string | undefined): boolean {
  if (!expected) return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

function roleFor(request: Request): MiseRole | null {
  const given = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  if (!given) return null
  if (matches(given, process.env.MISE_EDIT_PASSPHRASE)) return 'editor'
  if (matches(given, process.env.MISE_VIEW_PASSPHRASE)) return 'viewer'
  return null
}

const byTitle = (a: Recipe, b: Recipe) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })

async function readState(role: MiseRole, since?: number): Promise<MiseResponse> {
  // Read the version first: if a write lands in between, the next poll just refetches.
  const version = Number((await redis().get<number>(VERSION)) ?? 0)
  if (since === version) return { role, version, unchanged: true }
  const all = (await redis().hgetall<Record<string, Recipe>>(RECIPES)) ?? {}
  return { role, version, recipes: Object.values(all).sort(byTitle) }
}

async function apply(m: MiseMutation): Promise<Response | null> {
  if (!isId(m.id)) return json({ error: 'Invalid id' }, 400)

  switch (m.op) {
    case 'addRecipe':
    case 'updateRecipe': {
      const by = cleanName(m.by)
      if (!by) return json({ error: 'Add your name first' }, 400)
      const fields = cleanRecipeFields(m)
      if (typeof fields === 'string') return json({ error: fields }, 400)

      if (m.op === 'addRecipe') {
        if (!fields.title) return json({ error: 'Give the recipe a name' }, 400)
        if ((await redis().hlen(RECIPES)) >= MAX_RECIPES) return json({ error: 'Too many recipes' }, 409)
        // hsetnx so a retried add can't clobber a recipe that was edited since
        await redis().hsetnx(RECIPES, m.id, newRecipe(m.id, by, fields))
      } else {
        const current = await redis().hget<Recipe>(RECIPES, m.id)
        if (!current) return json({ error: 'That recipe was deleted' }, 404)
        const next: Recipe = { ...current, ...fields, updatedAt: Date.now(), updatedBy: by }
        await redis().hset(RECIPES, { [m.id]: next })
      }
      return null
    }

    case 'removeRecipe': {
      await redis().hdel(RECIPES, m.id)
      return null
    }

    default:
      return json({ error: 'Unknown op' }, 400)
  }
}

export default {
  async fetch(request: Request): Promise<Response> {
    const role = roleFor(request)
    if (!role) return json({ error: 'Unauthorized' }, 401)

    try {
      if (request.method === 'GET') {
        const raw = new URL(request.url).searchParams.get('since')
        const since = raw !== null && /^\d+$/.test(raw) ? Number(raw) : undefined
        return json(await readState(role, since))
      }

      if (request.method === 'POST') {
        if (role !== 'editor') return json({ error: 'This passphrase is view-only' }, 403)
        const mutation = (await request.json().catch(() => null)) as MiseMutation | null
        if (!mutation || typeof mutation !== 'object') return json({ error: 'Bad request' }, 400)
        const error = await apply(mutation)
        if (error) return error
        await redis().incr(VERSION)
        return json(await readState(role))
      }

      return json({ error: 'Method not allowed' }, 405)
    } catch (error) {
      console.error('mise api error', error)
      return json({ error: 'Server error' }, 500)
    }
  },
}
