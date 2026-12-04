import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Vitest runs the pure logic under src/lib — the quick-record parser
 * above all, which turns a dictated sentence into numbers that move a
 * farmer's flock count and therefore must not ship unverified.
 *
 * Deliberately NOT wired into `next build`. The build stays exactly as
 * it was, so adding tests cannot change what gets deployed.
 *
 * The include glob also picks up src/record-core, the shared parser
 * subtree. That is on purpose: the package's own 257 tests now run on
 * every `npm test` here, so a change made to the parser in this repo
 * cannot pass without satisfying the suite the Android app relies on.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
  resolve: {
    alias: {
      // Listed before '@' so the intent is readable, though the two do
      // not actually collide: an alias key matches only an exact
      // specifier or one that continues with a slash, and
      // '@fsi/record-core' does not begin with '@/'.
      '@fsi/record-core': path.resolve(here, 'src/record-core/src/index.ts'),
      '@': path.resolve(here, 'src'),
    },
  },
});
