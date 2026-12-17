<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { canEdit, isId, type Recipe, type RecipeFields } from '../../shared/mise'
import { fold, initialOf, isoDay, minutesLabel, tintFor } from './format'
import PlanView from './PlanView.vue'
import ShoppingSheet from './ShoppingSheet.vue'
import type { ShopEntry } from './shopping'
import RecipeForm from './RecipeForm.vue'
import RecipeView from './RecipeView.vue'
import { BASE, fromLegacyHash, parsePath, slugMap, type Route } from './routes'
import { useMise } from './useMise'

/* ---------- Toast ---------- */
const toast = ref('')
let toastTimer: ReturnType<typeof setTimeout> | undefined
function say(message: string) {
  toast.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toast.value = ''), 4000)
}

const {
  recipes,
  plan,
  role,
  sync,
  wrongPassphrase,
  me,
  save,
  remove,
  planRecipe,
  updatePlan,
  unplan,
  sendToShopper,
  unlock,
  lock,
  rename,
} = useMise(say)
const editor = computed(() => canEdit(role.value))

/* ---------- Routes (clean URLs; see routes.ts) ---------- */
// Old #/… links from before clean URLs still work.
const legacy = fromLegacyHash(location.hash)
if (legacy) history.replaceState(null, '', legacy)
else if (location.pathname === '/mise') history.replaceState(null, '', BASE + location.search)

const route = ref<Route>(parsePath(location.pathname))
let listScroll = 0

function go(path: string, replace = false) {
  if (path === location.pathname) return
  history[replace ? 'replaceState' : 'pushState'](null, '', path)
  route.value = parsePath(path)
}

const onPop = () => {
  const old = fromLegacyHash(location.hash)
  if (old) history.replaceState(null, '', old)
  route.value = parsePath(location.pathname)
}

/** Same-origin links under /mise/ navigate in place instead of reloading the page. */
function onLinkClick(e: MouseEvent) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  const a = (e.target as Element | null)?.closest('a')
  if (!a || a.target || a.hasAttribute('download')) return
  const url = new URL(a.href, location.href)
  if (url.origin !== location.origin || !url.pathname.startsWith(BASE) || /\.[a-z0-9]+$/i.test(url.pathname)) return
  e.preventDefault()
  go(url.pathname)
}

watch(route, async (next, prev) => {
  if (prev?.name === 'list') listScroll = scrollY
  await nextTick()
  scrollTo(0, next.name === 'list' ? listScroll : 0)
})

onMounted(() => {
  addEventListener('popstate', onPop)
  addEventListener('hashchange', onPop)
})
onBeforeUnmount(() => {
  removeEventListener('popstate', onPop)
  removeEventListener('hashchange', onPop)
})

const slugs = computed(() => slugMap(recipes.value))
const bySlug = computed(() => new Map([...slugs.value].map(([id, slug]) => [slug, id])))
const pathFor = (id: string) => BASE + (slugs.value.get(id) ?? `r/${id}`)

const current = computed<Recipe | null>(() => {
  const r = route.value
  if (!('key' in r)) return null
  const id = bySlug.value.get(r.key) ?? (isId(r.key) ? r.key : null)
  return recipes.value.find((x) => x.id === id) ?? null
})

// Keep the address bar on the recipe's current slug (after a rename, or an /r/<id> link).
watch([current, route], () => {
  const r = route.value
  if (!current.value || !('key' in r)) return
  const want = pathFor(current.value.id) + (r.name === 'edit' ? '/edit' : '')
  if (location.pathname !== want) history.replaceState(null, '', want)
}, { immediate: true })

/* ---------- List: search + tag filter ---------- */
const query = ref('')
const activeTags = ref<string[]>([])

const tagCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const r of recipes.value) for (const t of r.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
})
const knownTags = computed(() => tagCounts.value.map(([t]) => t))

const haystacks = computed(
  () =>
    new Map(
      recipes.value.map((r) => [
        r.id,
        fold([r.title, r.description, r.tags.join(' '), r.ingredients.map((i) => i.item).join(' ')].join(' ')),
      ]),
    ),
)

const filtered = computed(() => {
  const words = fold(query.value).split(/\s+/).filter(Boolean)
  return recipes.value.filter(
    (r) =>
      activeTags.value.every((t) => r.tags.includes(t)) &&
      words.every((w) => haystacks.value.get(r.id)!.includes(w)),
  )
})

function showTag(tag: string) {
  activeTags.value = [tag]
  query.value = ''
  listScroll = 0
  go(BASE)
}

const totalTime = (r: Recipe) => (r.prepMinutes ?? 0) + (r.cookMinutes ?? 0)

const greeting = computed(() => {
  const h = new Date().getHours()
  const part = h < 5 ? 'Late night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
  return me.value ? `${part}, ${me.value}` : part
})

/* ---------- Meal plan + shopping ---------- */
const today = isoDay()
const tonight = computed(() =>
  plan.value
    .filter((e) => e.date === today)
    .map((e) => recipes.value.find((r) => r.id === e.recipeId))
    .filter((r): r is Recipe => !!r),
)
const upcomingCount = computed(() => plan.value.filter((e) => e.date >= today).length)
const plannedOn = computed(() =>
  current.value ? plan.value.filter((e) => e.recipeId === current.value!.id).map((e) => e.date) : [],
)

const shopping = ref<{ title: string; entries: ShopEntry[] } | null>(null)
function shopFor(recipe: Recipe, servings: number | null) {
  shopping.value = { title: `Shop for ${recipe.title}`, entries: [{ recipe, servings }] }
}

function planIt(recipe: Recipe, date: string, servings: number | null) {
  planRecipe(recipe.id, date, servings)
  say(`Planned ${recipe.title}`)
}

/* ---------- Unlock ---------- */
const passphrase = ref('')
const nameInput = ref(me.value)
async function submitUnlock() {
  if (!passphrase.value.trim()) return
  await unlock(passphrase.value, nameInput.value)
  passphrase.value = ''
}

function changeName() {
  const next = prompt('Your name (shown on recipes you save)', me.value)
  if (next !== null) rename(next)
}

/* ---------- Save / delete ---------- */
function saveRecipe(fields: RecipeFields): string | null {
  const result = save(fields, route.value.name === 'edit' ? current.value?.id : undefined)
  if ('error' in result) return result.error
  go(pathFor(result.id), true)
  return null
}

function deleteRecipe() {
  const r = current.value
  if (!r || !confirm(`Delete “${r.title}”? This can’t be undone.`)) return
  remove(r.id)
  go(BASE, true)
  say(`Deleted ${r.title}`)
}

function cancelEdit() {
  go(route.value.name === 'edit' && current.value ? pathFor(current.value.id) : BASE, true)
}
</script>

<template>
  <div class="wrap" @click="onLinkClick">
    <!-- Locked -->
    <main v-if="sync === 'locked'" class="pad unlock">
      <h1 class="logo">Mise<span>.</span></h1>
      <p class="lede">Everything in its place.</p>
      <form class="card" @submit.prevent="submitUnlock">
        <label for="name">Your name</label>
        <input id="name" v-model="nameInput" autocomplete="given-name" maxlength="40" />
        <label for="passphrase">Passphrase</label>
        <input
          id="passphrase"
          v-model="passphrase"
          type="password"
          autocomplete="current-password"
          enterkeyhint="go"
          required
        />
        <p v-if="wrongPassphrase" class="error">That passphrase didn't match. Check it and try again.</p>
        <button type="submit" class="btn btn--wide">Open</button>
      </form>
    </main>

    <template v-else>
      <!-- Recipe -->
      <main v-if="route.name === 'recipe'" class="pad">
        <RecipeView
          v-if="current"
          :recipe="current"
          :editable="editor"
          :planned-on="plannedOn"
          @edit="go(`${pathFor(current.id)}/edit`)"
          @tag="showTag"
          @plan="(date, servings) => planIt(current!, date, servings)"
          @shop="(servings) => shopFor(current!, servings)"
        />
        <p v-else class="empty">{{ sync === 'syncing' ? 'Loading…' : 'That recipe is gone.' }} <a :href="BASE">Back to recipes</a></p>
      </main>

      <!-- Meal plan -->
      <main v-else-if="route.name === 'plan'" class="pad">
        <PlanView
          :recipes="recipes"
          :plan="plan"
          :editable="editor"
          :plan-recipe="planRecipe"
          :update-plan="updatePlan"
          :unplan="unplan"
          :path-for="pathFor"
          @shop="(title, entries) => (shopping = { title, entries })"
        />
      </main>

      <!-- Add / edit -->
      <main v-else-if="(route.name === 'edit' || route.name === 'new') && editor" class="pad">
        <RecipeForm
          v-if="route.name === 'new' || current"
          :key="route.name === 'edit' ? current?.id : 'new'"
          :recipe="route.name === 'edit' ? current : null"
          :known-tags="knownTags"
          :save="saveRecipe"
          @cancel="cancelEdit"
          @remove="deleteRecipe"
        />
        <p v-else class="empty">Loading… <a :href="BASE">Back to recipes</a></p>
      </main>

      <!-- List -->
      <main v-else class="pad">
        <header class="top">
          <div class="top__title">
            <p class="hello">{{ greeting }}</p>
            <h1 class="logo">Mise<span>.</span></h1>
            <p v-if="recipes.length" class="count">
              {{ recipes.length }} {{ recipes.length === 1 ? 'recipe' : 'recipes' }}, all in their place
            </p>
          </div>
          <div class="top__right">
            <span v-if="sync === 'offline'" class="status">Offline</span>
            <button v-if="editor" type="button" class="chip" @click="changeName">{{ me || 'Add your name' }}</button>
            <span v-else class="status">View only</span>
            <button type="button" class="chip" title="Sign out on this device" @click="lock">Lock</button>
          </div>
        </header>

        <div class="search">
          <input v-model="query" type="search" placeholder="What are we making?" enterkeyhint="search" />
        </div>

        <a :href="`${BASE}plan`" class="week">
          <span class="week__label">This week</span>
          <span v-if="tonight.length" class="week__tonight">
            Tonight: <strong>{{ tonight.map((r) => r.title).join(' & ') }}</strong>
          </span>
          <span v-else-if="upcomingCount" class="week__tonight">{{ upcomingCount }} meals planned</span>
          <span v-else class="week__tonight">Plan some meals →</span>
        </a>

        <p v-if="activeTags.length" class="filter">
          Tagged <strong>{{ activeTags.join(' + ') }}</strong>
          <button type="button" class="linkbtn" @click="activeTags = []">Show all</button>
        </p>

        <p v-if="sync === 'syncing' && !recipes.length" class="empty">Loading recipes…</p>
        <div v-else-if="!recipes.length" class="empty">
          <p>No recipes yet.</p>
          <a v-if="editor" :href="`${BASE}new`" class="btn">Add your first recipe</a>
        </div>
        <p v-else-if="!filtered.length" class="empty">
          Nothing matches.
          <button type="button" class="linkbtn" @click="(query = ''), (activeTags = [])">Clear filters</button>
        </p>

        <ul v-else class="cards">
          <li v-for="r in filtered" :key="r.id" :style="{ '--tint': tintFor(r.title) }">
            <a :href="pathFor(r.id)" class="rcard">
              <span class="rcard__top">
                <img v-if="r.image" :src="r.image" alt="" loading="lazy" referrerpolicy="no-referrer" />
                <span v-else class="rcard__mono" aria-hidden="true">{{ initialOf(r.title) }}</span>
                <span v-if="totalTime(r)" class="rcard__time">{{ minutesLabel(totalTime(r)) }}</span>
              </span>
              <span class="rcard__body">
                <strong>{{ r.title }}</strong>
                <span class="rcard__meta">
                  {{ r.ingredients.length }} ingredients<template v-if="r.servings"> · serves {{ r.servings }}</template>
                </span>
              </span>
            </a>
          </li>
        </ul>

        <a v-if="editor && recipes.length" :href="`${BASE}new`" class="fab" aria-label="Add a recipe">+</a>
      </main>
    </template>

    <ShoppingSheet
      v-if="shopping"
      :title="shopping.title"
      :entries="shopping.entries"
      :editable="editor"
      :send="sendToShopper"
      @close="shopping = null"
    />

    <div v-if="toast" class="toast" role="status">{{ toast }}</div>
  </div>
</template>

<style>
/* Warm paper, tomato red for actions, basil green for "done". */
:root {
  --bg: #f7f3ec;
  --surface: #fffdf9;
  --ink: #221f1a;
  --ink-soft: #4a453d;
  --muted: #857e72;
  --line: #e8e1d5;
  --line-strong: #d3cabb;
  --accent: #c4452b;
  --accent-soft: #f8e4dc;
  --accent-ink: #9c3119;
  --herb: #4d7a3a;
  --rule: #d6e3ee;
  --margin: #e9a3a0;
  --dot: rgb(120 90 50 / 0.09);
  --radius: 14px;
  --serif: 'Fraunces', Georgia, serif;
  color-scheme: light dark;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #171512;
    --surface: #201d19;
    --ink: #f0ebe2;
    --ink-soft: #cfc8bc;
    --muted: #9a9284;
    --line: #322e28;
    --line-strong: #474137;
    --accent: #ec6a4c;
    --accent-soft: #3b231b;
    --accent-ink: #ff9d85;
    --herb: #7fb466;
    --rule: #2a3540;
    --margin: #6e3431;
    --dot: rgb(255 240 220 / 0.05);
  }
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  background:
    radial-gradient(var(--dot) 1px, transparent 1.2px) 0 0 / 16px 16px,
    var(--bg);
  color: var(--ink);
  font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
  font-size: 16px;
  -webkit-text-size-adjust: 100%;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 18px;
  border: 0;
  border-radius: 999px;
  background: var(--accent);
  color: #fff;
  font: inherit;
  font-weight: 700;
  text-decoration: none;
  cursor: pointer;
}

.btn--quiet {
  background: var(--surface);
  color: var(--ink);
  border: 1px solid var(--line-strong);
}

.btn--wide {
  width: 100%;
}

.btn--danger {
  background: none;
  color: var(--accent);
  border: 1px solid var(--accent-soft);
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  padding: 0 12px;
  border: 1px solid var(--line-strong);
  border-radius: 999px;
  background: var(--surface);
  color: var(--ink-soft);
  font: inherit;
  font-size: 14px;
  cursor: pointer;
  white-space: nowrap;
}

.chip small {
  color: var(--muted);
  font-size: 12px;
}

.chip--on {
  background: var(--ink);
  border-color: var(--ink);
  color: var(--bg);
}

.chip--on small {
  color: inherit;
  opacity: 0.7;
}
</style>

<style scoped>
.wrap {
  min-height: 100dvh;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) calc(env(safe-area-inset-bottom) + 96px)
    env(safe-area-inset-left);
}

.pad {
  max-width: 720px;
  margin: 0 auto;
  padding-inline: 20px;
}

.logo {
  margin: 0;
  font-family: var(--serif);
  font-size: 40px;
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1;
}

.logo span {
  color: var(--accent);
}

.unlock {
  padding-top: 18vh;
  max-width: 420px;
}

.lede {
  margin: 8px 0 24px;
  color: var(--muted);
  font-size: 18px;
}

.card {
  display: grid;
  gap: 8px;
  padding: 20px;
  border-radius: var(--radius);
  background: var(--surface);
  border: 1px solid var(--line);
}

.card label {
  font-size: 14px;
  font-weight: 700;
}

.card input {
  margin-bottom: 8px;
  padding: 12px 14px;
  border: 1px solid var(--line-strong);
  border-radius: 10px;
  background: var(--bg);
  color: var(--ink);
  font: inherit;
  font-size: 16px;
}

.error {
  margin: 0 0 8px;
  color: var(--accent-ink);
  font-weight: 600;
}

.top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-top: 28px;
}

.hello {
  margin: 0 0 4px;
  color: var(--muted);
  font-size: 15px;
}

.count {
  margin: 6px 0 0;
  font-family: var(--serif);
  font-style: italic;
  color: var(--ink-soft);
}

.top .logo {
  font-size: 56px;
}

.top__right {
  display: flex;
  align-items: center;
  gap: 6px;
}

.status {
  color: var(--muted);
  font-size: 13px;
}

.search {
  position: sticky;
  top: 0;
  z-index: 2;
  margin: 16px -20px 0;
  padding: 10px 20px;
  background: color-mix(in srgb, var(--bg) 92%, transparent);
  backdrop-filter: blur(8px);
}

.search input {
  width: 100%;
  padding: 13px 16px;
  border: 1px solid var(--line-strong);
  border-radius: 999px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: 16px;
}

.week {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin: 6px 0 8px;
  padding: 12px 16px;
  border-radius: 6px;
  background: var(--ink);
  color: var(--bg);
  text-decoration: none;
  box-shadow: 0 10px 22px -14px rgb(0 0 0 / 0.5);
}

.week__label {
  font-family: var(--serif);
  font-style: italic;
  font-weight: 700;
  font-size: 18px;
  white-space: nowrap;
}

.week__tonight {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  opacity: 0.85;
}

.filter {
  margin: 6px 0 4px;
  color: var(--muted);
  font-size: 14px;
}

.filter strong {
  color: var(--ink);
}

.cards {
  list-style: none;
  margin: 14px 0 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 20px 14px;
}

.rcard {
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 8px 8px 0;
  border-radius: 4px;
  overflow: hidden;
  background: var(--surface);
  color: inherit;
  text-decoration: none;
  border: 1px solid var(--line);
  box-shadow: 0 1px 3px rgb(60 40 20 / 0.08);
  transition: box-shadow 0.15s ease;
}

.rcard:hover,
.rcard:focus-visible {
  box-shadow: 0 4px 14px rgb(60 40 20 / 0.14);
}

.rcard__top {
  position: relative;
  display: grid;
  place-items: center;
  aspect-ratio: 5 / 4;
  border-radius: 2px;
  background:
    repeating-linear-gradient(135deg, rgb(255 255 255 / 0.08) 0 10px, transparent 10px 20px),
    var(--tint);
  overflow: hidden;
}

.rcard__top img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.rcard__mono {
  font-family: var(--serif);
  font-style: italic;
  font-weight: 700;
  font-size: 84px;
  line-height: 1;
  color: rgb(255 255 255 / 0.92);
  text-shadow: 0 3px 0 rgb(0 0 0 / 0.12);
  transform: translateY(4px);
}

.rcard__time {
  position: absolute;
  right: 8px;
  bottom: 8px;
  padding: 3px 8px;
  border-radius: 999px;
  background: rgb(0 0 0 / 0.35);
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  backdrop-filter: blur(4px);
}

.rcard__body {
  display: grid;
  gap: 4px;
  padding: 10px 4px 12px;
}

.rcard__body strong {
  font-family: var(--serif);
  font-size: 17px;
  font-weight: 600;
  line-height: 1.15;
}

.rcard__meta {
  color: var(--muted);
  font-size: 12px;
}

.empty {
  margin: 48px 0;
  text-align: center;
  color: var(--muted);
}

.empty a:not(.btn),
.linkbtn {
  color: var(--accent);
  font-weight: 600;
}

.linkbtn {
  border: 0;
  background: none;
  font: inherit;
  cursor: pointer;
}

.fab {
  position: fixed;
  right: calc(20px + env(safe-area-inset-right));
  bottom: calc(24px + env(safe-area-inset-bottom));
  width: 60px;
  height: 60px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: var(--accent);
  color: #fff;
  font-size: 32px;
  text-decoration: none;
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);
}

.toast {
  position: fixed;
  left: 50%;
  bottom: calc(100px + env(safe-area-inset-bottom));
  transform: translateX(-50%);
  max-width: calc(100% - 40px);
  padding: 12px 18px;
  border-radius: 12px;
  background: var(--ink);
  color: var(--bg);
  font-weight: 600;
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.2);
}
</style>
