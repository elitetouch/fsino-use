# @fsi/record-core

Turns one sentence from a farmer into the records our API accepts.

```
"30 birds died and I gave them 2 bags of feed"
  -> [ dead: 30 ]  [ feed: 2 bags ]  -> two daily-record bodies
```

Shared by the web app and the Android app. Pure TypeScript: no DOM, no
React, no network, no storage. It runs anywhere JavaScript runs.

## If you were given this as a zip

The repo is the source of truth; a zip is a snapshot of it and goes
stale the moment anyone fixes a word. Unzip it into the mobile app to
get moving, then switch to the subtree below as soon as your GitHub
access works, so updates flow instead of being re-sent by hand.

```bash
unzip fsi-record-core.zip -d src/record-core
cd src/record-core && npm install && npm test   # expect 257 passing
```

## Install

Add it as a dependency, or pull it in with `git subtree`:

```bash
git subtree add --prefix src/record-core \
  git@github.com:<org>/fsi-record-core.git main --squash

# later, to take updates
git subtree pull --prefix src/record-core \
  git@github.com:<org>/fsi-record-core.git main --squash
```

## Use

```ts
import {
  parseQuickRecord,
  buildQuickRecordPayloads,
  buildExpensePayloads,
} from '@fsi/record-core';

const parsed = parseQuickRecord(text, {
  currentBirds: 480,            // flags a loss bigger than the flock
  productionType: 'broiler',    // broilers do not lay, so no egg records
  schedule,                     // this flock's protocol, optional
  today: '2026-11-29',
});

// Show parsed.fields as chips. Let the farmer correct or remove them.
// Only pass back what they confirmed.

const records = buildQuickRecordPayloads(kept, {
  recordDate: '2026-11-29',
  moment: parsed.moment,
  note: parsed.leftover,
});

const expenses = buildExpensePayloads(kept, {
  recordDate: '2026-11-29',
  currency: 'NGN',              // from farm settings, never from speech
  flockId,
});
```

`records` go to `POST /flocks/{id}/daily-records`, one at a time, in
order. `expenses` go to `POST /expenses`.

## Rules

**One copy.** Both apps consume this package. Do not fork it. A word
added on one side only means the same sentence is understood on one
platform and refused on the other.

**Only confirmed fields reach the builders.** `parseQuickRecord` returns
a proposal. The builders expect a decision. Anything marked
`confidence: 'low'` must be visibly flagged, and a vaccination or
treatment with no name must not be saveable.

**Currency comes from settings.** Never from what the farmer said.

**Post sequentially.** Each record shifts the flock's bird count, and
the next one is validated against it.

## Tests

```bash
npm install
npm test        # 226 tests
npm run typecheck
```

They are the specification of the farm's vocabulary. Keep them green,
and add one whenever you add a word.

## What is not in here

Learned words, where a farmer's own term is promoted after repeated
use, need persistent storage and so live in each app. The interface is
four functions: `observe`, `activeAliases`, `forgetAlias`, `forgetAll`.
Pass the result into `parseQuickRecord` as `ctx.aliases`, a
`Map<string, FieldKind>`.
