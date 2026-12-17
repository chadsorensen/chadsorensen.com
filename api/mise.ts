import { randomUUID, timingSafeEqual } from 'node:crypto'
import { Redis } from '@upstash/redis'
import {
  MAX_PLAN,
  MAX_RECIPES,
  PLAN_KEEP_DAYS,
  cleanDate,
  cleanName,
  cleanRecipeFields,
  cleanServings,
  isId,
  newRecipe,
  type MiseMutation,
  type MiseResponse,
  type MiseRole,
  type MiseState,
  type PlanEntry,
  type Recipe,
} from '../shared/mise.js'
import { MAX_BATCH, MAX_ITEMS as MAX_SHOPPER_ITEMS, cleanTitle as cleanShopperTitle, type ShopperItem } from '../shared/shopper.js'

/**
 * Recipes and the meal plan for /mise.
 *
 * Recipes and plan entries live in Redis hashes (field = id), so edits from
 * different phones touch separate fields and can't overwrite each other. A
 * version counter lets the page's polls skip the download when nothing changed.
 *
 *   GET  /api/mise?since=N         -> MiseState, or MiseUnchanged if still at N
 *   POST /api/mise  { op, ... }    -> MiseState (editors only)
 *
 * `sendToShopper` writes straight into Shopper's list (same Redis store, same
 * item shape as api/shopper.ts), so it needs no Shopper passphrase.
 *
 * Every request needs `Authorization: Bearer <passphrase>`:
 *   MISE_EDIT_PASSPHRASE -> editor (can change recipes and the plan)
 *   MISE_VIEW_PASSPHRASE -> viewer (read only)
 */

const RECIPES = 'mise:recipes'
const PLAN = 'mise:plan'
const VERSION = 'mise:version'
const SHOPPER = 'shopper:items'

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
const byDate = (a: PlanEntry, b: PlanEntry) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt

/** YYYY-MM-DD for `days` ago (UTC; a day of slack either way doesn't matter here). */
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)

async function readState(role: MiseRole, since?: number): Promise<MiseResponse> {
  // Read the version first: if a write lands in between, the next poll just refetches.
  const version = Number((await redis().get<number>(VERSION)) ?? 0)
  if (since === version) return { role, version, unchanged: true }
  const [recipes, plan] = await Promise.all([
    redis().hgetall<Record<string, Recipe>>(RECIPES),
    redis().hgetall<Record<string, PlanEntry>>(PLAN),
  ])
  return {
    role,
    version,
    recipes: Object.values(recipes ?? {}).sort(byTitle),
    plan: Object.values(plan ?? {}).sort(byDate),
  }
}

/** Drops plan entries that are long past. Runs after plan writes, so it stays cheap. */
async function prunePlan() {
  const cutoff = daysAgo(PLAN_KEEP_DAYS)
  const plan = (await redis().hgetall<Record<string, PlanEntry>>(PLAN)) ?? {}
  const old = Object.values(plan)
    .filter((entry) => entry.date < cutoff)
    .map((entry) => entry.id)
  if (old.length) await redis().hdel(PLAN, ...old)
}

async function sendToShopper(raw: unknown): Promise<{ added: string[]; skipped: string[] } | Response> {
  if (!Array.isArray(raw)) return json({ error: 'Nothing to send' }, 400)
  const titles = raw.map(cleanShopperTitle).filter((t): t is string => !!t)
  if (!titles.length) return json({ error: 'Nothing to send' }, 400)

  const current = Object.values((await redis().hgetall<Record<string, ShopperItem>>(SHOPPER)) ?? {})
  const onList = new Set(current.filter((item) => !item.done).map((item) => item.title.toLowerCase()))
  const added: string[] = []
  const skipped: string[] = []
  for (const title of titles) {
    const key = title.toLowerCase()
    if (onList.has(key)) skipped.push(title)
    else {
      onList.add(key)
      added.push(title)
    }
  }
  const batch = added.slice(0, MAX_BATCH)
  if (current.length + batch.length > MAX_SHOPPER_ITEMS) return json({ error: 'The Shopper list is full' }, 409)

  // Same shape and ordering trick as api/shopper.ts: newest first, batch keeps its order.
  const now = Date.now()
  const items: Record<string, ShopperItem> = {}
  batch.forEach((title, i) => {
    const id = randomUUID()
    items[id] = { id, title, done: false, createdAt: now + (batch.length - i) }
  })
  if (batch.length) await redis().hset(SHOPPER, items)
  return { added: batch, skipped: [...skipped, ...added.slice(MAX_BATCH)] }
}

/** Applies one change. Returns an error response, an extra field for the answer, or null. */
async function apply(m: MiseMutation): Promise<Response | Partial<MiseState> | null> {
  if (m.op === 'sendToShopper') {
    const result = await sendToShopper(m.titles)
    return result instanceof Response ? result : { shopper: result }
  }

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
      // Take it off the plan too.
      const plan = (await redis().hgetall<Record<string, PlanEntry>>(PLAN)) ?? {}
      const ids = Object.values(plan)
        .filter((entry) => entry.recipeId === m.id)
        .map((entry) => entry.id)
      if (ids.length) await redis().hdel(PLAN, ...ids)
      return null
    }

    case 'addPlan': {
      const by = cleanName(m.by) ?? ''
      const date = cleanDate(m.date)
      const servings = cleanServings(m.servings)
      if (!date || servings === undefined || !isId(m.recipeId)) return json({ error: 'Invalid plan entry' }, 400)
      if (!(await redis().hexists(RECIPES, m.recipeId))) return json({ error: 'That recipe was deleted' }, 404)
      if ((await redis().hlen(PLAN)) >= MAX_PLAN) await prunePlan()
      if ((await redis().hlen(PLAN)) >= MAX_PLAN) return json({ error: 'The plan is full' }, 409)
      const entry: PlanEntry = { id: m.id, date, recipeId: m.recipeId, servings, by, createdAt: Date.now() }
      await redis().hsetnx(PLAN, m.id, entry)
      return null
    }

    case 'updatePlan': {
      const current = await redis().hget<PlanEntry>(PLAN, m.id)
      if (!current) return null
      const next = { ...current }
      if (m.date !== undefined) {
        const date = cleanDate(m.date)
        if (!date) return json({ error: 'Invalid date' }, 400)
        next.date = date
      }
      if (m.servings !== undefined) {
        const servings = cleanServings(m.servings)
        if (servings === undefined) return json({ error: 'Servings should be a whole number' }, 400)
        next.servings = servings
      }
      await redis().hset(PLAN, { [m.id]: next })
      return null
    }

    case 'removePlan': {
      await redis().hdel(PLAN, m.id)
      await prunePlan()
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
        const result = await apply(mutation)
        if (result instanceof Response) return result
        if (mutation.op !== 'sendToShopper') await redis().incr(VERSION)
        return json({ ...(await readState(role)), ...result })
      }

      return json({ error: 'Method not allowed' }, 405)
    } catch (error) {
      console.error('mise api error', error)
      return json({ error: 'Server error' }, 500)
    }
  },
}
