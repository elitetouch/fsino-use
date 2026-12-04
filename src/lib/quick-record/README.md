# quick-record: what is still local, and what moved

The parser no longer lives here. It lives in `src/record-core`, a
`git subtree` of the `@fsi/record-core` package, which the Android app
consumes from the same repository.

**Import it from the package root**, never from a file inside the
subtree:

```ts
import { parseQuickRecord, buildQuickRecordPayloads } from '@fsi/record-core';
```

The alias is declared twice, once in `tsconfig.json` (which Next.js
reads for its own module resolution) and once in `vitest.config.ts`.
Both have to agree.

## What stays in this directory

Four things, all of which need something a pure package cannot have:

| File | Why it cannot move |
| --- | --- |
| `learning.ts` | Per-farmer learned words. Needs IndexedDB. |
| `learn-from-save.ts` | Observes a save. Needs the learning store. |
| `vocab-sync.ts` | Background sync of learned words. Needs the service worker. |
| `use-dictation.ts` | A React hook over the Web Speech API. Needs the DOM. |

Everything else is parsing, which is pure, and therefore shared.

## Changing the parser

Do not edit `src/record-core` in this repository. A local edit there
is drift: the Android app pulls from the package, so it will not see
your change, and your next `git subtree pull` will conflict with it.

Make the change in the package, then pull it in:

```bash
git subtree pull --prefix src/record-core \
  https://github.com/farmsupport-innovation/vocabulary-overlay.git main --squash
```

The package's own 257 tests run as part of `npm test` here, so a
parser change that breaks the Android app's suite cannot pass review
in this repository either. That is the point of the arrangement: there
is one copy of the vocabulary, and one definition of what a sentence
means.
