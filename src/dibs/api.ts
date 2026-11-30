import type { DibsMutation, DibsState } from '../../shared/dibs'

const PASSPHRASE_KEY = 'dibs:passphrase'
const NAME_KEY = 'dibs:name'
const CACHE_KEY = 'dibs:state'
const SURPRISE_KEY = 'dibs:surprise'
const ACTIVE_KEY = 'dibs:list'

export class UnauthorizedError extends Error {}
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

// localStorage can throw (private mode, storage disabled), so guard every access.
function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* ignore */
  }
}

export const getPassphrase = () => read(PASSPHRASE_KEY)
export const setPassphrase = (value: string | null) => write(PASSPHRASE_KEY, value)
export const getName = () => read(NAME_KEY) ?? ''
export const setName = (value: string) => write(NAME_KEY, value || null)
export const getSurprise = () => read(SURPRISE_KEY) === '1'
export const setSurprise = (on: boolean) => write(SURPRISE_KEY, on ? '1' : null)
export const getActiveList = () => read(ACTIVE_KEY)
export const setActiveList = (id: string | null) => write(ACTIVE_KEY, id)

export function readCachedState(): DibsState {
  try {
    const parsed = JSON.parse(read(CACHE_KEY) ?? 'null') as DibsState | null
    if (parsed && Array.isArray(parsed.lists) && Array.isArray(parsed.items)) return parsed
  } catch {
    /* fall through */
  }
  return { lists: [], items: [] }
}

export const cacheState = (state: DibsState) => write(CACHE_KEY, JSON.stringify(state))

async function request(mutation?: DibsMutation): Promise<DibsState> {
  const response = await fetch('/api/dibs', {
    method: mutation ? 'POST' : 'GET',
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${getPassphrase() ?? ''}`,
      ...(mutation && { 'Content-Type': 'application/json' }),
    },
    body: mutation && JSON.stringify(mutation),
  })

  if (response.status === 401) throw new UnauthorizedError()
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null
    throw new ApiError(body?.error ?? 'That didn’t save', response.status)
  }
  return (await response.json()) as DibsState
}

export const fetchState = () => request()
export const sendMutation = (mutation: DibsMutation) => request(mutation)
