import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

test('an unchanged translation retains the LCD raster and its observers', async () => {
  const bundle = await build({
    stdin: { contents: `export { createCaptionRaster } from './webview/forms/caption-raster.js';
      export { hintedTextWidth } from './webview/forms/font-metrics.mjs';
      export { createRoot, createSignal, flush } from 'solid-js';`,
      resolveDir: fileURLToPath(new URL('..', import.meta.url)) },
    bundle: true, write: false, platform: 'browser', format: 'cjs',
    conditions: ['browser', 'production'], define: { 'process.env.NODE_ENV': '"production"' },
  });
  const module = { exports: {} }, observers = [], painted = [];
  class Observer {
    constructor(draw) { this.draw = draw; observers.push(this); }
    observe() { this.live = true; }
    disconnect() { this.live = false; }
  }
  const family = 'ESKA Taxi Sans', weight = '400';
  runInNewContext(bundle.outputFiles[0].text, { module, console, queueMicrotask,
    getComputedStyle: () => ({ fontFamily: family, fontWeight: weight }),
    ResizeObserver: Observer, MutationObserver: Observer });
  const { createRoot, createSignal, createCaptionRaster, hintedTextWidth, flush } = module.exports;
  const label = { classList: { contains: () => false } };
  let rasterizations = 0;
  const runtime = {
    issue() {},
    async face() {
      return { raster(text, pixels) {
        rasterizations++;
        return { text, advance: hintedTextWidth(text, { family, pixels, weight }) };
      } };
    },
  };
  const [strings, setStrings] = createSignal({ title: 'Дата' });
  const dispose = createRoot(cleanup => {
    createCaptionRaster({ enabled: true, runtime, get text() { return strings().title; } }, {
      target: () => label, mode: 'lcd', dependencies: () => [],
      paint: ({ raster }) => painted.push(raster.text),
    });
    return cleanup;
  });
  async function settle() { flush(); await Promise.resolve(); flush(); }
  await settle();
  setStrings({ title: 'Дата' });
  await settle();
  assert.equal(rasterizations, 1);
  assert.equal(observers.length, 2);
  assert.ok(observers.every(observer => observer.live));
  for (const observer of observers) observer.draw();
  assert.deepEqual(painted, ['Дата', 'Дата', 'Дата'], 'resize and appearance still redraw');
  setStrings({ title: 'Date' });
  await settle();
  assert.equal(rasterizations, 2);
  assert.deepEqual(observers.map(observer => observer.live), [false, false, true, true]);
  assert.equal(painted.at(-1), 'Date');
  dispose();
  assert.ok(observers.every(observer => !observer.live));
  for (const observer of observers) observer.draw();
  assert.equal(painted.length, 4, 'queued callbacks are harmless after disposal');
});
