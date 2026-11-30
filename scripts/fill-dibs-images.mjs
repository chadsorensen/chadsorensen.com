/**
 * Fills in product photos for gifts that have a link but no image yet.
 * Run from your own machine (home connections get blocked less than servers):
 *
 *   node --env-file=.env.seed scripts/fill-dibs-images.mjs
 *
 * Needs Node 23.6+ (imports the TypeScript lookup directly) and the
 * KV_REST_API_URL / KV_REST_API_TOKEN values, same as the seed script.
 */
import { Redis } from '@upstash/redis'
import { findProductImage } from '../api/_preview.ts'

const redis = Redis.fromEnv()
const items = Object.values((await redis.hgetall('dibs:items')) ?? {})
const todo = items.filter((i) => i.url && !i.image && !i.imageManual)

let found = 0
for (const item of todo) {
  const image = await findProductImage(item.url)
  // Re-read so we never clobber a change someone made while this ran.
  const current = await redis.hget('dibs:items', item.id)
  if (image && current && !current.image) {
    await redis.hset('dibs:items', { [item.id]: { ...current, image, imageManual: false } })
    found++
  }
  console.log(`${image ? '✓' : '·'} ${item.title}`)
}
console.log(`\nFound photos for ${found} of ${todo.length} gifts.`)
