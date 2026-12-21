import test from 'node:test';
import assert from 'node:assert/strict';

async function scheduler() {
  try { return (await import('./scene-loader.js')).scheduleScene; }
  catch (error) { if (error.code === 'ERR_MODULE_NOT_FOUND') return undefined; throw error; }
}
function browser() {
  const document = new EventTarget();
  document.readyState = 'complete';
  document.visibilityState = 'visible';
  const frames = [], idle = [], timers = [], errors = [];
  const motion = { hidden: false };
  document.querySelector = selector => selector === '#motion' ? motion : null;
  return {
    document, frames, idle, timers, errors, motion,
    console: { error: (...args) => errors.push(args) },
    requestAnimationFrame: callback => frames.push(callback),
    requestIdleCallback: (callback, options) => idle.push({ callback, options }),
    setTimeout: callback => timers.push(callback),
  };
}

test('scene waits for two paint opportunities and idle time before loading once', async () => {
  const scheduleScene = await scheduler();
  assert.equal(typeof scheduleScene, 'function', 'A deferred scene scheduler must exist');
  const win = browser();
  let imports = 0;
  scheduleScene(win, () => { imports++; });
  assert.equal(imports, 0);
  assert.equal(win.frames.length, 1);
  win.frames.shift()();
  assert.equal(imports, 0);
  win.frames.shift()();
  assert.equal(imports, 0);
  assert.equal(win.idle.length, 1);
  assert.equal(win.idle[0].options.timeout, 500);
  win.idle.shift().callback();
  await Promise.resolve();
  assert.equal(imports, 1);
  win.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(win.frames.length, 0);
});

test('a hidden tab defers its scene and rechecks visibility before idle loading', async () => {
  const scheduleScene = await scheduler();
  const win = browser();
  win.document.visibilityState = 'hidden';
  let imports = 0;
  scheduleScene(win, () => { imports++; });
  assert.equal(win.frames.length, 0, 'Background tabs must not queue scene work');
  win.document.visibilityState = 'visible';
  win.document.dispatchEvent(new Event('visibilitychange'));
  win.frames.shift()(); win.frames.shift()();
  win.document.visibilityState = 'hidden';
  win.idle.shift().callback();
  await Promise.resolve();
  assert.equal(imports, 0);
  win.document.visibilityState = 'visible';
  win.document.dispatchEvent(new Event('visibilitychange'));
  win.frames.shift()(); win.frames.shift()(); win.idle.shift().callback();
  await Promise.resolve();
  assert.equal(imports, 1);
});

test('browsers without requestIdleCallback use a timer after the paint opportunities', async () => {
  const scheduleScene = await scheduler();
  const win = browser();
  delete win.requestIdleCallback;
  let imports = 0;
  scheduleScene(win, () => { imports++; });
  win.frames.shift()(); win.frames.shift()();
  assert.equal(imports, 0);
  win.timers.shift()();
  await Promise.resolve();
  assert.equal(imports, 1);
});

test('an optional scene download failure hides only its unavailable motion control', async () => {
  const scheduleScene = await scheduler();
  const win = browser();
  scheduleScene(win, () => { throw new Error('offline'); });
  win.frames.shift()(); win.frames.shift()(); win.idle.shift().callback();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(win.motion.hidden, true);
  assert.equal(win.errors.length, 1);
});

test('supported paint timing holds scene startup until content actually paints', async () => {
  const scheduleScene = await scheduler();
  const win = browser();
  let observer;
  win.performance = { getEntriesByName: () => [] };
  win.PerformanceObserver = class {
    static supportedEntryTypes = ['paint'];
    constructor(callback) { this.callback = callback; observer = this; }
    observe(options) { this.options = options; }
    disconnect() { this.disconnected = true; }
  };
  let imports = 0;
  scheduleScene(win, () => { imports++; });
  assert.equal(win.frames.length, 0, 'RAF alone does not establish a content paint');
  assert.deepEqual(observer.options, { type: 'paint', buffered: true });
  observer.callback({ getEntries: () => [{ name: 'first-paint' }] });
  assert.equal(win.frames.length, 0);
  observer.callback({ getEntries: () => [{ name: 'first-contentful-paint' }] });
  win.frames.shift()(); win.frames.shift()(); win.idle.shift().callback();
  await Promise.resolve();
  assert.equal(imports, 1);
  assert.equal(observer.disconnected, true);
});
