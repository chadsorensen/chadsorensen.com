import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { DibsItem, DibsList, DibsMutation, DibsState, ItemFields } from '../../shared/dibs'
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

const POLL_MS = 5000

export type SyncState = 'locked' | 'syncing' | 'ready' | 'offline'

/**
 * The shared gift lists, kept in sync with the server.
 *
 * Same approach as Shopper: changes apply locally first, then go to the API.
 * While a change is in flight, poll results are ignored so nothing flickers.
 * Claims are the exception that can be refused (someone beat you to it); then
 * the list snaps back to the server's copy and `onError` explains why.
 */
export function useDibs(onError: (message: string) => void) {
  const state = ref<DibsState>(readCachedState())
  const sync = ref<SyncState>(getPassphrase() && getName() ? 'syncing' : 'locked')
  const wrongPassphrase = ref(false)
  const me = ref(getName())
  let pending = 0
  let timer: ReturnType<typeof setInterval> | undefined

  function commit(next: DibsState) {
    state.value = next
    cacheState(next)
  }

  function handleError(error: unknown) {
    if (error instanceof UnauthorizedError) {
      setPassphrase(null)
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
      const next = await fetchState()
      if (pending === 0) commit(next)
      sync.value = 'ready'
    } catch (error) {
      handleError(error)
    }
  }

  async function mutate(mutation: DibsMutation, optimistic: (s: DibsState) => DibsState): Promise<boolean> {
    commit(optimistic(state.value))
    pending++
    try {
      const next = await sendMutation(mutation)
      pending--
      if (pending === 0) commit(next)
      sync.value = 'ready'
      return true
    } catch (error) {
      pending--
      handleError(error)
      setTimeout(refresh, error instanceof ApiError ? 0 : 2000)
      return false
    }
  }

  const mapItem = (id: string, fn: (item: DibsItem) => DibsItem) => (s: DibsState) => ({
    ...s,
    items: s.items.map((item) => (item.id === id ? fn(item) : item)),
  })

  /* ---------- Lists ---------- */

  function addList(name: string, date: string): string {
    const id = crypto.randomUUID()
    const list: DibsList = { id, name: name.trim(), date, createdAt: Date.now() }
    void mutate({ op: 'addList', id, name, date }, (s) => ({ ...s, lists: [...s.lists, list] }))
    return id
  }

  function updateList(id: string, name: string, date: string) {
    void mutate({ op: 'updateList', id, name, date }, (s) => ({
      ...s,
      lists: s.lists.map((l) => (l.id === id ? { ...l, name: name.trim(), date } : l)),
    }))
  }

  function removeList(id: string) {
    void mutate({ op: 'removeList', id }, (s) => ({
      lists: s.lists.filter((l) => l.id !== id),
      items: s.items.filter((i) => i.listId !== id),
    }))
  }

  /* ---------- Items ---------- */

  function addItem(listId: string, fields: Required<ItemFields>): string {
    const id = crypto.randomUUID()
    const item: DibsItem = { id, listId, ...fields, status: 'open', by: null, createdAt: Date.now() }
    void mutate({ op: 'addItem', id, listId, ...fields }, (s) => ({ ...s, items: [...s.items, item] }))
    return id
  }

  function updateItem(id: string, fields: ItemFields) {
    void mutate(
      { op: 'updateItem', id, ...fields },
      mapItem(id, (item) => ({
        ...item,
        ...fields,
        // Keep the current photo on screen until the server says otherwise.
        image: fields.image || item.image,
      })),
    )
  }

  function removeItem(id: string) {
    void mutate({ op: 'removeItem', id }, (s) => ({ ...s, items: s.items.filter((i) => i.id !== id) }))
  }

  const claim = (item: DibsItem) =>
    mutate({ op: 'claim', id: item.id, by: me.value }, mapItem(item.id, (i) => ({ ...i, status: 'claimed', by: me.value })))

  const markBought = (item: DibsItem) =>
    mutate({ op: 'bought', id: item.id, by: me.value }, mapItem(item.id, (i) => ({ ...i, status: 'bought' })))

  const release = (item: DibsItem) =>
    mutate({ op: 'release', id: item.id, by: me.value }, mapItem(item.id, (i) => ({ ...i, status: 'open', by: null })))

  const unbuy = (item: DibsItem) =>
    mutate({ op: 'unbuy', id: item.id, by: me.value }, mapItem(item.id, (i) => ({ ...i, status: 'claimed' })))

  /* ---------- Session ---------- */

  async function unlock(passphrase: string, name: string) {
    setPassphrase(passphrase.trim())
    rename(name)
    wrongPassphrase.value = false
    sync.value = 'syncing'
    await refresh()
  }

  function rename(name: string) {
    me.value = name.trim()
    setName(me.value)
  }

  function lock() {
    setPassphrase(null)
    commit({ lists: [], items: [] })
    sync.value = 'locked'
  }

  const onVisibility = () => {
    if (document.visibilityState === 'visible') void refresh()
  }

  onMounted(() => {
    void refresh()
    timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, POLL_MS)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('online', onVisibility)
  })

  onBeforeUnmount(() => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('online', onVisibility)
  })

  return {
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
  }
}
