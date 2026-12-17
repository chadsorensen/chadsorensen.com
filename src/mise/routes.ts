import { isId, type Recipe } from '../../shared/mise'
import { fold } from './format'

/**
 * Clean URLs for Mise:
 *   /mise/                list
 *   /mise/plan            this week
 *   /mise/new             new recipe
 *   /mise/<slug>          a recipe, e.g. /mise/orange-shell
 *   /mise/<slug>/edit     edit it
 *   /mise/r/<id>          a recipe by id (always works, even after a rename)
 * vercel.json (and a dev-server plugin in vite.config.ts) serve index.html for all of them.
 */
export const BASE = '/mise/'

export type Route =
  | { name: 'list' }
  | { name: 'plan' }
  | { name: 'new' }
  | { name: 'recipe' | 'edit'; key: string }

const RESERVED = new Set(['new', 'plan', 'r', 'api', 'assets'])

export const slugify = (title: string) =>
  fold(title)
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'recipe'

/** id -> slug. The oldest recipe keeps the plain slug; later duplicates get -2, -3… */
export function slugMap(recipes: Recipe[]): Map<string, string> {
  const out = new Map<string, string>()
  const taken = new Set(RESERVED)
  for (const r of [...recipes].sort((a, b) => a.createdAt - b.createdAt)) {
    const base = slugify(r.title)
    let slug = base
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`
    taken.add(slug)
    out.set(r.id, slug)
  }
  return out
}

export function parsePath(pathname: string): Route {
  const parts = pathname
    .replace(/^\/mise\/?/, '')
    .split('/')
    .filter(Boolean)
    .map((p) => decodeURIComponent(p))
  if (!parts.length) return { name: 'list' }
  if (parts[0] === 'plan' && parts.length === 1) return { name: 'plan' }
  if (parts[0] === 'new' && parts.length === 1) return { name: 'new' }
  // /mise/r/<id> and /mise/r/<id>/edit
  if (parts[0] === 'r' && parts[1] && isId(parts[1])) parts.shift()
  const [key, action] = parts
  return { name: action === 'edit' ? 'edit' : 'recipe', key: key! }
}

/** Turns an old #/… link (before clean URLs) into its path, or null. */
export function fromLegacyHash(hash: string): string | null {
  if (!hash.startsWith('#/')) return null
  return BASE + hash.slice(2)
}
