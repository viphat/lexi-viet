# Permanent entry deletion design

## Purpose

Learners can archive an entry when it should leave the active collection, but
they currently cannot remove an accidental, obsolete, or unwanted capture.
This design adds a deliberate permanent deletion path for every saved entry:
words (including phrases) and sentences.

## Scope

- Add a Delete button to the selected Collection entry header, alongside the
  existing Archive/Restore action.
- Require the browser's native confirmation dialog before a permanent delete.
- Route deletion through a typed background request and the entry store's
  existing serialized mutation boundary.
- Remove the deleted entry from the Collection's local state and choose a
  sensible next visible selection.
- Cover the storage, background request, and dashboard interaction with tests.

## Non-goals

- A trash, undo period, backup restore flow, or bulk deletion.
- Deleting individual occurrences from a word/phrase or individual clozes from
  a sentence. The existing Delete cloze control remains separate.
- Altering dictionary data, review-log history, import/export formats, network
  behavior, manifest permissions, or saved API credentials.

## Design

### Learner interaction

The selected entry's header presents `Delete` beside `Archive` or `Restore`.
Clicking Delete calls `window.confirm` with the entry text and a clear statement
that removal is permanent. Cancelling makes no request and leaves the view
unchanged. Confirming starts the delete request.

The native dialog is intentionally used instead of a custom modal: it is
familiar, keyboard-accessible, blocks accidental second clicks, and keeps this
small destructive action from adding a dialog state machine.

On success, the Collection removes the entry from its local `entries` state,
clears selection-dependent dictionary feedback and lookup output, and selects
the entry that follows the deleted one in the current filtered result list. If
there is no following result, it selects the preceding visible result; if none
remain, it shows the existing empty detail state. This ensures the learner is
never left looking at deleted information.

On a rejected request, a missing entry result, or a transport failure, the entry
remains displayed and the existing Collection error surface says it could not
be deleted.

### Data flow

`LexiVietRequest` gains `{ type: 'delete-entry'; entryId: string }`. The
background handler routes it directly to `deleteEntry(entryId)` in
`src/lib/entry-store.ts`.

`deleteEntry` uses `mutateEntriesConditionally`. It finds the target by ID;
when missing it returns `{ ok: false, code: 'ENTRY_NOT_FOUND' }` with
`commit: false`, so it performs no storage write. When present it removes only
that array item and returns `{ ok: true }` with `commit: true`. The existing
private `enqueue` tail remains the atomic mutation boundary, so a deletion
cannot clobber a simultaneous capture, patch, grade, cloze change, or
enrichment write.

Deleting an entry also removes all state nested within that entry: a word's
review card, or a sentence's clozes and their cards. Review log records are
historical activity and are deliberately retained; they contain only IDs and
can safely outlive the removed entry, just as entries can disappear between a
review queue read and a grade request today.

### Constraints

- `src/lib/entry-store.ts` remains the only module accessing
  `chrome.storage.local`.
- UI code never writes a reconstructed collection; it updates React state only
  after the background confirms the persisted mutation.
- A missing or rejected deletion writes nothing.
- Captured `entry.text` is never edited or repurposed; it is only displayed in
  the confirmation prompt as plain text.
- No new runtime dependency, permission, host permission, network request, or
  visible non-English string.

## Testing

- Entry-store tests prove deletion removes exactly one entry, serializes with a
  concurrent mutation, and does not write storage for a missing ID.
- Background tests prove the new typed request reaches the store result.
- Dashboard tests prove a confirmed action sends the exact request, cancellation
  sends none, successful deletion removes the list row and advances selection,
  and failures retain the entry with an error.

## Recorded decisions and limits

- “Phrase” is not a separate persisted kind: it is a `word` entry with
  multi-word text. One deletion path therefore covers Word, Phrase, and
  Sentence without a type-specific branch.
- Deletion is permanent after one native confirmation. An undo/trash system is
  intentionally deferred because it requires its own retention and recovery
  semantics.
- Delete is available regardless of Inbox/Archived status. Archive is a
  reversible workflow state; Delete is removal.
