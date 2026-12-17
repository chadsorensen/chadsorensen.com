/**
 * Loads recipes into Mise through the live API, from scripts/mise-seed.jsonl
 * (one recipe per line, in the shape of shared/mise.ts). Skips any recipe
 * whose title is already in the box, so it's safe to run again.
 *
 * Goes through /api/mise rather than Redis directly because Vercel won't
 * export the Upstash secrets to .env.local. Needs the editor passphrase:
 *
 *   MISE_EDIT_PASSPHRASE='…' node scripts/seed-mise.mjs
 *   MISE_URL=https://<preview>.vercel.app MISE_EDIT_PASSPHRASE='…' node scripts/seed-mise.mjs
 */
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

const BASE = (process.env.MISE_URL ?? 'https://chadsorensen.com').replace(/\/$/, '')
const PASS = process.env.MISE_EDIT_PASSPHRASE
const BY = 'Chad'

if (!PASS || PASS === '[SENSITIVE]') {
  console.error("Set MISE_EDIT_PASSPHRASE='…' (the editor passphrase) and run again.")
  process.exit(1)
}

async function api(body, url = `${BASE}/api/mise`, hops = 0) {
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${PASS}`, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
    // fetch drops the Authorization header when it follows a redirect to another
    // host (chadsorensen.com -> www.), so follow redirects by hand.
    redirect: 'manual',
  })
  const location = response.headers.get('location')
  if (response.status >= 300 && response.status < 400 && location && hops < 3) {
    return api(body, new URL(location, url).href, hops + 1)
  }
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(`${response.status} ${data.error ?? response.statusText}`)
  return data
}

const lines = (await readFile(new URL('./mise-seed.jsonl', import.meta.url), 'utf8')).split('\n').filter(Boolean)
const state = await api()
if (state.role !== 'editor') {
  console.error('That passphrase is view-only. Use the editor passphrase.')
  process.exit(1)
}
const taken = new Set(state.recipes.map((r) => r.title.toLowerCase()))

let added = 0
for (const line of lines) {
  const recipe = JSON.parse(line)
  if (taken.has(recipe.title.toLowerCase())) {
    console.log(`skip  ${recipe.title} (already there)`)
    continue
  }
  try {
    await api({ op: 'addRecipe', id: randomUUID(), by: BY, ...recipe })
    console.log(`added ${recipe.title}`)
    added++
  } catch (error) {
    console.error(`FAILED ${recipe.title}: ${error.message}`)
  }
}
console.log(`Done: ${added} added to ${BASE}/mise/`)
