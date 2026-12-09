/** Shared between the /boxing-day-bowl-a-thon page and the api/bowlathon function. */

export interface BowlathonSignup {
  /** Display name(s) as the guest typed them, e.g. "The Sorensens". */
  names: string
  /** Everyone coming in this party, 1..MAX_PARTY. */
  party: number
  createdAt: number
  updatedAt: number
}

export interface BowlathonState {
  signups: BowlathonSignup[]
}

/**
 * POST bodies. `op` defaults to "save" so a plain { names, party } still works.
 * - save:   add a party, or update the size of the party with that name.
 *           With `from`, rename the party that was saved under `from`.
 * - remove: take the party with that name off the list.
 */
export type BowlathonMutation =
  | { op?: 'save'; names: string; party: number; from?: string; website?: string }
  | { op: 'remove'; names: string; website?: string }

export const MAX_NAME_LENGTH = 80
export const MAX_PARTY = 30
export const MAX_SIGNUPS = 400

/** Trims and collapses whitespace; null when empty or too long. */
export function cleanNames(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const names = value.trim().replace(/\s+/g, ' ')
  return names.length > 0 && names.length <= MAX_NAME_LENGTH ? names : null
}

export function cleanParty(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_PARTY ? n : null
}

/** One line per name: "The Sorensens" and "the  sorensens" are the same entry. */
export const nameKey = (names: string) => names.trim().replace(/\s+/g, ' ').toLowerCase()
