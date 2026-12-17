/**
 * Loads recipes into Mise from scripts/mise-seed.jsonl (one recipe per line,
 * already cleaned to the shape in shared/mise.ts). Skips any recipe whose
 * title is already in the box, so it's safe to run again.
 *
 *   npx vercel env pull .env.local
 *   node --env-file=.env.local scripts/seed-mise.mjs
 */
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Redis } from '@upstash/redis'

const RECIPES = 'mise:recipes'
const VERSION = 'mise:version'
const BY = 'Chad'

const redis = Redis.fromEnv()
const lines = (await readFile(new URL('./mise-seed.jsonl', import.meta.url), 'utf8')).split('\n').filter(Boolean)
const existing = Object.values((await redis.hgetall(RECIPES)) ?? {})
const taken = new Set(existing.map((r) => r.title.toLowerCase()))

let t = Date.now()
const fresh = {}
const skipped = []
for (const line of lines) {
  const r = JSON.parse(line)
  if (taken.has(r.title.toLowerCase())) {
    skipped.push(r.title)
    continue
  }
  const id = randomUUID()
  const now = t++
  fresh[id] = { id, ...r, createdAt: now, updatedAt: now, updatedBy: BY }
}

if (Object.keys(fresh).length) {
  await redis.hset(RECIPES, fresh)
  await redis.incr(VERSION)
}
console.log(`Added ${Object.keys(fresh).length} recipes.`)
if (skipped.length) console.log(`Skipped (already there): ${skipped.join(', ')}`)
