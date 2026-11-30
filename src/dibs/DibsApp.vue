<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { hostOf, sameName, type DibsItem, type DibsList } from '../../shared/dibs'
import { getActiveList, setActiveList } from './api'
import { useDibs } from './useDibs'

/* ---------- Toast ---------- */

const toast = ref('')
let toastTimer: ReturnType<typeof setTimeout> | undefined
function say(message: string) {
  toast.value = message
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toast.value = ''), 3200)
}

const {
  state,
  sync,
  wrongPassphrase,
  me,
  addList,
  updateList,
  removeList,
  addItem,
  updateItem,
  removeItem,
  claim,
  markBought,
  release,
  unbuy,
  unlock,
  rename,
  lock,
} = useDibs(say)

/* ---------- Active list ---------- */

const lists = computed(() => state.value.lists)
const activeId = ref<string | null>(getActiveList())
const active = computed<DibsList | undefined>(
  () => lists.value.find((l) => l.id === activeId.value) ?? lists.value[0],
)
watch(active, (list) => setActiveList(list?.id ?? null))

function pickList(id: string) {
  activeId.value = id
  filter.value = 'open'
  query.value = ''
  void nextTick(() =>
    document.querySelector('.tab[aria-current="page"]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' }),
  )
}

const listItems = (id: string) => state.value.items.filter((i) => i.listId === id)
const all = computed(() => (active.value ? listItems(active.value.id) : []))
const counts = computed(() => ({
  open: all.value.filter((i) => i.status === 'open').length,
  claimed: all.value.filter((i) => i.status === 'claimed').length,
  bought: all.value.filter((i) => i.status === 'bought').length,
}))

/* ---------- Filters + search ---------- */

type Filter = 'open' | 'taken' | 'all'
const filterLabels: Record<Filter, string> = { open: 'Up for grabs', taken: 'Claimed', all: 'All' }
const filter = ref<Filter>('open')
const query = ref('')

/*
 * Gifts you just acted on stay put (same spot, same filter) until you switch
 * filter or list. Otherwise a claimed card vanishes under your finger and the
 * next one slides into its place, which makes accidental double-claims easy.
 */
const sticky = ref(new Set<string>())
const keep = (id: string) => (sticky.value = new Set(sticky.value).add(id))
watch([filter, activeId], () => (sticky.value = new Set()))

const visible = computed(() => {
  const q = query.value.trim().toLowerCase()
  return all.value
    .filter((i) => {
      if (q && !`${i.title} ${i.note} ${i.store}`.toLowerCase().includes(q)) return false
      if (sticky.value.has(i.id)) return true
      if (filter.value === 'open') return i.status === 'open'
      if (filter.value === 'taken') return i.status !== 'open'
      return true
    })
    .sort((a, b) => Number(b.top) - Number(a.top) || a.createdAt - b.createdAt)
})

const emptyMessage = computed(() => {
  if (!all.value.length) return 'Nothing on this list yet.'
  if (query.value) return 'Nothing matches that search.'
  if (filter.value === 'open') return 'Everything’s been claimed.'
  if (filter.value === 'taken') return 'Nothing claimed yet.'
  return ''
})

/* ---------- Display helpers ---------- */

// Photos that fail to load (expired, hotlink-blocked) just disappear.
const broken = ref(new Set<string>())
const hideImage = (id: string) => (broken.value = new Set(broken.value).add(id))
const photo = (item: DibsItem) => (item.image && !broken.value.has(item.id) ? item.image : '')

/** What the edit sheet previews: a pasted link, else the item's current photo. */
const sheetPhoto = computed(() => {
  const s = sheet.value
  if (s?.kind !== 'item') return ''
  const typed = form.value.image.trim()
  if (/^https:\/\/\S+$/i.test(typed)) return typed
  return s.item && !typed ? photo(s.item) : ''
})

function countdown(date: string): string {
  if (!date) return ''
  const target = new Date(`${date}T00:00:00`)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const days = Math.round((target.getTime() - today.getTime()) / 864e5)
  const label = target.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })
  if (days > 1) return `${label} · ${days} days to go`
  if (days === 1) return `${label} · tomorrow`
  if (days === 0) return `${label} · today!`
  return label
}

const isSearchLink = (url: string) => url.startsWith('https://www.google.com/search')
const storeLabel = (item: DibsItem) => item.store || (item.url && !isSearchLink(item.url) ? hostOf(item.url) : '')
const mine = (item: DibsItem) => sameName(item.by, me.value)
const initial = (item: DibsItem) => (item.by ?? '?').trim().charAt(0).toUpperCase()
const who = (item: DibsItem) => (mine(item) ? 'you' : item.by ?? 'someone')

const pct = (n: number) => (all.value.length ? `${(n / all.value.length) * 100}%` : '0%')

const subtitle = computed(() => {
  if (sync.value === 'locked') return 'Family gift lists'
  const open = state.value.items.filter((i) => i.status === 'open').length
  return `${open} ${open === 1 ? 'gift' : 'gifts'} up for grabs`
})

const statusLabel = computed(
  () => ({ locked: '', syncing: 'Syncing', ready: 'Synced', offline: 'Offline. Changes might not save' })[sync.value],
)

/* ---------- Unlock ---------- */

const passphrase = ref('')
const nameInput = ref(me.value)
async function submitUnlock() {
  if (passphrase.value.trim() && nameInput.value.trim()) {
    await unlock(passphrase.value, nameInput.value)
    passphrase.value = ''
  }
}

/* ---------- Sheets (item form, list form, name) ---------- */

type Sheet =
  | { kind: 'item'; item?: DibsItem }
  | { kind: 'list'; list?: DibsList }
  | { kind: 'name' }
const sheet = ref<Sheet | null>(null)
const confirmDelete = ref(false)

const form = ref({ title: '', url: '', store: '', price: '', note: '', top: false, image: '', name: '', date: '' })

async function open(next: Sheet) {
  confirmDelete.value = false
  const item = next.kind === 'item' ? next.item : undefined
  const list = next.kind === 'list' ? next.list : undefined
  form.value = {
    title: item?.title ?? '',
    // Only a hand-pasted photo shows in the field; auto-found ones stay automatic.
    image: item?.imageManual ? (item.image ?? '') : '',
    url: item?.url ?? '',
    store: item?.store ?? '',
    price: item?.price ?? '',
    note: item?.note ?? '',
    top: item?.top ?? false,
    name: next.kind === 'name' ? me.value : (list?.name ?? ''),
    date: list?.date ?? '',
  }
  sheet.value = next
  toast.value = ''
  // Only jump into typing for brand-new things; editing shouldn't pop the keyboard.
  const isNew = (next.kind === 'item' && !next.item) || (next.kind === 'list' && !next.list)
  if (isNew) {
    await nextTick()
    document.querySelector<HTMLInputElement>('.sheet input')?.focus()
  }
}

const close = () => (sheet.value = null)

// Keep the page behind a sheet from scrolling.
watch(sheet, (s) => document.documentElement.classList.toggle('sheet-open', !!s))

function save() {
  const s = sheet.value
  if (!s) return
  const f = form.value
  if (s.kind === 'item') {
    if (!f.title.trim() || !active.value) return
    const fields = { title: f.title, url: f.url, price: f.price, note: f.note, top: f.top, image: f.image.trim() }
    if (s.item) {
      const store = f.url.trim() !== s.item.url ? '' : f.store
      updateItem(s.item.id, { ...fields, store })
      say('Saved')
    } else {
      keep(addItem(active.value.id, { ...fields, store: '' }))
      say('Added')
    }
  } else if (s.kind === 'list') {
    if (!f.name.trim()) return
    if (s.list) updateList(s.list.id, f.name, f.date)
    else activeId.value = addList(f.name, f.date)
  } else {
    if (!f.name.trim()) return
    rename(f.name)
    say(`Hi, ${me.value}`)
  }
  close()
}

function destroy() {
  const s = sheet.value
  if (!s) return
  if (!confirmDelete.value) {
    confirmDelete.value = true
    return
  }
  if (s.kind === 'item' && s.item) removeItem(s.item.id)
  if (s.kind === 'list' && s.list) removeList(s.list.id)
  say('Deleted')
  close()
}

const sheetTitle = computed(() => {
  const s = sheet.value
  if (!s) return ''
  if (s.kind === 'item') return s.item ? 'Edit gift' : 'Add a gift'
  if (s.kind === 'list') return s.list ? 'List settings' : 'New list'
  return 'Who’s calling dibs?'
})

const deleteLabel = computed(() => {
  const s = sheet.value
  if (confirmDelete.value) return 'Tap again to delete'
  if (s?.kind === 'list' && s.list) {
    const n = listItems(s.list.id).length
    return n ? `Delete list and ${n} ${n === 1 ? 'item' : 'items'}` : 'Delete list'
  }
  return 'Delete'
})

/*
 * One handler for Dibs! / Mark bought / Release / Undo. Ignores a second tap on
 * the same gift within a moment, since the next button appears right where the
 * last one was and a double-tap would otherwise fire both.
 */
const lastTap = new Map<string, number>()
async function act(kind: 'claim' | 'bought' | 'release' | 'unbuy', item: DibsItem) {
  const now = Date.now()
  if (now - (lastTap.get(item.id) ?? 0) < 700) return
  lastTap.set(item.id, now)
  keep(item.id)
  if (kind === 'claim') {
    if (await claim(item)) say('Dibs! Mark it bought once it’s ordered.')
  } else if (kind === 'bought') void markBought(item)
  else if (kind === 'release') void release(item)
  else void unbuy(item)
}
</script>

<template>
  <div class="wrap">
    <header class="masthead">
      <div class="masthead__row">
        <h1>Dibs<span class="h1__bang">!</span></h1>
      </div>
      <p class="subtitle">{{ subtitle }}</p>
      <p v-if="sync !== 'locked'" class="status" :class="`status--${sync}`" role="status">
        <span class="status__dot" aria-hidden="true" />{{ statusLabel }}
        <button type="button" class="status__me" @click="open({ kind: 'name' })">
          You’re {{ me }}
        </button>
      </p>
    </header>

    <main class="pad">
      <!-- Locked -->
      <form v-if="sync === 'locked'" class="unlock" @submit.prevent="submitUnlock">
        <label for="name">Your name</label>
        <input id="name" v-model="nameInput" autocomplete="given-name" maxlength="40" />
        <label for="passphrase">Family passphrase</label>
        <input id="passphrase" v-model="passphrase" type="password" autocomplete="current-password" enterkeyhint="go" />
        <p v-if="wrongPassphrase" class="unlock__error" role="alert">
          That passphrase didn't match. Check it and try again.
        </p>
        <button type="submit" class="btn btn--red">Open</button>
      </form>

      <template v-else>
        <nav class="tabs" aria-label="Lists">
          <button
            v-for="list in lists"
            :key="list.id"
            type="button"
            class="tab"
            :aria-current="list.id === active?.id ? 'page' : undefined"
            @click="pickList(list.id)"
          >
            {{ list.name }}
          </button>
          <button type="button" class="tab tab--add" @click="open({ kind: 'list' })">+ New list</button>
        </nav>

        <section v-if="!active" class="empty">
          <h2>No lists yet</h2>
          <p>Make one for each person and occasion, like “Isla – Christmas”.</p>
          <button type="button" class="btn btn--red" @click="open({ kind: 'list' })">New list</button>
        </section>

        <section v-else class="sheetpaper">
          <div class="listhead">
            <div>
              <h2>{{ active.name }}</h2>
              <p v-if="active.date" class="when">{{ countdown(active.date) }}</p>
            </div>
            <div class="listhead__actions">
              <button type="button" class="btn btn--red" @click="open({ kind: 'item' })">+ Add gift</button>
              <button type="button" class="btn btn--ghost" aria-label="List settings" @click="open({ kind: 'list', list: active })">
                Settings
              </button>
            </div>
          </div>

          <div v-if="all.length" class="meter">
            <div class="meter__bar" aria-hidden="true">
              <i class="meter__bought" :style="{ width: pct(counts.bought) }" />
              <i class="meter__claimed" :style="{ width: pct(counts.claimed) }" />
            </div>
            <span>{{ counts.bought }} bought · {{ counts.claimed }} claimed · {{ counts.open }} open</span>
          </div>

          <div class="tools">
            <button
              v-for="(label, key) in filterLabels"
              :key="key"
              type="button"
              class="chip"
              :aria-pressed="filter === key"
              @click="filter = key"
            >
              {{ label }}
            </button>
            <input v-model="query" class="search" type="search" placeholder="Search" aria-label="Search this list" />
          </div>

          <p v-if="!visible.length" class="empty-line">{{ emptyMessage }}</p>

          <ul class="tags">
            <li v-for="item in visible" :key="item.id" class="tag" :class="[`tag--${item.status}`, { 'tag--photo': photo(item) }]">
              <div v-if="photo(item)" class="tag__img">
                <img
                  :src="photo(item)"
                  alt=""
                  loading="lazy"
                  decoding="async"
                  referrerpolicy="no-referrer"
                  @error="hideImage(item.id)"
                />
              </div>
              <h3>
                {{ item.title }}
                <span v-if="item.top" class="tag__top">Top pick</span>
              </h3>
              <p v-if="item.price || storeLabel(item)" class="tag__meta">
                <b v-if="item.price">{{ item.price }}</b><span v-if="item.price && storeLabel(item)"> · </span>{{ storeLabel(item) }}
              </p>
              <p v-if="item.note" class="tag__note">{{ item.note }}</p>
              <p v-if="item.status === 'claimed'" class="tag__ribbon"><span class="who" aria-hidden="true">{{ initial(item) }}</span>Dibs: {{ who(item) }}</p>
              <p v-if="item.status === 'bought'" class="tag__ribbon"><span class="who" aria-hidden="true">✓</span>Bought by {{ who(item) }}</p>

              <div class="tag__actions">
                <a v-if="item.url" class="btn btn--paper" :href="item.url" target="_blank" rel="noopener noreferrer">
                  {{ isSearchLink(item.url) ? 'Find it ↗' : 'View item ↗' }}
                </a>
                <button v-if="item.status === 'open'" type="button" class="btn btn--red" @click="act('claim', item)">
                  Dibs!
                </button>
                <template v-else-if="mine(item)">
                  <button v-if="item.status === 'claimed'" type="button" class="btn btn--gold" @click="act('bought', item)">
                    Mark bought
                  </button>
                  <button
                    type="button"
                    class="btn btn--ghost"
                    @click="act(item.status === 'bought' ? 'unbuy' : 'release', item)"
                  >
                    {{ item.status === 'bought' ? 'Undo' : 'Release' }}
                  </button>
                </template>
              </div>
              <button type="button" class="tag__edit" :aria-label="`Edit ${item.title}`" @click="open({ kind: 'item', item })">
                ✎
              </button>
            </li>
          </ul>
        </section>

        <p class="foot">
          <button type="button" class="linkish" @click="lock">Sign out</button>
        </p>
      </template>
    </main>

    <!-- Sheet -->
    <div v-if="sheet" class="scrim" @click.self="close" @keydown.esc="close">
      <form class="sheet" @submit.prevent="save">
        <h2>{{ sheetTitle }}</h2>

        <template v-if="sheet.kind === 'item'">
          <label>What is it?<input v-model="form.title" required maxlength="200" /></label>
          <label>
            Link to the product
            <input v-model="form.url" inputmode="url" autocomplete="off" placeholder="Paste a link from any store" />
          </label>
          <label>
            Photo link (optional)
            <input v-model="form.image" inputmode="url" autocomplete="off" />
          </label>
          <div class="photo-field">
            <img v-if="sheetPhoto" :src="sheetPhoto" alt="" referrerpolicy="no-referrer" />
            <p class="hint">
              Leave blank to pull it from the product link. If no photo shows up, long-press the photo on the
              store's site, tap Copy Image Address, and paste it here.
            </p>
          </div>
          <label>Price (optional)<input v-model="form.price" maxlength="30" /></label>
          <label>Notes — size, color, alternatives<textarea v-model="form.note" maxlength="500" rows="3" /></label>
          <label class="check"><input v-model="form.top" type="checkbox" /> Top pick</label>
        </template>

        <template v-else-if="sheet.kind === 'list'">
          <label>Name<input v-model="form.name" required maxlength="200" /></label>
          <label>Date (optional, shows a countdown)<input v-model="form.date" type="date" /></label>
        </template>

        <template v-else>
          <label>Your name<input v-model="form.name" required maxlength="40" /></label>
          <p class="hint">Claims show this name. Use the same one on every device so you can release or mark your own gifts.</p>
        </template>

        <div class="sheet__actions">
          <button
            v-if="(sheet.kind === 'item' && sheet.item) || (sheet.kind === 'list' && sheet.list)"
            type="button"
            class="btn btn--danger"
            @click="destroy"
          >
            {{ deleteLabel }}
          </button>
          <button type="button" class="btn btn--ghost" @click="close">Cancel</button>
          <button type="submit" class="btn btn--red">Save</button>
        </div>
      </form>
    </div>

    <p v-if="toast && !sheet" class="toast" role="status">{{ toast }}</p>
  </div>
</template>

<style>
/* Clean and quiet: warm off-white, plain cards, one coral pop for "Dibs!". */
:root {
  --bg: #f6f4ef;
  --surface: #ffffff;
  --ink: #1d1e1b;
  --muted: #6c6e67;
  --line: #e5e2da;
  --pop: #e0533a;
  --pop-soft: #fcebe6;
  --pop-ink: #b83a24;
  --done: #2f7a55;
  --done-soft: #e5f1ea;
  color-scheme: light dark;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #131412;
    --surface: #1c1d1a;
    --ink: #edece7;
    --muted: #9c9d96;
    --line: #2c2d29;
    --pop: #f0654b;
    --pop-soft: #3a211c;
    --pop-ink: #ff9a85;
    --done: #55c08a;
    --done-soft: #1d2e24;
  }
}

*,
*::before,
*::after {
  box-sizing: border-box;
  min-width: 0;
}

html {
  background: var(--bg);
}

body {
  margin: 0;
  color: var(--ink);
  font-family: 'Bricolage Grotesque', system-ui, sans-serif;
  font-size: 16px;
  line-height: 1.45;
  -webkit-font-smoothing: antialiased;
  -webkit-tap-highlight-color: transparent;
}

button,
input,
textarea {
  font: inherit;
  color: inherit;
}

button {
  cursor: pointer;
  touch-action: manipulation;
}

html.sheet-open,
html.sheet-open body {
  overflow: hidden;
}

a,
button {
  touch-action: manipulation;
}

:focus-visible {
  outline: 2px solid var(--pop);
  outline-offset: 2px;
}
</style>

<style scoped>
.wrap {
  min-height: 100dvh;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) calc(env(safe-area-inset-bottom) + 32px)
    env(safe-area-inset-left);
}

.masthead,
.pad {
  max-width: 960px;
  margin: 0 auto;
  padding-inline: 20px;
}

.masthead {
  padding-top: 36px;
  padding-bottom: 4px;
}

h1 {
  margin: 0;
  font-size: clamp(36px, 9vw, 48px);
  font-weight: 800;
  line-height: 1;
  letter-spacing: -0.02em;
}


.h1__bang {
  color: var(--pop);
}

.subtitle {
  margin: 10px 0 0;
  color: var(--muted);
  font-size: 17px;
}

.status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 8px 0 0;
  font-size: 14px;
  color: var(--muted);
}

.status__dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--done);
}

.status--syncing .status__dot {
  background: #d4a531;
}

.status--offline .status__dot {
  background: var(--pop);
}

.status__me {
  border: 0;
  background: none;
  color: var(--ink);
  padding: 2px 0;
  font-size: 14px;
  font-weight: 600;
  text-decoration: underline;
  text-decoration-color: var(--line);
  text-underline-offset: 3px;
}

/* ---------- Unlock ---------- */

.unlock {
  display: grid;
  gap: 8px;
  max-width: 400px;
  margin-top: 28px;
  padding: 24px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 18px;
}

.unlock label {
  margin-top: 6px;
  font-size: 14px;
  font-weight: 600;
}

.unlock .btn {
  margin-top: 10px;
}

.unlock__error {
  margin: 0;
  color: var(--pop-ink);
  font-size: 15px;
}

/* ---------- Inputs + buttons ---------- */

input:not([type='checkbox']),
textarea {
  width: 100%;
  min-height: 46px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--bg);
  font-size: 16px;
}

textarea {
  resize: vertical;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 42px;
  padding: 9px 16px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-weight: 700;
  font-size: 15px;
  text-decoration: none;
  white-space: nowrap;
  transition: transform 0.12s ease;
}

.btn:active {
  transform: scale(0.97);
}

.btn--red {
  background: var(--pop);
  color: #fff;
}

.btn--gold {
  background: var(--done);
  color: #fff;
}

.btn--paper {
  background: var(--bg);
  color: var(--ink);
  border-color: var(--line);
}

.btn--ghost {
  background: transparent;
  border-color: var(--line);
  color: var(--ink);
}

.btn--danger {
  background: transparent;
  color: var(--pop-ink);
  margin-right: auto;
  padding-inline: 4px;
}

/* ---------- Lists (tabs) ---------- */

.tabs {
  display: flex;
  gap: 6px;
  /* Bleed to the screen edges so long tab rows scroll instead of clipping. */
  margin: 24px -20px 0;
  padding: 0 20px 2px;
  scroll-padding-inline: 20px;
  overflow-x: auto;
  scrollbar-width: none;
}

.tabs::-webkit-scrollbar {
  display: none;
}

.tab {
  flex: none;
  min-height: 40px;
  padding: 8px 16px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--surface);
  font-weight: 600;
  font-size: 15px;
}

.tab[aria-current='page'] {
  background: var(--ink);
  border-color: var(--ink);
  color: var(--bg);
}

.tab--add {
  background: transparent;
  border-style: dashed;
  color: var(--muted);
}

.sheetpaper,
.empty {
  margin-top: 28px;
}

.empty {
  padding: 40px 24px;
  border: 1px dashed var(--line);
  border-radius: 18px;
  text-align: center;
  color: var(--muted);
}

.empty h2 {
  color: var(--ink);
}

.listhead {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px 20px;
}

h2 {
  margin: 0;
  font-size: clamp(26px, 5vw, 32px);
  font-weight: 800;
  line-height: 1.1;
  letter-spacing: -0.01em;
}

.when {
  margin: 4px 0 0;
  color: var(--muted);
}

.listhead__actions {
  display: flex;
  gap: 8px;
}

.meter {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 18px;
  font-size: 14px;
  color: var(--muted);
}

.meter__bar {
  flex: 1;
  display: flex;
  height: 6px;
  border-radius: 3px;
  background: var(--line);
  overflow: hidden;
}

.meter__bought {
  background: var(--done);
}

.meter__claimed {
  background: var(--pop);
}

.meter span {
  white-space: nowrap;
}

.tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin: 18px 0 16px;
}

.chip {
  min-height: 36px;
  padding: 6px 12px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--muted);
  font-weight: 600;
  font-size: 15px;
}

.chip[aria-pressed='true'] {
  background: var(--surface);
  color: var(--ink);
  box-shadow: 0 0 0 1px var(--line);
}

.search {
  flex: 1 1 160px;
  max-width: 260px;
  margin-left: auto;
  min-height: 40px !important;
  border-radius: 999px !important;
  background: var(--surface) !important;
}

.empty-line {
  color: var(--muted);
  text-align: center;
  padding: 32px 0;
}

/* ---------- Gift cards ---------- */

.tags {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.tag {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 18px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--surface);
}

.tag--claimed {
  border-color: color-mix(in srgb, var(--pop) 35%, var(--line));
}

.tag--bought {
  background: transparent;
}

.tag--bought h3,
.tag--bought .tag__meta,
.tag--bought .tag__note {
  color: var(--muted);
}

.tag--bought h3 {
  text-decoration: line-through;
  text-decoration-thickness: 1px;
}

.tag h3 {
  margin: 0;
  padding-right: 36px;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.25;
}

.tag__top {
  display: inline-block;
  margin-left: 4px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--pop-soft);
  color: var(--pop-ink);
  font-size: 12px;
  font-weight: 700;
  vertical-align: 2px;
  white-space: nowrap;
}

.tag__meta,
.tag__note {
  margin: 0;
  font-size: 15px;
}

.tag__meta {
  color: var(--muted);
}

.tag__meta b {
  color: var(--ink);
}

.tag__ribbon {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 4px 0 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--pop-ink);
}

.tag--bought .tag__ribbon {
  color: var(--done);
}

/* A little avatar bubble with the claimer's initial. */
.who {
  display: inline-grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--pop);
  color: #fff;
  font-size: 12px;
  font-weight: 800;
}

.tag--bought .who {
  background: var(--done);
}

.tag__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: auto;
  padding-top: 10px;
}

.tag__img {
  display: grid;
  place-items: center;
  height: 168px;
  margin: -6px -6px 6px;
  border-radius: 10px;
  background: #fff;
  overflow: hidden;
}

.tag__img img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.tag--bought .tag__img {
  opacity: 0.55;
}

.tag--photo .tag__edit {
  background: color-mix(in srgb, var(--surface) 85%, transparent);
}

.photo-field {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  margin-top: -4px;
}

.photo-field img {
  flex: none;
  width: 56px;
  height: 56px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: #fff;
  object-fit: contain;
}

.tag__edit {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 40px;
  height: 40px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--muted);
  font-size: 17px;
}

@media (hover: hover) {
  .tag__edit:hover {
    background: var(--bg);
  }
}

.foot {
  margin: 28px 0 0;
  color: var(--muted);
  font-size: 14px;
}

.linkish {
  border: 0;
  background: none;
  color: var(--muted);
  text-decoration: underline;
  font-size: 14px;
  padding: 4px 0;
}

/* ---------- Sheet ---------- */

.scrim {
  position: fixed;
  inset: 0;
  overscroll-behavior: contain;
  z-index: 10;
  display: grid;
  place-items: end center;
  padding: 12px;
  background: #0007;
}

@media (min-width: 600px) {
  .scrim {
    place-items: center;
  }
}

.sheet {
  overscroll-behavior: contain;
  display: grid;
  gap: 12px;
  width: min(500px, 100%);
  max-height: calc(100dvh - 24px);
  overflow: auto;
  padding: 22px;
  border-radius: 20px;
  background: var(--surface);
}

.sheet h2 {
  font-size: 24px;
}

.sheet label {
  display: grid;
  gap: 6px;
  font-size: 14px;
  font-weight: 600;
}

.sheet .check {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  font-size: 16px;
}

.sheet .check input {
  width: 20px;
  height: 20px;
  accent-color: var(--pop);
}

.hint {
  margin: 0;
  color: var(--muted);
  font-size: 14px;
}

.sheet__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 4px;
}

.toast {
  position: fixed;
  left: 50%;
  bottom: calc(env(safe-area-inset-bottom) + 20px);
  z-index: 20;
  max-width: calc(100% - 32px);
  margin: 0;
  padding: 12px 18px;
  transform: translateX(-50%);
  border-radius: 999px;
  background: var(--ink);
  color: var(--bg);
  font-weight: 600;
}

@media (max-width: 600px) {
  .meter {
    flex-wrap: wrap;
  }

  .meter__bar {
    flex-basis: 100%;
  }

  .search {
    max-width: none;
    margin-left: 0;
    flex-basis: 100%;
    margin-top: 6px;
  }

  .listhead__actions {
    width: 100%;
  }

  .listhead__actions .btn--red {
    flex: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  * {
    transition: none !important;
  }
}
</style>
