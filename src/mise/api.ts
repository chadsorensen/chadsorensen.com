import type { MiseMutation, MiseResponse, MiseState } from '../../shared/mise'

const PASSPHRASE_KEY = 'mise:passphrase'
const NAME_KEY = 'mise:name'
const CACHE_KEY = 'mise:state'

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
    /* ignore (full or disabled) */
  }
}

export const getPassphrase = () => read(PASSPHRASE_KEY)
export const setPassphrase = (value: string | null) => write(PASSPHRASE_KEY, value)
export const getName = () => read(NAME_KEY) ?? ''
export const setName = (value: string) => write(NAME_KEY, value || null)

/** Last copy from the server, so recipes open instantly and work with no signal. */
export function readCachedState(): MiseState | null {
  try {
    const parsed = JSON.parse(read(CACHE_KEY) ?? 'null') as MiseState | null
    return parsed && Array.isArray(parsed.recipes) ? parsed : null
  } catch {
    return null
  }
}

export const cacheState = (state: MiseState | null) => write(CACHE_KEY, state && JSON.stringify(state))

async function request(mutation?: MiseMutation, since?: number): Promise<MiseResponse> {
  const url = !mutation && since !== undefined && since >= 0 ? `/api/mise?since=${since}` : '/api/mise'
  const response = await fetch(url, {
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
    if (response.status < 500 && body?.error) throw new ApiError(body.error, response.status)
    throw new Error(`Mise API ${response.status}`)
  }
  return (await response.json()) as MiseResponse
}

export const fetchState = (since?: number) => request(undefined, since)
export const sendMutation = (mutation: MiseMutation) => request(mutation)
