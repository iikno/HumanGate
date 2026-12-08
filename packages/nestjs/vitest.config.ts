import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Nest needs decorator metadata; esbuild does not emit it, SWC does.
export default defineConfig({ plugins: [swc.vite({ module: { type: 'es6' } })] });
