<script setup lang="ts">
import { computed, ref } from 'vue'
import type { PlanEntry, Recipe } from '../../shared/mise'
import { addDays, dayLabel, fold, initialOf, isoDay, tintFor } from './format'
import { BASE } from './routes'
import Sheet from './Sheet.vue'
import type { ShopEntry } from './shopping'

const props = defineProps<{
  recipes: Recipe[]
  plan: PlanEntry[]
  editable: boolean
  planRecipe: (recipeId: string, date: string, servings: number | null) => void
  updatePlan: (id: string, changes: { servings?: number | null; date?: string }) => void
  unplan: (id: string) => void
  pathFor: (id: string) => string
}>()
const emit = defineEmits<{ shop: [title: string, entries: ShopEntry[]] }>()

const today = isoDay()
const days = Array.from({ length: 7 }, (_, i) => addDays(today, i))
const lastDay = days[days.length - 1]!

const byId = computed(() => new Map(props.recipes.map((r) => [r.id, r])))

type Row = { entry: PlanEntry; recipe: Recipe }
const rowsFor = (match: (date: string) => boolean): Row[] =>
  props.plan
    .filter((e) => match(e.date))
    .map((entry) => ({ entry, recipe: byId.value.get(entry.recipeId)! }))
    .filter((row) => row.recipe)

const week = computed(() => days.map((date) => ({ date, rows: rowsFor((d) => d === date) })))
const later = computed(() => rowsFor((d) => d > lastDay))
const weekRows = computed(() => week.value.flatMap((d) => d.rows))

function shopWeek() {
  emit(
    'shop',
    'Shop for the week',
    weekRows.value.map(({ entry, recipe }) => ({ recipe, servings: entry.servings })),
  )
}

const servingsOf = ({ entry, recipe }: Row) => entry.servings ?? recipe.servings
function bump(row: Row, by: number) {
  const current = servingsOf(row)
  if (!current) return
  props.updatePlan(row.entry.id, { servings: Math.max(1, Math.min(500, current + by)) })
}

/* ---------- Pick a recipe for a day ---------- */
const pickingFor = ref<string | null>(null)
const query = ref('')
const choices = computed(() => {
  const words = fold(query.value).split(/\s+/).filter(Boolean)
  return props.recipes.filter((r) => words.every((w) => fold(`${r.title} ${r.tags.join(' ')}`).includes(w)))
})
function pick(recipe: Recipe) {
  if (pickingFor.value) props.planRecipe(recipe.id, pickingFor.value, recipe.servings)
  pickingFor.value = null
  query.value = ''
}
</script>

<template>
  <section class="plan">
    <nav class="bar">
      <a :href="BASE" class="bar__back">← Recipes</a>
    </nav>
    <h1 class="title">This week<span>.</span></h1>
    <p class="sub">
      {{ weekRows.length ? `${weekRows.length} ${weekRows.length === 1 ? 'meal' : 'meals'} planned` : 'Nothing planned yet.' }}
    </p>

    <ol class="days">
      <li v-for="{ date, rows } in week" :key="date" class="day" :class="{ 'day--today': date === today }">
        <header class="day__head">
          <h2>{{ dayLabel(date, today) }}</h2>
          <button v-if="editable" type="button" class="add" @click="pickingFor = date">+ Add</button>
        </header>
        <p v-if="!rows.length" class="empty">—</p>
        <ul v-else class="meals">
          <li v-for="row in rows" :key="row.entry.id" class="meal" :style="{ '--tint': tintFor(row.recipe.title) }">
            <a :href="pathFor(row.recipe.id)" class="meal__link">
              <span class="meal__mono" aria-hidden="true">{{ initialOf(row.recipe.title) }}</span>
              <span class="meal__title">{{ row.recipe.title }}</span>
            </a>
            <span v-if="servingsOf(row)" class="serves">
              <button v-if="editable" type="button" aria-label="Fewer" @click="bump(row, -1)">−</button>
              <span>{{ servingsOf(row) }}</span>
              <button v-if="editable" type="button" aria-label="More" @click="bump(row, 1)">+</button>
            </span>
            <button v-if="editable" type="button" class="x" aria-label="Remove from plan" @click="unplan(row.entry.id)">
              ×
            </button>
          </li>
        </ul>
      </li>
    </ol>

    <template v-if="later.length">
      <h2 class="later">Later</h2>
      <ul class="meals">
        <li v-for="row in later" :key="row.entry.id" class="meal" :style="{ '--tint': tintFor(row.recipe.title) }">
          <a :href="pathFor(row.recipe.id)" class="meal__link">
            <span class="meal__mono" aria-hidden="true">{{ initialOf(row.recipe.title) }}</span>
            <span class="meal__title">{{ row.recipe.title }} <small>{{ dayLabel(row.entry.date, today) }}</small></span>
          </a>
          <button v-if="editable" type="button" class="x" aria-label="Remove from plan" @click="unplan(row.entry.id)">
            ×
          </button>
        </li>
      </ul>
    </template>

    <div v-if="weekRows.length" class="shopbar">
      <button type="button" class="btn btn--wide" @click="shopWeek">🛒 Shop for the week</button>
    </div>

    <Sheet v-if="pickingFor" :title="`Add to ${dayLabel(pickingFor, today)}`" @close="pickingFor = null">
      <input v-model="query" class="find" type="search" placeholder="Find a recipe" />
      <ul class="pick">
        <li v-for="r in choices" :key="r.id">
          <button type="button" :style="{ '--tint': tintFor(r.title) }" @click="pick(r)">
            <span class="meal__mono" aria-hidden="true">{{ initialOf(r.title) }}</span>
            {{ r.title }}
          </button>
        </li>
      </ul>
    </Sheet>
  </section>
</template>

<style scoped>
.bar {
  padding-block: 14px;
}

.bar__back {
  color: var(--muted);
  font-weight: 600;
  text-decoration: none;
  padding: 8px 0;
}

.title {
  margin: 4px 0 0;
  font-family: var(--serif);
  font-size: 48px;
  line-height: 1;
}

.title span {
  color: var(--accent);
}

.sub {
  margin: 8px 0 18px;
  font-family: var(--serif);
  font-style: italic;
  color: var(--ink-soft);
}

.days {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 10px;
}

.day {
  min-width: 0;
  padding: 12px 14px;
  border-radius: 6px;
  background: var(--surface);
  box-shadow:
    0 1px 0 var(--line),
    0 10px 22px -16px rgb(60 40 20 / 0.45);
}

.day--today {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.day__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.day__head h2 {
  margin: 0;
  font-family: var(--serif);
  font-size: 20px;
}

.day--today .day__head h2 {
  color: var(--accent);
}

.add {
  min-height: 36px;
  padding: 0 12px;
  border: 1px dashed var(--line-strong);
  border-radius: 999px;
  background: none;
  color: var(--ink-soft);
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.empty {
  margin: 2px 0 0;
  color: var(--line-strong);
}

.meals {
  list-style: none;
  margin: 8px 0 0;
  padding: 0;
  display: grid;
  gap: 6px;
}

.meal {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}

.meal__link {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  color: inherit;
  text-decoration: none;
}

.meal__mono {
  flex: none;
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border-radius: 4px;
  background: var(--tint);
  color: #fff;
  font-family: var(--serif);
  font-style: italic;
  font-weight: 700;
  font-size: 20px;
}

.meal__title {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.meal__title small {
  color: var(--muted);
  font-weight: 400;
}

.serves {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  color: var(--muted);
  font-size: 14px;
}

.serves span {
  min-width: 22px;
  text-align: center;
  color: var(--ink);
  font-weight: 600;
}

.serves button,
.x {
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 50%;
  background: none;
  color: var(--muted);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}

.later {
  margin: 22px 0 0;
  font-family: var(--serif);
  font-size: 20px;
}

.shopbar {
  position: sticky;
  bottom: calc(12px + env(safe-area-inset-bottom));
  margin-top: 22px;
}

.shopbar .btn {
  box-shadow: 0 10px 24px -8px rgb(0 0 0 / 0.35);
}

.find {
  width: 100%;
  padding: 12px 16px;
  border: 1px solid var(--line-strong);
  border-radius: 999px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: 16px;
}

.pick {
  list-style: none;
  margin: 10px 0 0;
  padding: 0;
}

.pick button {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 8px 0;
  border: 0;
  border-bottom: 1px solid var(--line);
  background: none;
  color: var(--ink);
  font: inherit;
  font-size: 17px;
  text-align: left;
  cursor: pointer;
}
</style>
