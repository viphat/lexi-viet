# Storage quota reporting and dictionary sharding design

## Purpose

A learner reported that saving a DeepSeek API key failed with "Could not save
the key.", and that saving the provider failed too. Neither message named a
cause. The investigation found `chrome.storage.local` sitting at its 10 MB
default cap, filled by a single imported dictionary, which made Chrome refuse
every write in the extension — including the few dozen bytes of an AI setting.

This design covers two changes that follow from that finding:

1. A full store can no longer block small writes, and when a write does fail
   for want of space it says so.
2. The dictionary index no longer lives in one value that must be read whole.

## Findings

Measured in the reporting learner's browser:

| key | bytes in use |
| --- | --- |
| `activeDictionary` | 17.71 MB |
| `entries` | 0.00 MB |
| **total** | **17.71 MB** |

The learner had two saved words. The dictionary accounted for the entire
footprint, because an import stores every headword and every inflection in the
source file regardless of what has been captured.

Three separate defects contributed:

- **No `unlimitedStorage`.** The manifest requested `storage` only, capping
  `storage.local` at 10 MB. Past that cap Chrome rejects every `set`.
- **Quota failures were unreportable.** `handleRequest` let the rejection
  escape, which closes the message port. In the dashboard that is
  indistinguishable from a terminated service worker, so both `catch` blocks in
  `SettingsView` reported the generic "Could not save …". The learner was told
  to "Enter an API key." about a key they had typed correctly.
- **Every lookup deserialized the whole dictionary.** `lookup-dictionary` read
  the entire `activeDictionary` value to find one headword, and
  `getDictionaryStatus` read all 17.71 MB just to display a headword count.

## Scope

- Request `unlimitedStorage`.
- Report a quota failure as its own code through the AI settings and key paths.
- Split the dictionary index across shards, migrating existing data in place.

## Non-goals

- Moving the dictionary to IndexedDB. Sharding removes the whole-file read at a
  fraction of the cost, without a new dependency and without amending the
  architecture boundary that keeps `src/lib/entry-store.ts` the only module
  touching `storage.local`. IndexedDB remains the option if per-lookup cost ever
  needs to drop from kilobytes to bytes.
- A "delete dictionary" control. The Dictionary tab offers import and restore;
  adding removal is a separate piece of work.
- Reporting quota failures through the capture, review, and cloze paths. They
  share the same underlying detection but keep their existing messages.
- Bounding dictionary size at import time.

## Constraints

- `src/lib/entry-store.ts` remains the sole module that accesses
  `chrome.storage.local`, enforced by `tests/architecture.test.ts`.
- `lookupDictionary` stays pure and synchronous, and its existing tests stay
  unchanged.
- A learner with a dictionary already stored must not have to re-import it, and
  must never be left without one.

## Design

### Permission

`unlimitedStorage` joins the required permission array. It carries no
install-time permission warning. `tests/config.test.ts` pins the array, so the
addition is deliberate rather than incidental privilege creep.

### Quota reporting

`entry-store.ts` funnels every write through one `setLocal` helper. It catches
the storage rejection, and when the message matches `/quota/i` — Chrome words it
`Resource::kQuotaBytes quota exceeded`, Firefox `QuotaExceededError`, neither a
stable code — rethrows it as a typed `StorageQuotaExceededError`. Any other
failure propagates untouched, so a genuine bug is never relabelled.

`background.ts` wraps the two AI settings writes in `quotaAware`, which converts
that one error type into `{ ok: false, code: 'STORAGE_QUOTA_EXCEEDED' }`. The
code joins `INVALID_AI_SETTING` in a shared `AiWriteErrorCode` union, so the
dashboard must handle it to typecheck.

`SettingsView` maps the code to a message naming a full store. It deliberately
does not instruct the learner to delete the dictionary: no such control exists,
and pointing at a control that is not there is worse than naming the cause.

### Dictionary layout

An import writes:

| key | contents |
| --- | --- |
| `dictionaryMeta` | source, attribution, activation time, entry count, shard count |
| `dictionaryShard:h:<0..255>` | headword key → entry |
| `dictionaryShard:i:<0..255>` | inflection key → headword key |

Placement is FNV-1a over the normalized key, modulo 256. The hash must be
deterministic across sessions, because a key has to be read from the shard it
was written to, and must spread evenly, because one oversized shard would undo
the split. `shardCount` is recorded in the metadata: a lookup must use the
layout the data was written in.

Every shard is written on every import, empty ones included. A write that only
touched the shards it happened to fill would leave a previous dictionary's
entries answering lookups underneath the new one.

Metadata is written last. A reader treats it as the record that a dictionary
exists, so an interrupted write leaves nothing half-readable.

### Sliced reads

The lookup logic is untouched. Instead, `dictionaryLookupKeys(text)` enumerates
every key `lookupDictionary` could probe — the normalized whole phrase, plus
each component of a multi-word phrase. `readDictionarySlice` reads only those
shards and assembles a value shaped exactly like a whole index, which the
existing pure lookup then runs against.

Resolution takes two rounds, because an inflection and the headword it resolves
to are independent keys and nothing says they share a shard. The first round
reads the shards for the candidate keys; the second fetches the headwords that
the first round's inflections pointed at.

The two functions are kept in the same module deliberately. If the lookup learns
to probe a new key and the key enumerator does not, a sliced lookup starts
silently reporting no match. `tests/dictionary-shards.test.ts` pins the contract
by asserting a slice answers identically to the full index.

Shard contents arrive from storage as ordinary objects, so every read of them
goes through an own-property check. Without it `shard.__proto__` answers with
`Object.prototype` for a headword a learner can legitimately look up, and
assigning it into the slice would set the slice's prototype instead of an entry.

### Migration

`currentMeta()` is the single entry point that guarantees callers see the
sharded layout. It reads the metadata, and finding none, looks for the legacy
`activeDictionary` key and rewrites it.

Order matters: shards down, metadata down, and only then the legacy key removed.
A rewrite that failed after dropping the old key would leave the learner with no
dictionary and no way back to it. Failing before that point simply means the
next read retries. The migration runs inside the store's mutation queue, so
concurrent lookups cannot start it twice.

## Measurements

A synthetic 60,000-headword dictionary, sized to match the reported 17.71 MB:

| | before | after |
| --- | --- | --- |
| whole index | 17.68 MB | — |
| headword shard | — | 44.8–70.3 KB |
| inflection shard | — | ≤ 18.1 KB |
| two-word lookup reads | 17.68 MB | 228 KB |

A 79× reduction, with shard sizes spread evenly enough to confirm the hash is
not concentrating keys.

## Testing

- `tests/config.test.ts` — the permission array, pinned.
- `tests/background.test.ts` — quota reported as its own code; invalid input
  still rejected before reaching storage; a non-quota storage failure still
  propagates.
- `tests/settings-view.test.tsx` — a full store named rather than the field
  blamed, for both the key and the provider.
- `tests/dictionary-shards.test.ts` — deterministic placement, even spread,
  every shard emitted, and a slice answering identically to the full index.
- `tests/dictionary-storage.test.ts` — bounded reads, status without touching an
  entry shard, no remnants of a replaced dictionary, prototype-shaped headwords,
  and migration: serving the old layout, rewriting it, running once, and
  retaining the old key when the rewrite fails.

## Consequences

- `getActiveDictionary` is gone. It existed to return the whole index, which is
  the thing being eliminated. Callers use `readDictionarySlice` or the status.
- The first lookup or status read after upgrading pays a one-time rewrite of the
  existing dictionary.
- Nothing bounds dictionary size now that the cap is lifted. That was already
  true in effect — the cap did not prevent a 17.71 MB dictionary from being
  stored, it only broke every later write.
