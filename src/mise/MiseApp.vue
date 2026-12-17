<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { canEdit, type Recipe, type RecipeFields } from '../../shared/mise'
import { fold, minutesLabel } from './format'
import RecipeForm from './RecipeForm.vue'
import RecipeView from './RecipeView.vue'
import { useMise } from './useMise'

/* ---------- Toast ---------- */
const toast = ref('')
let toastTimer: ReturnType<typeof setTimeout> | undefined
function say(message: string) {
  toast.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toast.value = ''), 4000)
}

const { recipes, role, sync, wrongPassphrase, me, save, remove, unlock, lock, rename } = useMise(say)
const editor = computed(() => canEdit(role.value))

/* ---------- Routes: #/  #/r/<id>  #/r/<id>/edit  #/new ---------- */
type Route = { name: 'list' } | { name: 'recipe' | 'edit'; id: string } | { name: 'new' }

function parse(hash: string): Route {
  const m = hash.match(/^#\/r\/([0-9a-f-]{36})(\/edit)?$/i)
  if (m) return { name: m[2] ? 'edit' : 'recipe', id: m[1]! }
  if (hash === '#/new') return { name: 'new' }
  return { name: 'list' }
}

const route = ref<Route>(parse(location.hash))
let listScroll = 0

function go(hash: string, replace = false) {
  if (replace) {
    history.replaceState(null, '', hash)
    route.value = parse(hash)
  } else {
    location.hash = hash
  }
}

const onHash = () => {
  route.value = parse(location.hash)
}

watch(route, async (next, prev) => {
  if (prev?.name === 'list') listScroll = scrollY
  await nextTick()
  scrollTo(0, next.name === 'list' ? listScroll : 0)
})

onMounted(() => addEventListener('hashchange', onHash))
onBeforeUnmount(() => removeEventListener('hashchange', onHash))

const current = computed<Recipe | null>(() => {
  const r = route.value
  return 'id' in r ? (recipes.value.find((x) => x.id === r.id) ?? null) : null
})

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

function toggleTag(tag: string) {
  activeTags.value = activeTags.value.includes(tag)
    ? activeTags.value.filter((t) => t !== tag)
    : [...activeTags.value, tag]
}

function showTag(tag: string) {
  activeTags.value = [tag]
  query.value = ''
  listScroll = 0
  go('#/')
}

const totalTime = (r: Recipe) => (r.prepMinutes ?? 0) + (r.cookMinutes ?? 0)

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
  const r = route.value
  const result = save(fields, r.name === 'edit' ? r.id : undefined)
  if ('error' in result) return result.error
  go(`#/r/${result.id}`, true)
  return null
}

function deleteRecipe() {
  const r = current.value
  if (!r || !confirm(`Delete “${r.title}”? This can’t be undone.`)) return
  remove(r.id)
  go('#/', true)
  say(`Deleted ${r.title}`)
}

function cancelEdit() {
  const r = route.value
  go(r.name === 'edit' ? `#/r/${r.id}` : '#/', true)
}
</script>

<template>
  <div class="wrap">
    <!-- Locked -->
    <main v-if="sync === 'locked'" class="pad unlock">
      <h1 class="logo">Mise<span>.</span></h1>
      <p class="lede">The family recipe box.</p>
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
        <RecipeView v-if="current" :recipe="current" :editable="editor" @edit="go(`#/r/${current.id}/edit`)" @tag="showTag" />
        <p v-else class="empty">{{ sync === 'syncing' ? 'Loading…' : 'That recipe is gone.' }} <a href="#/">Back to recipes</a></p>
      </main>

      <!-- Add / edit -->
      <main v-else-if="(route.name === 'edit' || route.name === 'new') && editor" class="pad">
        <RecipeForm
          v-if="route.name === 'new' || current"
          :key="route.name === 'edit' ? route.id : 'new'"
          :recipe="route.name === 'edit' ? current : null"
          :known-tags="knownTags"
          :save="saveRecipe"
          @cancel="cancelEdit"
          @remove="deleteRecipe"
        />
        <p v-else class="empty">Loading… <a href="#/">Back to recipes</a></p>
      </main>

      <!-- List -->
      <main v-else class="pad">
        <header class="top">
          <h1 class="logo">Mise<span>.</span></h1>
          <div class="top__right">
            <span v-if="sync === 'offline'" class="status">Offline</span>
            <button v-if="editor" type="button" class="chip" @click="changeName">{{ me || 'Add your name' }}</button>
            <span v-else class="status">View only</span>
            <button type="button" class="chip" title="Sign out on this device" @click="lock">Lock</button>
          </div>
        </header>

        <div class="search">
          <input v-model="query" type="search" placeholder="Search recipes or ingredients" enterkeyhint="search" />
        </div>

        <div v-if="tagCounts.length" class="tagrow">
          <button
            v-for="[tag, count] in tagCounts"
            :key="tag"
            type="button"
            class="chip"
            :class="{ 'chip--on': activeTags.includes(tag) }"
            @click="toggleTag(tag)"
          >
            {{ tag }} <small>{{ count }}</small>
          </button>
        </div>

        <p v-if="sync === 'syncing' && !recipes.length" class="empty">Loading recipes…</p>
        <div v-else-if="!recipes.length" class="empty">
          <p>No recipes yet.</p>
          <a v-if="editor" href="#/new" class="btn">Add your first recipe</a>
        </div>
        <p v-else-if="!filtered.length" class="empty">
          Nothing matches.
          <button type="button" class="linkbtn" @click="(query = ''), (activeTags = [])">Clear filters</button>
        </p>

        <ul v-else class="list">
          <li v-for="r in filtered" :key="r.id">
            <a :href="`#/r/${r.id}`" class="item">
              <img v-if="r.image" :src="r.image" alt="" loading="lazy" referrerpolicy="no-referrer" />
              <span class="item__text">
                <strong>{{ r.title }}</strong>
                <span v-if="r.description" class="item__desc">{{ r.description }}</span>
                <span class="item__meta">
                  <template v-if="totalTime(r)">{{ minutesLabel(totalTime(r)) }}</template>
                  <template v-if="totalTime(r) && r.tags.length"> · </template>
                  {{ r.tags.join(', ') }}
                </span>
              </span>
            </a>
          </li>
        </ul>

        <a v-if="editor && recipes.length" href="#/new" class="fab" aria-label="Add a recipe">+</a>
      </main>
    </template>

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
  }
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  background: var(--bg);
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
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 28px;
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

.tagrow {
  display: flex;
  gap: 6px;
  margin: 4px -20px 8px;
  padding: 4px 20px 8px;
  overflow-x: auto;
  scrollbar-width: none;
}

.list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.item {
  display: flex;
  gap: 14px;
  align-items: center;
  padding: 14px 0;
  border-bottom: 1px solid var(--line);
  color: inherit;
  text-decoration: none;
}

.item img {
  flex: none;
  width: 64px;
  height: 64px;
  border-radius: 10px;
  object-fit: cover;
  background: var(--line);
}

.item__text {
  display: grid;
  gap: 3px;
  min-width: 0;
}

.item strong {
  font-family: var(--serif);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.2;
}

.item__desc {
  color: var(--ink-soft);
  font-size: 15px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item__meta {
  color: var(--muted);
  font-size: 13px;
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
