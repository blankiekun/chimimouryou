import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.js';

// Unit tests (`pnpm test`); see CONTRIBUTING.md for running them without Node.js.
export default mergeConfig(
  viteConfig,
  defineConfig({
    // Svelte's browser build, so component tests run onMount and updates.
    resolve: { conditions: ['browser'] },
    test: {
      include: ['src/**/*.test.ts'],
      // Chromium only: `pnpm test:browser` (vitest.browser.config.js).
      exclude: [...configDefaults.exclude, 'src/**/*.browser.test.ts'],
      environment: 'jsdom',
      setupFiles: ['src/test-setup.ts'],
      // Imports JSON without import attributes, which Node refuses outside Vite.
      server: { deps: { inline: ['kanji-processor'] } }
    }
  })
);
