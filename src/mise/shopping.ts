import { formatQuantity, scaleQuantity, type Recipe } from '../../shared/mise'

export interface ShopEntry {
  recipe: Recipe
  /** Servings to cook, or null for the recipe as written */
  servings: number | null
}

export interface ShopLine {
  key: string
  qty: number | null
  unit: string
  item: string
  /** Recipe titles that need it */
  from: string[]
  /** Things most kitchens already have; start unticked */
  staple: boolean
  text: string
}

/** Pantry basics that rarely need buying. */
const STAPLE =
  /^(water|ice|(kosher |sea |table |flaky sea )?salt|(ground )?(black )?pepper|salt and pepper|(neutral |canola |vegetable |olive |extra virgin olive )?oil( \(.*\))?)$/i

const UNIT_ALIASES: Record<string, string> = {
  c: 'cup',
  cups: 'cup',
  tablespoon: 'tbsp',
  tablespoons: 'tbsp',
  tbs: 'tbsp',
  tbl: 'tbsp',
  tbsps: 'tbsp',
  teaspoon: 'tsp',
  teaspoons: 'tsp',
  tsps: 'tsp',
  ounce: 'oz',
  ounces: 'oz',
  pound: 'lb',
  pounds: 'lb',
  lbs: 'lb',
  grams: 'g',
  gram: 'g',
  cloves: 'clove',
  'large cloves': 'large clove',
  cans: 'can',
  pinches: 'pinch',
}

/** "T" is a tablespoon and "t" a teaspoon, so check case before lowercasing. */
function unitKey(unit: string): string {
  if (unit === 'T') return 'tbsp'
  if (unit === 't') return 'tsp'
  const lower = unit.toLowerCase().replace(/\.$/, '')
  return UNIT_ALIASES[lower] ?? lower
}

function unitLabel(key: string, qty: number | null): string {
  if (key === 'cup' && qty !== null && qty > 1) return 'cups'
  if ((key === 'clove' || key === 'large clove' || key === 'can') && qty !== null && qty > 1) return `${key}s`
  return key
}

/** Things you buy whole: you can't buy ⅔ of an onion or a can, so these round up. */
const COUNTED = /^(|clove|large clove|large|medium|small|piece|pieces|head|bunch|stick|slice|jar|package|pkg|.*\bcan)$/

const isCounted = (unit: string) => COUNTED.test(unit)

/**
 * Every ingredient across the entries, scaled to each entry's servings and
 * combined where the item and unit match ("2 cups water" + "1 cup water").
 */
export function shoppingLines(entries: ShopEntry[]): ShopLine[] {
  const lines = new Map<string, ShopLine>()
  for (const { recipe, servings } of entries) {
    for (const ing of recipe.ingredients) {
      const qty = servings && recipe.servings ? scaleQuantity(ing.qty, recipe.servings, servings) : ing.qty
      const unit = unitKey(ing.unit)
      const item = ing.item.trim()
      const key = `${item.toLowerCase()}|${unit}`
      const line = lines.get(key)
      if (line) {
        line.qty = line.qty === null ? qty : qty === null ? line.qty : line.qty + qty
        if (!line.from.includes(recipe.title)) line.from.push(recipe.title)
      } else {
        lines.set(key, { key, qty, unit, item, from: [recipe.title], staple: STAPLE.test(item), text: '' })
      }
    }
  }
  return [...lines.values()]
    .map((line) => (line.qty !== null && isCounted(line.unit) ? { ...line, qty: Math.ceil(line.qty - 0.01) } : line))
    .map((line) => ({
      ...line,
      text: [line.qty === null ? '' : formatQuantity(line.qty), unitLabel(line.unit, line.qty), line.item]
        .filter(Boolean)
        .join(' '),
    }))
    .sort((a, b) => Number(a.staple) - Number(b.staple) || a.item.localeCompare(b.item))
}
