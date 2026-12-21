// Keep the first content paint ahead of the optional WebGL module graph.
export function scheduleScene(win, load) {
  let started = false, queued = false, painted = true, observer;
  const hidden = () => win.document.visibilityState === 'hidden';
  const queue = () => {
    if (started || queued || hidden() || !painted) return;
    queued = true;
    win.requestAnimationFrame(() => win.requestAnimationFrame(() => {
      if (hidden()) { queued = false; return; }
      const run = () => {
        if (started) return;
        if (hidden()) { queued = false; return; }
        started = true;
        win.document.removeEventListener('visibilitychange', queue);
        Promise.resolve().then(load).catch(error => {
          const button = win.document.querySelector('#motion');
          if (button) button.hidden = true;
          win.console.error('Background animation could not load.', error);
        });
      };
      if (typeof win.requestIdleCallback === 'function') win.requestIdleCallback(run, { timeout: 500 });
      else win.setTimeout(run, 0);
    }));
  };
  // Two RAF callbacks alone can run before FCP while fonts/CSS are still settling.
  if (win.PerformanceObserver?.supportedEntryTypes?.includes('paint')) {
    painted = Boolean(win.performance?.getEntriesByName('first-contentful-paint').length);
    if (!painted) {
      try {
        observer = new win.PerformanceObserver(list => {
          if (list.getEntries().some(entry => entry.name === 'first-contentful-paint')) {
            painted = true;
            observer.disconnect();
            queue();
          }
        });
        observer.observe({ type: 'paint', buffered: true });
      } catch {
        observer?.disconnect();
        painted = true;
      }
    }
  }
  win.document.addEventListener('visibilitychange', queue);
  queue();
}

if (typeof window !== 'undefined') {
  scheduleScene(window, () => import('/_wip/bubblegum-contact.js'));
}
