// The panel's state. The snapshot and filters mirror the plugin's storage by hand (STORAGE_KEYS):
// a `persist: 'storage'` atom keeps only the first set a panel makes to it in Orca 1.4.292.
import { atom, set, storage, type Atom, type Tone } from 'orca'
import { DEFAULT_FILTERS, type Filters, type Snapshot } from '../protocol'

export const snapshot = atom<Snapshot | null>('snapshot', null)
export const filters = atom<Filters>('filters', DEFAULT_FILTERS)
export const loading = atom(false)
/** A failed request to the worker (not a CLI error: those come inside the snapshot). */
export const failure = atom<string | null>(null)
/** How many task cards to draw: the render limit is 5000 nodes, a card is ~40. */
export const PAGE = 25
export const shown = atom(PAGE)
/** Last "open chat" result per task id. */
export const notes = atom<Record<string, { tone: Tone; text: string }>>({})

/** Keys the person changed in this run: a stored value that loads late must not undo them. */
export const touched = new Set<string>()

export function remember<T>(target: Atom<T>, key: string, value: T): void {
  touched.add(key)
  set(target, value)
  void storage.set(key, value as never).catch(() => {})
}
