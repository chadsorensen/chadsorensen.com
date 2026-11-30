<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { hostOf, sameName, type DibsItem, type DibsList } from '../../shared/dibs'
import { getActiveList, getSurprise, setActiveList, setSurprise } from './api'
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
  unlock,
  rename,
  lock,
} = useDibs(say)

/* ---------- Surprise mode (per device) ---------- */

const surprise = ref(getSurprise())
watch(surprise, (on) => setSurprise(on))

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
const filterLabels: Record<Filter, string> = { open: 'Up for grabs', taken: 'Called', all: 'The whole haul' }
const filter = ref<Filter>('open')
const query = ref('')

const visible = computed(() => {
  const q = query.value.trim().toLowerCase()
  const rank = (i: DibsItem) => (surprise.value ? 0 : { open: 0, claimed: 1, bought: 2 }[i.status])
  return all.value
    .filter((i) => {
      if (!surprise.value && filter.value === 'open' && i.status !== 'open') return false
      if (!surprise.value && filter.value === 'taken' && i.status === 'open') return false
      return !q || `${i.title} ${i.note} ${i.store}`.toLowerCase().includes(q)
    })
    .sort((a, b) => rank(a) - rank(b) || Number(b.top) - Number(a.top) || a.createdAt - b.createdAt)
})

const emptyMessage = computed(() => {
  if (!all.value.length) return 'Nothing here yet. Drop in the first want, with a link to where it lives.'
  if (query.value) return 'Nothing matches that search.'
  if (filter.value === 'open') return 'Every last thing is called. Nice work, elves.'
  if (filter.value === 'taken') return 'No dibs yet. Somebody’s gotta go first.'
  return ''
})

/* ---------- Display helpers ---------- */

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
const shownStatus = (item: DibsItem) => (surprise.value ? 'open' : item.status)
const who = (item: DibsItem) => (mine(item) ? 'you' : item.by ?? 'someone')

const pct = (n: number) => (all.value.length ? `${(n / all.value.length) * 100}%` : '0%')

const subtitle = computed(() => {
  if (sync.value === 'locked') return 'Call it. Wrap it. Act surprised.'
  const open = state.value.items.filter((i) => i.status === 'open').length
  if (surprise.value) return `${state.value.items.length} wants on the lists`
  return `${open} ${open === 1 ? 'gift' : 'gifts'} still up for grabs`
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

const form = ref({ title: '', url: '', store: '', price: '', note: '', top: false, name: '', date: '' })

async function open(next: Sheet) {
  confirmDelete.value = false
  const item = next.kind === 'item' ? next.item : undefined
  const list = next.kind === 'list' ? next.list : undefined
  form.value = {
    title: item?.title ?? '',
    url: item?.url ?? '',
    store: item?.store ?? '',
    price: item?.price ?? '',
    note: item?.note ?? '',
    top: item?.top ?? false,
    name: next.kind === 'name' ? me.value : (list?.name ?? ''),
    date: list?.date ?? '',
  }
  sheet.value = next
  await nextTick()
  document.querySelector<HTMLInputElement>('.sheet input')?.focus()
}

const close = () => (sheet.value = null)

function save() {
  const s = sheet.value
  if (!s) return
  const f = form.value
  if (s.kind === 'item') {
    if (!f.title.trim() || !active.value) return
    const fields = { title: f.title, url: f.url, price: f.price, note: f.note, top: f.top }
    if (s.item) {
      const store = f.url.trim() !== s.item.url ? '' : f.store
      updateItem(s.item.id, { ...fields, store })
      say('Saved')
    } else {
      addItem(active.value.id, { ...fields, store: '' })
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
  if (s.kind === 'item') return s.item ? 'Edit this want' : 'Add a want'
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

async function callDibs(item: DibsItem) {
  if (await claim(item)) say('Dibs locked in. Hit “Got it” once it’s ordered.')
}
</script>

<template>
  <div class="wrap">
    <header class="masthead">
      <div class="masthead__row">
        <h1><span class="h1__family">The Sorensen</span> Dibs<span class="h1__bang">!</span></h1>
        <label v-if="sync !== 'locked'" class="surprise" title="Hides who called what, on this device only">
          <input v-model="surprise" type="checkbox" />
          <span>Spoiler shield</span>
        </label>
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
        <input id="name" v-model="nameInput" autocomplete="given-name" placeholder="Grandma, Uncle Dan, Santa…" maxlength="40" />
        <label for="passphrase">Family passphrase</label>
        <input id="passphrase" v-model="passphrase" type="password" autocomplete="current-password" enterkeyhint="go" />
        <p v-if="wrongPassphrase" class="unlock__error" role="alert">
          That passphrase didn't match. Check it and try again.
        </p>
        <button type="submit" class="btn btn--red">Let me in</button>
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
          <h2>Nobody’s wishing yet</h2>
          <p>Start a list for each kid and occasion, like “Isla – Christmas”.</p>
          <button type="button" class="btn btn--red" @click="open({ kind: 'list' })">Start the first list</button>
        </section>

        <section v-else class="sheetpaper">
          <div class="listhead">
            <div>
              <h2>{{ active.name }}</h2>
              <p v-if="active.date" class="when">{{ countdown(active.date) }}</p>
            </div>
            <div class="listhead__actions">
              <button type="button" class="btn btn--red" @click="open({ kind: 'item' })">+ Add a want</button>
              <button type="button" class="btn btn--ghost" aria-label="List settings" @click="open({ kind: 'list', list: active })">
                Settings
              </button>
            </div>
          </div>

          <div v-if="!surprise && all.length" class="meter">
            <div class="meter__bar" aria-hidden="true">
              <i class="meter__bought" :style="{ width: pct(counts.bought) }" />
              <i class="meter__claimed" :style="{ width: pct(counts.claimed) }" />
            </div>
            <span>{{ counts.bought }} in the bag · {{ counts.claimed }} called · {{ counts.open }} up for grabs</span>
          </div>
          <p v-if="surprise" class="notice">Spoiler shield is up. Who called what is hidden on this device.</p>

          <div class="tools">
            <template v-if="!surprise">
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
            </template>
            <input v-model="query" class="search" type="search" placeholder="Search" aria-label="Search this list" />
          </div>

          <p v-if="!visible.length" class="empty-line">{{ emptyMessage }}</p>

          <ul class="tags">
            <li v-for="item in visible" :key="item.id" class="tag" :class="`tag--${shownStatus(item)}`">
              <h3>
                {{ item.title }}
                <span v-if="item.top" class="tag__top">Really, really wants</span>
              </h3>
              <p v-if="item.price || storeLabel(item)" class="tag__meta">
                <b v-if="item.price">{{ item.price }}</b><span v-if="item.price && storeLabel(item)"> · </span>{{ storeLabel(item) }}
              </p>
              <p v-if="item.note" class="tag__note">{{ item.note }}</p>
              <p v-if="shownStatus(item) === 'claimed'" class="tag__ribbon">Called by {{ who(item) }}</p>
              <p v-if="shownStatus(item) === 'bought'" class="tag__ribbon">✓ In the bag · {{ who(item) }}</p>

              <div class="tag__actions">
                <a v-if="item.url" class="btn btn--paper" :href="item.url" target="_blank" rel="noopener noreferrer">
                  {{ isSearchLink(item.url) ? 'Find it ↗' : 'View item ↗' }}
                </a>
                <template v-if="!surprise">
                  <button v-if="item.status === 'open'" type="button" class="btn btn--red" @click="callDibs(item)">
                    Dibs!
                  </button>
                  <template v-else-if="mine(item)">
                    <button v-if="item.status === 'claimed'" type="button" class="btn btn--gold" @click="markBought(item)">
                      Got it
                    </button>
                    <button type="button" class="btn btn--ghost" @click="release(item)">
                      {{ item.status === 'bought' ? 'Undo' : 'Let it go' }}
                    </button>
                  </template>
                </template>
              </div>
              <button type="button" class="tag__edit" :aria-label="`Edit ${item.title}`" @click="open({ kind: 'item', item })">
                ✎
              </button>
            </li>
          </ul>
        </section>

        <p class="foot">
          Spoiler shield only hides things on this device.
          <button type="button" class="linkish" @click="lock">Sign out</button>
        </p>
      </template>
    </main>

    <!-- Sheet -->
    <div v-if="sheet" class="scrim" @click.self="close" @keydown.esc="close">
      <form class="sheet" @submit.prevent="save">
        <h2>{{ sheetTitle }}</h2>

        <template v-if="sheet.kind === 'item'">
          <label>What is it?<input v-model="form.title" required maxlength="200" placeholder="The thing they won’t stop talking about" /></label>
          <label>
            Link to the product
            <input v-model="form.url" inputmode="url" autocomplete="off" placeholder="Paste a link from any store" />
          </label>
          <label>Price (optional)<input v-model="form.price" maxlength="30" placeholder="$39.99" /></label>
          <label>Notes — size, color, alternatives<textarea v-model="form.note" maxlength="500" rows="3" /></label>
          <label class="check"><input v-model="form.top" type="checkbox" /> Really, really wants this one</label>
        </template>

        <template v-else-if="sheet.kind === 'list'">
          <label>Name<input v-model="form.name" required maxlength="200" placeholder="Lou – Birthday" /></label>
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

    <p v-if="toast" class="toast" role="status">{{ toast }}</p>
  </div>
</template>

<style>
:root {
  --pine: #1f4d3a;
  --pine-deep: #173b2c;
  --stripe: #245a44;
  --paper: #fffdf8;
  --paper-soft: #f4efe4;
  --ink: #1d2420;
  --muted: #66706a;
  --line: #e4ddcf;
  --red: #d6283f;
  --red-ink: #b01d32;
  --red-soft: #fbe6e9;
  --gold: #c9971c;
  --gold-soft: #fbf1d6;
  color-scheme: light dark;
}

@media (prefers-color-scheme: dark) {
  :root {
    --pine: #0f2a20;
    --pine-deep: #0b2018;
    --stripe: #133426;
    --paper: #1b211e;
    --paper-soft: #222a26;
    --ink: #eef2ee;
    --muted: #a3afa8;
    --line: #2e3833;
    --red-ink: #ff7a8b;
    --red-soft: #3a1a20;
    --gold: #e6b742;
    --gold-soft: #2e2814;
  }
}

*,
*::before,
*::after {
  box-sizing: border-box;
  min-width: 0;
}

html {
  background: var(--pine);
}

body {
  margin: 0;
  color: var(--ink);
  font-family: 'Bricolage Grotesque', system-ui, sans-serif;
  font-size: 17px;
  line-height: 1.4;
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

:focus-visible {
  outline: 3px solid var(--gold);
  outline-offset: 2px;
}
</style>

<style scoped>
/* Wrapping paper: diagonal pinstripes on pine. */
.wrap {
  min-height: 100dvh;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) calc(env(safe-area-inset-bottom) + 24px)
    env(safe-area-inset-left);
  background-image: repeating-linear-gradient(135deg, transparent 0 22px, var(--stripe) 22px 26px);
}

.masthead {
  max-width: 1100px;
  margin: 0 auto;
  padding: 28px 18px 8px;
  color: #f6f1e6;
}

.masthead__row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

h1 {
  margin: 0;
  font-size: clamp(56px, 17vw, 84px);
  font-weight: 800;
  font-stretch: 75%;
  line-height: 0.9;
  letter-spacing: -0.02em;
}

.h1__family {
  display: block;
  font-size: 0.32em;
  font-weight: 700;
  font-stretch: 90%;
  letter-spacing: 0;
  color: #f2c65a;
}

.h1__bang {
  display: inline-block;
  color: var(--red);
  transform: rotate(12deg) translateY(-0.02em);
  margin-left: 0.02em;
  text-shadow: 0.04em 0.04em 0 #0000002e;
}

.subtitle {
  margin: 8px 0 0;
  font-weight: 600;
  font-size: 19px;
}

.status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 6px 0 0;
  font-size: 14px;
  color: #cfe0d6;
}

.status__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #6fd39a;
}

.status--syncing .status__dot {
  background: #f2c65a;
}

.status--offline .status__dot {
  background: var(--red);
}

.status__me {
  border: 0;
  background: #ffffff1f;
  color: #f6f1e6;
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 14px;
  font-weight: 600;
}

.surprise {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  color: #f6f1e6;
  font-weight: 600;
  font-size: 15px;
  cursor: pointer;
}

.surprise input {
  appearance: none;
  width: 44px;
  height: 26px;
  margin: 0;
  border-radius: 13px;
  background: #ffffff33;
  position: relative;
  cursor: pointer;
  transition: background 0.2s;
}

.surprise input::after {
  content: '';
  position: absolute;
  top: 3px;
  left: 3px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #fff;
  transition: transform 0.2s;
}

.surprise input:checked {
  background: var(--red);
}

.surprise input:checked::after {
  transform: translateX(18px);
}

.pad {
  max-width: 1100px;
  margin: 0 auto;
  padding: 0 12px;
}

/* ---------- Unlock ---------- */

.unlock {
  display: grid;
  gap: 8px;
  max-width: 420px;
  margin: 24px auto 0;
  padding: 24px;
  background: var(--paper);
  border-radius: 18px;
}

.unlock label {
  font-weight: 700;
  margin-top: 6px;
}

.unlock__error {
  margin: 0;
  color: var(--red-ink);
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
  background: var(--paper);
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
  min-height: 44px;
  padding: 10px 16px;
  border: 0;
  border-radius: 12px;
  font-weight: 700;
  font-size: 15px;
  text-decoration: none;
  white-space: nowrap;
}

.btn--red {
  background: var(--red);
  color: #fff;
}

.btn--gold {
  background: var(--gold);
  color: #1d1600;
}

.btn--paper {
  background: var(--paper-soft);
  color: var(--ink);
}

.btn--ghost {
  background: transparent;
  border: 1px solid var(--line);
  color: var(--ink);
}

.btn--danger {
  background: transparent;
  color: var(--red-ink);
  margin-right: auto;
  padding-inline: 4px;
}

/* ---------- Tabs ---------- */

.tabs {
  display: flex;
  gap: 6px;
  margin-top: 18px;
  overflow-x: auto;
  scrollbar-width: none;
}

.tab {
  flex: none;
  min-height: 46px;
  padding: 10px 16px;
  border: 0;
  border-radius: 14px 14px 0 0;
  background: #ffffff1c;
  color: #e9f1ec;
  font-weight: 700;
}

.tab[aria-current='page'] {
  background: var(--paper);
  color: var(--ink);
}

.tab--add {
  background: transparent;
  border: 1px dashed #ffffff66;
  border-bottom: 0;
}

/* ---------- The list ---------- */

.sheetpaper,
.empty {
  background: var(--paper);
  border-radius: 0 18px 18px 18px;
  padding: clamp(16px, 3vw, 28px);
}

.empty {
  border-radius: 18px;
  margin-top: 12px;
  text-align: center;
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
  font-size: clamp(28px, 6vw, 40px);
  font-weight: 800;
  font-stretch: 85%;
  line-height: 1;
}

.when {
  margin: 6px 0 0;
  color: var(--muted);
  font-weight: 500;
}

.listhead__actions {
  display: flex;
  gap: 8px;
}

.meter {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 16px;
  font-size: 14px;
  color: var(--muted);
}

.meter__bar {
  flex: 1;
  display: flex;
  height: 10px;
  border-radius: 5px;
  background: var(--paper-soft);
  overflow: hidden;
}

.meter__bought {
  background: var(--gold);
}

.meter__claimed {
  background: var(--red);
}

.meter span {
  white-space: nowrap;
}

.notice {
  margin: 16px 0 0;
  padding: 10px 14px;
  border-radius: 12px;
  background: var(--red-soft);
  font-size: 15px;
}

.tools {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 18px 0;
}

.chip {
  min-height: 44px;
  padding: 8px 14px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--paper);
  font-weight: 700;
  font-size: 15px;
}

.chip[aria-pressed='true'] {
  background: var(--ink);
  border-color: var(--ink);
  color: var(--paper);
}

.search {
  flex: 1 1 160px;
  max-width: 280px;
  margin-left: auto;
}

.empty-line {
  color: var(--muted);
  text-align: center;
  padding: 24px 0;
}

/* ---------- Gift tags ---------- */

.tags {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 290px), 1fr));
  gap: 14px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.tag {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 16px 16px 14px 32px;
  border: 1px solid var(--line);
  border-radius: 6px 18px 18px 6px;
  background: var(--paper);
  box-shadow: 0 1px 2px #0000000f;
}

/* The punched hole */
.tag::before {
  content: '';
  position: absolute;
  left: 11px;
  top: 21px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 2px solid var(--line);
  background: var(--pine);
}

.tag--claimed {
  border-color: color-mix(in srgb, var(--red) 45%, var(--line));
}

.tag--bought {
  background: var(--gold-soft);
}

.tag--bought h3 {
  color: var(--muted);
  text-decoration: line-through;
  text-decoration-thickness: 1px;
}

.tag h3 {
  margin: 0;
  padding-right: 40px;
  font-size: 19px;
  font-weight: 700;
  line-height: 1.2;
}

.tag__top {
  display: inline-block;
  margin-left: 4px;
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--red-soft);
  color: var(--red-ink);
  font-size: 12px;
  font-weight: 700;
  vertical-align: middle;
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
  align-self: flex-start;
  margin: 2px 0 0;
  padding: 5px 10px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 700;
  background: var(--red-soft);
  color: var(--red-ink);
}

.tag--bought .tag__ribbon {
  background: transparent;
  color: var(--gold);
  padding-left: 0;
}

.tag__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: auto;
  padding-top: 6px;
}

.tag__edit {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--muted);
  font-size: 19px;
}

.foot {
  margin: 18px 4px 0;
  color: #cfe0d6;
  font-size: 14px;
}

.linkish {
  border: 0;
  background: none;
  color: #f6f1e6;
  text-decoration: underline;
  font-size: 14px;
  padding: 4px;
}

/* ---------- Sheet ---------- */

.scrim {
  position: fixed;
  inset: 0;
  z-index: 10;
  display: grid;
  place-items: end center;
  padding: 12px;
  background: #0009;
}

@media (min-width: 600px) {
  .scrim {
    place-items: center;
  }
}

.sheet {
  display: grid;
  gap: 12px;
  width: min(520px, 100%);
  max-height: calc(100dvh - 24px);
  overflow: auto;
  padding: 22px;
  border-radius: 20px;
  background: var(--paper);
}

.sheet label {
  display: grid;
  gap: 6px;
  font-size: 14px;
  font-weight: 700;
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
  border-radius: 12px;
  background: var(--ink);
  color: var(--paper);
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
