import { onBeforeUnmount, onMounted, ref } from 'vue'
import {
  cleanName,
  cleanRecipeFields,
  newRecipe,
  type MiseMutation,
  type MiseResponse,
  type MiseRole,
  type PlanEntry,
  type Recipe,
  type RecipeFields,
} from '../../shared/mise'
import {
  ApiError,
  UnauthorizedError,
  cacheState,
  fetchState,
  getName,
  getPassphrase,
  readCachedState,
  sendMutation,
  setName,
  setPassphrase,
} from './api'

const POLL_MS = 30_000

export type SyncState = 'locked' | 'syncing' | 'ready' | 'offline'

const byTitle = (a: Recipe, b: Recipe) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
const byDate = (a: PlanEntry, b: PlanEntry) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt

/**
 * The recipe box and meal plan, kept in sync with the server.
 *
 * Same approach as Shopper and Dibs: changes apply locally first, then go to
 * the API. While a change is in flight, poll results are ignored so nothing
 * flickers. Polls send the last version seen, so an unchanged box costs a few bytes.
 */
export function useMise(onError: (message: string) => void) {
  const cached = getPassphrase() ? readCachedState() : null
  const recipes = ref<Recipe[]>(cached?.recipes ?? [])
  const plan = ref<PlanEntry[]>(cached?.plan ?? [])
  const role = ref<MiseRole | null>(cached?.role ?? null)
  const sync = ref<SyncState>(getPassphrase() ? 'syncing' : 'locked')
  const wrongPassphrase = ref(false)
  const me = ref(getName())
  let version = cached?.version ?? -1
  let pending = 0
  let timer: ReturnType<typeof setInterval> | undefined

  function commit(nextRecipes: Recipe[], nextPlan: PlanEntry[], nextRole: MiseRole, nextVersion: number) {
    recipes.value = [...nextRecipes].sort(byTitle)
    plan.value = [...nextPlan].sort(byDate)
    role.value = nextRole
    version = nextVersion
    cacheState({ role: nextRole, version: nextVersion, recipes: recipes.value, plan: plan.value })
  }

  function take(response: MiseResponse) {
    if ('recipes' in response) commit(response.recipes, response.plan ?? [], response.role, response.version)
    else if (response.role !== role.value) commit(recipes.value, plan.value, response.role, response.version)
  }

  function handleError(error: unknown) {
    if (error instanceof UnauthorizedError) {
      setPassphrase(null)
      cacheState(null)
      wrongPassphrase.value = sync.value === 'syncing'
      sync.value = 'locked'
    } else if (error instanceof ApiError) {
      onError(error.message)
      sync.value = 'ready'
    } else {
      sync.value = 'offline'
    }
  }

  async function refresh() {
    if (sync.value === 'locked' || pending > 0) return
    try {
      const response = await fetchState(version)
      if (pending === 0) take(response)
      sync.value = 'ready'
    } catch (error) {
      handleError(error)
    }
  }

  type Local = { recipes: Recipe[]; plan: PlanEntry[] }

  async function mutate(mutation: MiseMutation, optimistic: (local: Local) => Partial<Local>) {
    const next = optimistic({ recipes: recipes.value, plan: plan.value })
    // -1 forces the next poll to download everything, in case this change fails.
    commit(next.recipes ?? recipes.value, next.plan ?? plan.value, role.value ?? 'editor', -1)
    pending++
    try {
      const response = await sendMutation(mutation)
      pending--
      if (pending === 0) take(response)
      sync.value = 'ready'
    } catch (error) {
      pending--
      handleError(error)
      // Snap back to whatever the server actually has.
      setTimeout(refresh, 1500)
    }
  }

  /* ---------- Recipes ---------- */

  /** Saves a new or changed recipe. Returns its id, or a message to show. */
  function save(input: RecipeFields, id?: string): { id: string } | { error: string } {
    const fields = cleanRecipeFields(input)
    if (typeof fields === 'string') return { error: fields }
    const by = cleanName(me.value)
    if (!by) return { error: 'Add your name first (tap the name chip at the top)' }

    if (id) {
      if (!recipes.value.some((r) => r.id === id)) return { error: 'That recipe was deleted' }
      const now = Date.now()
      void mutate({ op: 'updateRecipe', id, by, ...fields }, ({ recipes }) => ({
        recipes: recipes.map((r) => (r.id === id ? { ...r, ...fields, updatedAt: now, updatedBy: by } : r)),
      }))
      return { id }
    }

    if (!fields.title) return { error: 'Give the recipe a name' }
    const newId = crypto.randomUUID()
    void mutate({ op: 'addRecipe', id: newId, by, ...fields }, ({ recipes }) => ({
      recipes: [...recipes, newRecipe(newId, by, fields)],
    }))
    return { id: newId }
  }

  function remove(id: string) {
    void mutate({ op: 'removeRecipe', id }, ({ recipes, plan }) => ({
      recipes: recipes.filter((r) => r.id !== id),
      plan: plan.filter((p) => p.recipeId !== id),
    }))
  }

  /* ---------- Meal plan ---------- */

  function planRecipe(recipeId: string, date: string, servings: number | null) {
    const entry: PlanEntry = {
      id: crypto.randomUUID(),
      date,
      recipeId,
      servings,
      by: cleanName(me.value) ?? '',
      createdAt: Date.now(),
    }
    void mutate({ op: 'addPlan', ...entry }, ({ plan }) => ({ plan: [...plan, entry] }))
  }

  function updatePlan(id: string, changes: { date?: string; servings?: number | null }) {
    void mutate({ op: 'updatePlan', id, ...changes }, ({ plan }) => ({
      plan: plan.map((p) => (p.id === id ? { ...p, ...changes } : p)),
    }))
  }

  function unplan(id: string) {
    void mutate({ op: 'removePlan', id }, ({ plan }) => ({ plan: plan.filter((p) => p.id !== id) }))
  }

  /** Puts lines on the Shopper list. Not optimistic: the answer says what was added. */
  async function sendToShopper(titles: string[]): Promise<{ added: string[]; skipped: string[] } | null> {
    try {
      const response = await sendMutation({ op: 'sendToShopper', titles })
      return 'shopper' in response && response.shopper ? response.shopper : { added: [], skipped: [] }
    } catch (error) {
      handleError(error)
      return null
    }
  }

  /* ---------- Session ---------- */

  async function unlock(passphrase: string, name: string) {
    setPassphrase(passphrase.trim())
    rename(name)
    wrongPassphrase.value = false
    version = -1
    sync.value = 'syncing'
    await refresh()
  }

  function rename(name: string) {
    me.value = cleanName(name) ?? ''
    setName(me.value)
  }

  function lock() {
    setPassphrase(null)
    cacheState(null)
    recipes.value = []
    plan.value = []
    role.value = null
    version = -1
    sync.value = 'locked'
  }

  const onVisible = () => {
    if (document.visibilityState === 'visible') void refresh()
  }

  onMounted(() => {
    void refresh()
    timer = setInterval(onVisible, POLL_MS)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
  })

  onBeforeUnmount(() => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('online', onVisible)
  })

  return {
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
    refresh,
  }
}
