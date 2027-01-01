import type { CreateAction, DraftAction } from '#shared/assistant'

/**
 * An object this conversation saved, with the card that created it.
 *
 * `id` is null for a create whose reply was lost and whose card later left the
 * draft: the object may exist, the tab never learned. Such an entry is never
 * sent to the model — there is nothing to point at — but the conversation still
 * counts as one that has saved something.
 */
export interface SavedEntry {
  id:   string | null
  card: CreateAction
}

export function isCreate(action: DraftAction): action is CreateAction {
  return action.type !== 'update_task'
}

/** The card as a string that does not depend on the order of its keys. */
export function stableCard(card: CreateAction): string {
  return JSON.stringify(card, Object.keys(card).sort())
}
