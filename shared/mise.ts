/** Shared between the /mise page and the api/mise function. */

/**
 * Who is signed in. Mise has two passphrases:
 *   MISE_EDIT_PASSPHRASE -> 'editor' (add, edit and remove recipes)
 *   MISE_VIEW_PASSPHRASE -> 'viewer' (read and cook only)
 */
export type MiseRole = 'editor' | 'viewer'

export const canEdit = (role: MiseRole | null | undefined) => role === 'editor'

export interface Ingredient {
  /** Amount for the recipe's base servings, or null for "to taste", "a pinch", etc. */
  qty: number | null
  /** Free text so anything works: "cup", "g", "cloves", "" */
  unit: string
  /** What it is: "all-purpose flour" */
  item: string
  /** Prep or extra detail: "sifted", "room temperature" */
  note: string
  /** Optional heading this line sits under: "For the sauce" */
  group: string
}

export interface Recipe {
  id: string
  title: string
  /** Optional short intro shown under the title, or '' */
  description: string
  /** Lowercased, unique, sorted: ["baking", "dessert"] */
  tags: string[]
  /** Servings the quantities are written for, or null if unknown (scaling is then off) */
  servings: number | null
  prepMinutes: number | null
  cookMinutes: number | null
  ingredients: Ingredient[]
  /** One entry per step, in order */
  steps: string[]
  notes: string
  /** https link the recipe came from, or '' */
  sourceUrl: string
  /** Free text when there is no link: "Grandma's card", "Salt Fat Acid Heat p. 112" */
  sourceText: string
  /** https photo, or '' */
  image: string
  createdAt: number
  updatedAt: number
  /** Name of whoever last saved it */
  updatedBy: string
}

/** A recipe put on a day of the meal plan. */
export interface PlanEntry {
  id: string
  /** YYYY-MM-DD, in the cook's own time zone */
  date: string
  recipeId: string
  /** Servings to cook, or null for the recipe's own amount */
  servings: number | null
  by: string
  createdAt: number
}

export interface MiseState {
  role: MiseRole
  /** Bumped on every change, so polls can ask "anything new since N?" */
  version: number
  recipes: Recipe[]
  plan: PlanEntry[]
  /** Only on the answer to a sendToShopper call */
  shopper?: { added: string[]; skipped: string[] }
}

/** GET /api/mise?since=N answers this when nothing changed. */
export interface MiseUnchanged {
  role: MiseRole
  version: number
  unchanged: true
}

export type MiseResponse = MiseState | MiseUnchanged

/** The editable parts of a recipe, as the form sends them. All optional on update. */
export type RecipeFields = Partial<
  Pick<
    Recipe,
    | 'title'
    | 'description'
    | 'tags'
    | 'servings'
    | 'prepMinutes'
    | 'cookMinutes'
    | 'ingredients'
    | 'steps'
    | 'notes'
    | 'sourceUrl'
    | 'sourceText'
    | 'image'
  >
>

export type MiseMutation =
  | ({ op: 'addRecipe'; id: string; by: string } & RecipeFields)
  | ({ op: 'updateRecipe'; id: string; by: string } & RecipeFields)
  | { op: 'removeRecipe'; id: string }
  | { op: 'addPlan'; id: string; date: string; recipeId: string; servings: number | null; by: string }
  | { op: 'updatePlan'; id: string; date?: string; servings?: number | null }
  | { op: 'removePlan'; id: string }
  /** Adds lines to the Shopper grocery list, skipping ones already on it. */
  | { op: 'sendToShopper'; titles: string[] }

export const MAX_RECIPES = 2000
export const MAX_TAGS = 20
export const MAX_INGREDIENTS = 100
export const MAX_STEPS = 60
export const MAX_PLAN = 300
/** Plan entries older than this many days are dropped. */
export const PLAN_KEEP_DAYS = 21

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)

/** Trims and collapses whitespace; null if not a string or longer than max. */
export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim().replace(/\s+/g, ' ')
  return text.length <= max ? text : null
}

/** Like cleanText but keeps line breaks (for notes and long steps). */
export function cleanMultiline(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const text = value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim().replace(/[ \t]+/g, ' '))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return text.length <= max ? text : null
}

export function cleanDate(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))
    ? value
    : null
}

/** Servings for a plan entry: a whole number 1–500, or null. undefined if invalid. */
export function cleanServings(value: unknown): number | null | undefined {
  if (value === null || value === undefined || value === '') return null
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 500 ? value : undefined
}

export const cleanTitle = (value: unknown) => {
  const title = cleanText(value, 200)
  return title ? title : null
}

export const cleanName = (value: unknown) => {
  const name = cleanText(value, 40)
  return name ? name : null
}

export function cleanTag(value: unknown): string | null {
  const tag = cleanText(value, 30)?.toLowerCase().replace(/^#/, '')
  return tag ? tag : null
}

export function cleanTags(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const tags = new Set<string>()
  for (const raw of value) {
    const tag = cleanTag(raw)
    if (!tag) return null
    tags.add(tag)
  }
  return tags.size <= MAX_TAGS ? [...tags].sort() : null
}

/** Whole or fractional positive number up to max, null for blank, undefined if invalid. */
function cleanNumber(value: unknown, max: number, whole = false): number | null | undefined {
  if (value === null || value === '') return null
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > max) return undefined
  if (whole && !Number.isInteger(value)) return undefined
  return value
}

/** Accepts "nytimes.com/…" or a full URL; always returns https, or '' for blank, or null if unusable. */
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

export function cleanIngredient(value: unknown): Ingredient | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const qty = cleanNumber(raw.qty ?? null, 100000)
  const unit = cleanText(raw.unit ?? '', 30)
  const item = cleanText(raw.item, 200)
  const note = cleanText(raw.note ?? '', 200)
  const group = cleanText(raw.group ?? '', 60)
  if (qty === undefined || unit === null || !item || note === null || group === null) return null
  return { qty, unit, item, note, group }
}

/** Validates the recipe form; returns the cleaned subset or an error message to show. */
export function cleanRecipeFields(input: RecipeFields): RecipeFields | string {
  const out: RecipeFields = {}
  if (input.title !== undefined) {
    const title = cleanTitle(input.title)
    if (!title) return 'Give the recipe a name'
    out.title = title
  }
  if (input.description !== undefined) {
    const description = cleanMultiline(input.description, 1000)
    if (description === null) return 'Description is too long'
    out.description = description
  }
  if (input.tags !== undefined) {
    const tags = cleanTags(input.tags)
    if (!tags) return `Tags must be short, up to ${MAX_TAGS}`
    out.tags = tags
  }
  if (input.servings !== undefined) {
    const servings = cleanNumber(input.servings, 500, true)
    if (servings === undefined) return 'Servings should be a whole number'
    out.servings = servings
  }
  for (const key of ['prepMinutes', 'cookMinutes'] as const) {
    if (input[key] !== undefined) {
      const minutes = cleanNumber(input[key], 60 * 24 * 7, true)
      if (minutes === undefined) return 'Times should be whole minutes'
      out[key] = minutes
    }
  }
  if (input.ingredients !== undefined) {
    if (!Array.isArray(input.ingredients) || input.ingredients.length > MAX_INGREDIENTS) {
      return `Up to ${MAX_INGREDIENTS} ingredients`
    }
    const ingredients: Ingredient[] = []
    for (const raw of input.ingredients) {
      const ingredient = cleanIngredient(raw)
      if (!ingredient) return 'Each ingredient needs a name, and amounts must be numbers'
      ingredients.push(ingredient)
    }
    out.ingredients = ingredients
  }
  if (input.steps !== undefined) {
    if (!Array.isArray(input.steps) || input.steps.length > MAX_STEPS) return `Up to ${MAX_STEPS} steps`
    const steps: string[] = []
    for (const raw of input.steps) {
      const step = cleanMultiline(raw, 2000)
      if (step === null) return 'A step is too long'
      if (step) steps.push(step)
    }
    out.steps = steps
  }
  if (input.notes !== undefined) {
    const notes = cleanMultiline(input.notes, 5000)
    if (notes === null) return 'Notes are too long'
    out.notes = notes
  }
  if (input.sourceUrl !== undefined) {
    const url = cleanUrl(input.sourceUrl)
    if (url === null) return "That source link doesn't look right"
    out.sourceUrl = url
  }
  if (input.sourceText !== undefined) {
    const text = cleanText(input.sourceText, 200)
    if (text === null) return 'Source is too long'
    out.sourceText = text
  }
  if (input.image !== undefined) {
    const image = cleanUrl(input.image)
    if (image === null) return "That photo link doesn't look right"
    out.image = image
  }
  return out
}

/** A blank recipe with the given fields filled in; used when adding. */
export function newRecipe(id: string, by: string, fields: RecipeFields, now = Date.now()): Recipe {
  return {
    id,
    title: fields.title ?? '',
    description: fields.description ?? '',
    tags: fields.tags ?? [],
    servings: fields.servings ?? null,
    prepMinutes: fields.prepMinutes ?? null,
    cookMinutes: fields.cookMinutes ?? null,
    ingredients: fields.ingredients ?? [],
    steps: fields.steps ?? [],
    notes: fields.notes ?? '',
    sourceUrl: fields.sourceUrl ?? '',
    sourceText: fields.sourceText ?? '',
    image: fields.image ?? '',
    createdAt: now,
    updatedAt: now,
    updatedBy: by,
  }
}

// ---------------------------------------------------------------------------
// Quantities: parse what people type, scale, and print kitchen-friendly fractions.

const UNICODE_FRACTIONS: Record<string, number> = {
  '¼': 1 / 4, '½': 1 / 2, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3,
  '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8, '⅙': 1 / 6, '⅚': 5 / 6,
}

/**
 * Reads "2", "1.5", "1/2", "1 1/2", "1½", "½" as a number.
 * Ranges like "2-3" use the first number. Returns null if it isn't a quantity.
 */
export function parseQuantity(text: string): number | null {
  let s = text.trim().replace(/\u2044/g, '/')
  s = s.split(/\s*(?:-|–|to)\s*(?=\d|[¼-¾⅐-⅞])/)[0] ?? s
  let total = 0
  let matched = false
  for (const part of s.split(/\s+|(?<=\d)(?=[¼-¾⅐-⅞])/)) {
    if (!part) continue
    if (part in UNICODE_FRACTIONS) {
      total += UNICODE_FRACTIONS[part]!
    } else if (/^\d+\/\d+$/.test(part)) {
      const [n, d] = part.split('/').map(Number) as [number, number]
      if (!d) return null
      total += n / d
    } else if (/^\d+(\.\d+)?$/.test(part) || /^\.\d+$/.test(part)) {
      total += Number(part)
    } else {
      return null
    }
    matched = true
  }
  return matched && total > 0 ? total : null
}

const NICE_FRACTIONS: [number, string][] = [
  [1 / 8, '⅛'], [1 / 4, '¼'], [1 / 3, '⅓'], [3 / 8, '⅜'], [1 / 2, '½'],
  [5 / 8, '⅝'], [2 / 3, '⅔'], [3 / 4, '¾'], [7 / 8, '⅞'],
]

/**
 * 1.5 -> "1½", 0.333 -> "⅓", 2.92 -> "2⅞". Snaps to the nearest eighth or third,
 * since that's what measuring cups and spoons can do. Tiny amounts stay decimal.
 */
export function formatQuantity(qty: number): string {
  if (qty < 0.1) return String(Math.round(qty * 100) / 100)
  let whole = Math.floor(qty)
  let best: [number, string] = [0, '']
  for (const option of [[0, ''] as [number, string], ...NICE_FRACTIONS, [1, ''] as [number, string]]) {
    if (Math.abs(qty - whole - option[0]) < Math.abs(qty - whole - best[0])) best = option
  }
  if (best[0] === 1) whole += 1
  if (!best[1]) return String(whole)
  return whole ? `${whole}${best[1]}` : best[1]
}

/** Amount of one ingredient for a target number of servings. */
export function scaleQuantity(qty: number | null, from: number | null, to: number): number | null {
  if (qty === null || !from || to <= 0) return qty
  return (qty * to) / from
}

/** "1½ cups flour, sifted": one ingredient line, scaled to `servings` if given. */
export function formatIngredient(ing: Ingredient, from: number | null = null, servings?: number): string {
  const qty = servings ? scaleQuantity(ing.qty, from, servings) : ing.qty
  const amount = [qty === null ? '' : formatQuantity(qty), ing.unit].filter(Boolean).join(' ')
  const line = [amount, ing.item].filter(Boolean).join(' ')
  return ing.note ? `${line}, ${ing.note}` : line
}

// ---------------------------------------------------------------------------
// Text <-> ingredients and steps, for the edit form and for pasted recipes.

const FRACTION_CHARS = '¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞'
const NUM = `(?:\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d+\\s*[${FRACTION_CHARS}]|\\d+(?:\\.\\d+)?|\\.\\d+|[${FRACTION_CHARS}])`
const QTY_RE = new RegExp(`^${NUM}(?:\\s*(?:-|–|to)\\s*${NUM})?`)

const UNITS = new Set([
  'cup', 'cups', 'c', 'tbsp', 'tbsps', 'tbs', 'tbl', 'tablespoon', 'tablespoons', 't', 'tsp', 'tsps',
  'teaspoon', 'teaspoons', 'oz', 'ounce', 'ounces', 'lb', 'lbs', 'pound', 'pounds', 'g', 'gram', 'grams',
  'kg', 'kilogram', 'kilograms', 'ml', 'milliliter', 'milliliters', 'l', 'liter', 'liters', 'litre', 'litres',
  'qt', 'quart', 'quarts', 'pt', 'pint', 'pints', 'gal', 'gallon', 'gallons', 'pinch', 'pinches', 'dash',
  'dashes', 'splash', 'handful', 'handfuls', 'clove', 'cloves', 'can', 'cans', 'jar', 'jars', 'package',
  'packages', 'pkg', 'stick', 'sticks', 'slice', 'slices', 'bunch', 'bunches', 'sprig', 'sprigs', 'head',
  'heads', 'piece', 'pieces', 'large', 'medium', 'small',
])
const TWO_WORD_UNITS = new Set(['fl oz', 'fluid ounce', 'fluid ounces'])
const SIZES = new Set(['large', 'medium', 'small', 'heaping', 'scant', 'level'])
const PACKING = /^(?:(?:firmly|loosely|lightly|well)\s+)?(?:packed|heaping|scant|level|rounded)$/i
/** Units that make sense with no number in front: "pinch of salt". */
const BARE_UNITS = new Set(['pinch', 'dash', 'splash', 'handful'])

/** "1 1/2 cups flour, sifted" -> { qty: 1.5, unit: 'cups', item: 'flour', note: 'sifted' } */
export function parseIngredientLine(line: string, group = ''): Ingredient | null {
  let rest = line.trim().replace(/^(?:[-*•▢□☐]|\[ ?\])\s*/, '')
  if (!rest) return null

  let qty: number | null = null
  const qtyMatch = rest.match(QTY_RE)
  if (qtyMatch) {
    qty = parseQuantity(qtyMatch[0])
    rest = rest.slice(qtyMatch[0].length).trim()
  }

  let unit = ''
  const words = rest.split(/\s+/)
  const two = words.slice(0, 2).join(' ').toLowerCase().replace(/\.$/, '')
  const one = (words[0] ?? '').toLowerCase().replace(/\.$/, '')
  if (words.length > 2 && TWO_WORD_UNITS.has(two)) {
    unit = words.slice(0, 2).join(' ')
    rest = words.slice(2).join(' ')
  } else if (
    words.length > 2 &&
    qty !== null &&
    SIZES.has(one) &&
    UNITS.has((words[1] ?? '').toLowerCase().replace(/\.$/, ''))
  ) {
    // "4 large cloves garlic": keep the size with the unit
    unit = words.slice(0, 2).join(' ').replace(/\.$/, '')
    rest = words.slice(2).join(' ')
  } else if (words.length > 1 && UNITS.has(one) && (qty !== null || BARE_UNITS.has(one))) {
    unit = words[0]!.replace(/\.$/, '')
    rest = words.slice(1).join(' ')
  }
  rest = rest.replace(/^of\s+/i, '').replace(/\s+\*\s*/, ', ')

  // The note is whatever follows the first comma that isn't inside parentheses.
  let depth = 0
  let cut = -1
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i]
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (ch === ',' && depth === 0) {
      cut = i
      break
    }
  }
  let item = (cut < 0 ? rest : rest.slice(0, cut)).trim()
  let note = cut < 0 ? '' : rest.slice(cut + 1).trim()
  // "½ cup packed, dried chiles": the word before the comma describes the measure, not the item
  if (note && PACKING.test(item)) {
    const comma = note.indexOf(',')
    const name = comma < 0 ? note : note.slice(0, comma)
    const restNote = comma < 0 ? '' : note.slice(comma + 1).trim()
    note = [item.toLowerCase(), restNote].filter(Boolean).join(', ')
    item = name.trim()
  }
  if (!item) return null
  return cleanIngredient({ qty, unit, item, note, group })
}

/**
 * One ingredient per line. A line ending in ":" (or starting with "#") starts a
 * group, e.g. "For the sauce:". Blank lines are ignored.
 */
export function parseIngredientText(text: string): Ingredient[] {
  const out: Ingredient[] = []
  let group = ''
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const heading = line.match(/^#+\s*(.+?)\s*:?$/) ?? line.match(/^([^,]{1,60}):$/)
    if (heading) {
      group = cleanText(heading[1], 60) ?? ''
      continue
    }
    const ingredient = parseIngredientLine(line, group)
    if (ingredient) out.push(ingredient)
  }
  return out
}

export function ingredientsToText(list: Ingredient[]): string {
  const lines: string[] = []
  let group = ''
  for (const ing of list) {
    if (ing.group !== group) {
      group = ing.group
      if (group) lines.push(`${lines.length ? '\n' : ''}${group}:`)
    }
    lines.push(formatIngredient(ing))
  }
  return lines.join('\n')
}

/** Steps separated by blank lines (or one per line if there are none). Strips "1." / "Step 1:" numbering. */
export function parseStepsText(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, '\n').trim()
  if (!normalized) return []
  const chunks = /\n\s*\n/.test(normalized) ? normalized.split(/\n\s*\n/) : normalized.split('\n')
  return chunks
    .map((chunk) => chunk.trim().replace(/^(?:step\s*)?\d+\s*[.):-]\s*/i, '').trim())
    .filter(Boolean)
}

export const stepsToText = (steps: string[]) => steps.join('\n\n')
