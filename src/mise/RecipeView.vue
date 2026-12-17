<script setup lang="ts">
import { BASE } from './routes'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { formatQuantity, scaleQuantity, type Ingredient, type Recipe } from '../../shared/mise'
import { addDays, dayLabel, hostOf, initialOf, isoDay, minutesLabel, shortDay, dayNumber, tintFor } from './format'
import Sheet from './Sheet.vue'

const props = defineProps<{ recipe: Recipe; editable: boolean; plannedOn: string[] }>()
const emit = defineEmits<{
  edit: []
  tag: [tag: string]
  plan: [date: string, servings: number | null]
  shop: [servings: number | null]
}>()

/* ---------- Plan it / shop for it ---------- */
const today = isoDay()
const nextDays = Array.from({ length: 7 }, (_, i) => addDays(today, i))
const choosingDay = ref(false)
const currentServings = () => (props.recipe.servings ? servings.value : null)
function planOn(date: string) {
  emit('plan', date, currentServings())
  choosingDay.value = false
}
const upcoming = computed(() => props.plannedOn.filter((d) => d >= today).map((d) => dayLabel(d, today)))

/* ---------- Scaling ---------- */
const servings = ref(props.recipe.servings ?? 1)
const scaled = computed(() => !!props.recipe.servings && servings.value !== props.recipe.servings)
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

const tint = computed(() => tintFor(props.recipe.title))

const updated = computed(() =>
  new Date(props.recipe.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }),
)
</script>

<template>
  <article class="recipe" :style="{ '--tint': tint }">
    <header class="head">
      <nav class="bar">
        <a :href="BASE" class="bar__back">← Recipes</a>
        <button v-if="editable" type="button" class="bar__edit" @click="emit('edit')">Edit</button>
      </nav>
      <img v-if="recipe.image" :src="recipe.image" alt="" class="hero" referrerpolicy="no-referrer" />
      <span v-else class="head__mono" aria-hidden="true">{{ initialOf(recipe.title) }}</span>
      <h1>{{ recipe.title }}</h1>
      <p v-if="recipe.description" class="desc">{{ recipe.description }}</p>
      <p v-if="times.length" class="times">{{ times.join(' · ') }}</p>
    </header>

    <div v-if="recipe.tags.length" class="tags">
      <button v-for="tag in recipe.tags" :key="tag" type="button" class="tag" @click="emit('tag', tag)">
        #{{ tag }}
      </button>
    </div>

    <div class="actions">
      <button v-if="editable" type="button" class="action" @click="choosingDay = true">
        <span aria-hidden="true">📅</span> Plan it
      </button>
      <button type="button" class="action" @click="emit('shop', currentServings())">
        <span aria-hidden="true">🛒</span> Shop for this
      </button>
      <span v-if="upcoming.length" class="onplan">On the plan: {{ upcoming.join(', ') }}</span>
    </div>

    <div class="tools">
      <div v-if="recipe.servings" class="stepper" role="group" aria-label="Servings">
        <button type="button" aria-label="Fewer servings" :disabled="servings <= 1" @click="step(-1)">−</button>
        <button
          type="button"
          class="stepper__value"
          :class="{ 'stepper__value--scaled': scaled }"
          :disabled="!scaled"
          :title="scaled ? `Back to ${recipe.servings}` : undefined"
          @click="servings = recipe.servings ?? 1"
        >
          <strong>{{ servings }}</strong> {{ servings === 1 ? 'serving' : 'servings' }}
          <small v-if="scaled">↺</small>
        </button>
        <button type="button" aria-label="More servings" @click="step(1)">+</button>
      </div>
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

    <section v-if="recipe.ingredients.length" class="block indexcard">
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
    <Sheet v-if="choosingDay" title="Cook it when?" @close="choosingDay = false">
      <p v-if="recipe.servings" class="sheet-note">For {{ servings }} {{ servings === 1 ? 'serving' : 'servings' }}.</p>
      <div class="daygrid">
        <button v-for="d in nextDays" :key="d" type="button" class="daybtn" @click="planOn(d)">
          <small>{{ shortDay(d, today) }}</small>
          <strong>{{ dayNumber(d) }}</strong>
        </button>
      </div>
    </Sheet>
  </article>
</template>

<style scoped>
.head {
  position: relative;
  margin: 0 -20px;
  padding: 0 20px 26px;
  background:
    repeating-linear-gradient(135deg, rgb(255 255 255 / 0.07) 0 12px, transparent 12px 24px),
    var(--tint);
  color: #fffaf2;
  overflow: hidden;
  border-radius: 0 0 28px 28px;
}

.bar {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-block: 14px;
}

.bar__back {
  color: inherit;
  opacity: 0.9;
  font-weight: 600;
  text-decoration: none;
  padding: 8px 0;
}

.bar__edit {
  min-height: 40px;
  padding: 0 16px;
  border: 1.5px solid rgb(255 255 255 / 0.7);
  border-radius: 999px;
  background: rgb(255 255 255 / 0.12);
  color: inherit;
  font: inherit;
  font-weight: 700;
  cursor: pointer;
}

.head__mono {
  position: absolute;
  right: -10px;
  top: 10px;
  font-family: var(--serif);
  font-style: italic;
  font-weight: 700;
  font-size: 220px;
  line-height: 1;
  color: rgb(255 255 255 / 0.13);
  pointer-events: none;
}

.hero {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 16 / 10;
  object-fit: cover;
  border-radius: 14px;
  margin: 4px 0 18px;
  box-shadow: 0 10px 24px -12px rgb(0 0 0 / 0.5);
}

.head h1 {
  position: relative;
  font-family: var(--serif);
  font-size: clamp(36px, 10vw, 54px);
  line-height: 1;
  letter-spacing: -0.015em;
  margin: 18px 0 10px;
}

.desc {
  position: relative;
  margin: 0 0 10px;
  font-size: 17px;
  line-height: 1.4;
  opacity: 0.95;
  white-space: pre-line;
}

.times {
  position: relative;
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.02em;
  opacity: 0.85;
}

.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 14px;
}

.tag {
  border: 0;
  background: none;
  padding: 4px 2px;
  color: var(--tint);
  font: inherit;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
}

.action {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 40px;
  padding: 0 14px;
  border: 1.5px solid var(--tint);
  border-radius: 999px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
}

.onplan {
  color: var(--muted);
  font-size: 13px;
}

.sheet-note {
  margin: 0 0 12px;
  color: var(--muted);
}

.daygrid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  padding-bottom: 8px;
}

.daybtn {
  display: grid;
  gap: 2px;
  padding: 10px 0;
  border: 1px solid var(--line-strong);
  border-radius: 12px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  cursor: pointer;
}

.daybtn small {
  color: var(--muted);
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.daybtn strong {
  font-family: var(--serif);
  font-size: 24px;
}

.daybtn:first-child {
  border-color: var(--tint);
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
  color: var(--tint);
  font-size: 24px;
  line-height: 1;
  cursor: pointer;
}

.stepper button:disabled {
  color: var(--line);
}

.stepper .stepper__value {
  width: auto;
  min-width: 92px;
  padding: 0 4px;
  color: var(--ink);
  font-size: 15px;
}

.stepper .stepper__value:disabled {
  color: var(--ink);
  cursor: default;
}

.stepper .stepper__value--scaled {
  color: var(--tint);
}

.stepper__value small {
  font-size: 13px;
}

.link {
  border: 0;
  background: none;
  color: var(--tint);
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
  font-style: italic;
  font-size: 24px;
  margin: 0 0 10px;
}

.group + .group {
  margin-top: 14px;
}

.indexcard {
  position: relative;
  margin-left: -6px;
  margin-right: -6px;
  padding: 14px 16px 10px 40px;
  border-radius: 4px;
  background: var(--surface);
  box-shadow:
    0 1px 0 var(--line),
    0 14px 26px -16px rgb(60 40 20 / 0.45);
}

/* the red margin line of an index card */
.indexcard::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 26px;
  border-left: 2px solid var(--margin);
}

.indexcard h2 {
  padding-bottom: 8px;
  border-bottom: 2px solid var(--margin);
  color: var(--tint);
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
  border-bottom: 1px solid var(--rule);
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
  color: var(--tint);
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
  width: 34px;
  font-family: var(--serif);
  font-style: italic;
  font-weight: 700;
  font-size: 30px;
  line-height: 1;
  color: var(--tint);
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
  color: var(--herb);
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
