<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { formatQuantity, scaleQuantity, type Ingredient, type Recipe } from '../../shared/mise'
import { hostOf, minutesLabel } from './format'

const props = defineProps<{ recipe: Recipe; editable: boolean }>()
const emit = defineEmits<{ edit: []; tag: [tag: string] }>()

/* ---------- Scaling ---------- */
const servings = ref(props.recipe.servings ?? 1)
const scaled = computed(() => !!props.recipe.servings && servings.value !== props.recipe.servings)
const factor = computed(() => (props.recipe.servings ? servings.value / props.recipe.servings : 1))
function step(by: number) {
  servings.value = Math.max(1, Math.min(500, servings.value + by))
}

function amount(ing: Ingredient): string {
  const qty = props.recipe.servings ? scaleQuantity(ing.qty, props.recipe.servings, servings.value) : ing.qty
  return [qty === null ? '' : formatQuantity(qty), ing.unit].filter(Boolean).join(' ')
}

/* ---------- Ingredient groups ---------- */
const groups = computed(() => {
  const out: { name: string; items: { ing: Ingredient; index: number }[] }[] = []
  props.recipe.ingredients.forEach((ing, index) => {
    const last = out[out.length - 1]
    if (last && last.name === ing.group) last.items.push({ ing, index })
    else out.push({ name: ing.group, items: [{ ing, index }] })
  })
  return out
})

/* ---------- Tap to tick off while cooking ---------- */
const gotIngredients = ref(new Set<number>())
const doneSteps = ref(new Set<number>())
function flip(set: Set<number>, i: number) {
  if (set.has(i)) set.delete(i)
  else set.add(i)
}

watch(
  () => props.recipe.id,
  () => {
    servings.value = props.recipe.servings ?? 1
    gotIngredients.value = new Set()
    doneSteps.value = new Set()
  },
)

/* ---------- Keep the screen on ---------- */
const canWake = typeof navigator !== 'undefined' && 'wakeLock' in navigator
const awake = ref(false)
let sentinel: WakeLockSentinel | null = null

async function requestWake() {
  try {
    sentinel = await navigator.wakeLock.request('screen')
    sentinel.addEventListener('release', () => {
      sentinel = null
    })
  } catch {
    awake.value = false
  }
}

async function toggleAwake() {
  awake.value = !awake.value
  if (awake.value) await requestWake()
  else await sentinel?.release()
}

// The browser drops the lock when the tab is hidden; take it back on return.
const onVisible = () => {
  if (awake.value && !sentinel && document.visibilityState === 'visible') void requestWake()
}
document.addEventListener('visibilitychange', onVisible)
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisible)
  void sentinel?.release()
})

const times = computed(() => {
  const { prepMinutes: prep, cookMinutes: cook } = props.recipe
  const list: string[] = []
  if (prep) list.push(`Prep ${minutesLabel(prep)}`)
  if (cook) list.push(`Cook ${minutesLabel(cook)}`)
  if (prep && cook) list.push(`Total ${minutesLabel(prep + cook)}`)
  return list
})

const updated = computed(() =>
  new Date(props.recipe.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }),
)
</script>

<template>
  <article class="recipe">
    <nav class="bar">
      <a href="#/" class="bar__back">← Recipes</a>
      <button v-if="editable" type="button" class="btn btn--quiet" @click="emit('edit')">Edit</button>
    </nav>

    <img v-if="recipe.image" :src="recipe.image" alt="" class="hero" referrerpolicy="no-referrer" />

    <header class="head">
      <h1>{{ recipe.title }}</h1>
      <p v-if="recipe.description" class="desc">{{ recipe.description }}</p>
      <p v-if="times.length" class="times">{{ times.join(' · ') }}</p>
      <div v-if="recipe.tags.length" class="tags">
        <button v-for="tag in recipe.tags" :key="tag" type="button" class="chip" @click="emit('tag', tag)">
          {{ tag }}
        </button>
      </div>
    </header>

    <div class="tools">
      <div v-if="recipe.servings" class="stepper" role="group" aria-label="Servings">
        <button type="button" aria-label="Fewer servings" :disabled="servings <= 1" @click="step(-1)">−</button>
        <span class="stepper__value">
          <strong>{{ servings }}</strong> {{ servings === 1 ? 'serving' : 'servings' }}
        </span>
        <button type="button" aria-label="More servings" @click="step(1)">+</button>
      </div>
      <button v-if="scaled" type="button" class="link" @click="servings = recipe.servings ?? 1">
        Reset (×{{ formatQuantity(factor) }})
      </button>
      <button
        v-if="canWake"
        type="button"
        class="toggle"
        :class="{ 'toggle--on': awake }"
        :aria-pressed="awake"
        @click="toggleAwake"
      >
        <span class="toggle__dot" />
        Keep screen on
      </button>
    </div>

    <section v-if="recipe.ingredients.length" class="block">
      <h2>Ingredients</h2>
      <div v-for="(group, g) in groups" :key="g" class="group">
        <h3 v-if="group.name">{{ group.name }}</h3>
        <ul class="ingredients">
          <li
            v-for="{ ing, index } in group.items"
            :key="index"
            :class="{ done: gotIngredients.has(index) }"
            @click="flip(gotIngredients, index)"
          >
            <span class="check" aria-hidden="true" />
            <span>
              <strong v-if="amount(ing)" class="amt" :class="{ 'amt--scaled': scaled && ing.qty !== null }">{{
                amount(ing)
              }}</strong>
              {{ ing.item }}<span v-if="ing.note" class="note">, {{ ing.note }}</span>
            </span>
          </li>
        </ul>
      </div>
    </section>

    <section v-if="recipe.steps.length" class="block">
      <h2>Steps</h2>
      <ol class="steps">
        <li
          v-for="(text, i) in recipe.steps"
          :key="i"
          :class="{ done: doneSteps.has(i) }"
          @click="flip(doneSteps, i)"
        >
          <span class="steps__n">{{ i + 1 }}</span>
          <p>{{ text }}</p>
        </li>
      </ol>
    </section>

    <section v-if="recipe.notes" class="block">
      <h2>Notes</h2>
      <p class="notes">{{ recipe.notes }}</p>
    </section>

    <footer class="foot">
      <p v-if="recipe.sourceUrl || recipe.sourceText">
        From
        <a v-if="recipe.sourceUrl" :href="recipe.sourceUrl" target="_blank" rel="noopener">{{
          recipe.sourceText || hostOf(recipe.sourceUrl)
        }}</a>
        <template v-else>{{ recipe.sourceText }}</template>
      </p>
      <p>Updated {{ updated }}<template v-if="recipe.updatedBy"> by {{ recipe.updatedBy }}</template></p>
    </footer>
  </article>
</template>

<style scoped>
.bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-block: 14px;
}

.bar__back {
  color: var(--muted);
  font-weight: 600;
  text-decoration: none;
  padding: 8px 0;
}

.hero {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 10;
  object-fit: cover;
  border-radius: var(--radius);
  margin-bottom: 18px;
  background: var(--line);
}

.head h1 {
  font-family: var(--serif);
  font-size: clamp(30px, 8vw, 44px);
  line-height: 1.05;
  letter-spacing: -0.01em;
  margin: 4px 0 10px;
}

.desc {
  margin: 0 0 10px;
  color: var(--ink-soft);
  font-size: 17px;
  white-space: pre-line;
}

.times {
  margin: 0 0 12px;
  color: var(--muted);
  font-size: 15px;
}

.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.tools {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 14px;
  margin: 18px -20px 0;
  padding: 10px 20px;
  background: color-mix(in srgb, var(--bg) 92%, transparent);
  backdrop-filter: blur(8px);
  border-bottom: 1px solid var(--line);
}

.stepper {
  display: inline-flex;
  align-items: center;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 999px;
}

.stepper button {
  width: 44px;
  height: 44px;
  border: 0;
  background: none;
  color: var(--accent);
  font-size: 24px;
  line-height: 1;
  cursor: pointer;
}

.stepper button:disabled {
  color: var(--line);
}

.stepper__value {
  min-width: 96px;
  text-align: center;
  font-size: 15px;
}

.link {
  border: 0;
  background: none;
  color: var(--accent);
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  padding: 8px 0;
}

.toggle {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--ink-soft);
  border-radius: 999px;
  padding: 10px 14px;
  font: inherit;
  font-size: 14px;
  cursor: pointer;
}

.toggle__dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--line);
}

.toggle--on {
  border-color: var(--herb);
  color: var(--herb);
}

.toggle--on .toggle__dot {
  background: var(--herb);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--herb) 25%, transparent);
}

.block {
  margin-top: 28px;
}

.block h2 {
  font-family: var(--serif);
  font-size: 24px;
  margin: 0 0 10px;
}

.group + .group {
  margin-top: 14px;
}

.group h3 {
  margin: 0 0 4px;
  font-size: 13px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--muted);
}

.ingredients {
  list-style: none;
  margin: 0;
  padding: 0;
}

.ingredients li {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 11px 0;
  border-bottom: 1px solid var(--line);
  font-size: 18px;
  line-height: 1.4;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.check {
  flex: none;
  width: 22px;
  height: 22px;
  margin-top: 2px;
  border: 2px solid var(--line-strong);
  border-radius: 6px;
}

.done .check {
  background: var(--herb);
  border-color: var(--herb);
  box-shadow: inset 0 0 0 3px var(--surface);
}

.ingredients li.done > span:last-child {
  color: var(--muted);
  text-decoration: line-through;
  text-decoration-color: var(--line-strong);
}

.amt {
  font-weight: 700;
}

.amt--scaled {
  color: var(--accent);
}

.note {
  color: var(--muted);
}

.steps {
  list-style: none;
  margin: 0;
  padding: 0;
}

.steps li {
  display: flex;
  gap: 14px;
  padding: 14px 0;
  border-bottom: 1px solid var(--line);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.steps__n {
  flex: none;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 700;
  font-size: 15px;
}

.steps p {
  margin: 2px 0 0;
  font-size: 18px;
  line-height: 1.5;
  white-space: pre-line;
}

.steps li.done p {
  color: var(--muted);
}

.steps li.done .steps__n {
  background: var(--herb);
  color: var(--surface);
}

.notes {
  margin: 0;
  font-size: 17px;
  line-height: 1.5;
  white-space: pre-line;
}

.foot {
  margin-top: 32px;
  color: var(--muted);
  font-size: 14px;
}

.foot p {
  margin: 4px 0;
}

.foot a {
  color: inherit;
}
</style>
