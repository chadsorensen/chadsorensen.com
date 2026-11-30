/**
 * One-time import of the starting gift lists into Redis.
 *
 *   npx vercel env pull .env.local
 *   node --env-file=.env.local scripts/seed-dibs.mjs          # refuses if lists exist
 *   node --env-file=.env.local scripts/seed-dibs.mjs --force  # adds anyway
 */
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Redis } from '@upstash/redis'

const redis = Redis.fromEnv()
const seed = JSON.parse(await readFile(new URL('./dibs-seed.json', import.meta.url), 'utf8'))

if ((await redis.hlen('dibs:lists')) > 0 && !process.argv.includes('--force')) {
  console.error('dibs:lists already has lists. Re-run with --force to add these anyway.')
  process.exit(1)
}

let t = Date.now()
const lists = {}
const items = {}
for (const { key, name, date } of seed.lists) {
  const id = randomUUID()
  lists[id] = { id, name, date, createdAt: t++ }
  for (const item of seed.items[key] ?? []) {
    const itemId = randomUUID()
    items[itemId] = {
      id: itemId,
      listId: id,
      title: item.title,
      url: item.url ?? '',
      store: item.store ?? '',
      price: item.price ?? '',
      note: item.note ?? '',
      top: Boolean(item.top),
      status: 'open',
      by: null,
      createdAt: t++,
    }
  }
}

await redis.hset('dibs:lists', lists)
if (Object.keys(items).length) await redis.hset('dibs:items', items)
console.log(`Seeded ${Object.keys(lists).length} lists and ${Object.keys(items).length} items.`)
