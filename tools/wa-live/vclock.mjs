/**
 * A virtual clock for the clip page (injected before the page loads), so the recorder can step the
 * moment frame by frame: every frame is exactly 1/30 s of animation however slow the screenshot,
 * a smooth 30 fps clip instead of a real-time screen recording that drops frames.
 *
 * Off until `__vt.start()` (the page loads and fetches on the real clock). Then Date.now,
 * performance.now, setTimeout / setInterval and requestAnimationFrame run on virtual time, and every
 * CSS / Web Animation (document.getAnimations(): CSS keyframes, transitions, motion's WAAPI
 * animations) is paused and seeked to its virtual age on each step. `__vt.step(ms)` advances the
 * clock: due timers, then the frame callbacks, then the animations; the recorder then screenshots.
 */
export const VCLOCK_SCRIPT = `(() => {
  const real = {
    perf: performance.now.bind(performance),
    date: Date.now,
    raf: window.requestAnimationFrame.bind(window),
    caf: window.cancelAnimationFrame.bind(window),
    st: window.setTimeout.bind(window),
    ct: window.clearTimeout.bind(window),
    si: window.setInterval.bind(window),
    ci: window.clearInterval.bind(window),
  };
  let on = false, v = 0, perf0 = 0, date0 = 0;
  const rafs = new Map();
  const timers = new Map();
  let ids = 5e8;
  const born = new WeakMap();
  performance.now = () => (on ? perf0 + v : real.perf());
  Date.now = () => (on ? date0 + v : real.date());
  const RealDate = Date;
  window.requestAnimationFrame = cb => { if (!on) return real.raf(cb); const id = ++ids; rafs.set(id, cb); return id; };
  window.cancelAnimationFrame = id => { if (rafs.delete(id)) return; real.caf(id); };
  const add = (fn, ms, args, every) => { const id = ++ids; timers.set(id, { at: v + Math.max(0, Number(ms) || 0), fn, args, every }); return id; };
  window.setTimeout = (fn, ms, ...args) => (on ? add(fn, ms, args, null) : real.st(fn, ms, ...args));
  window.clearTimeout = id => { if (timers.delete(id)) return; real.ct(id); };
  window.setInterval = (fn, ms, ...args) => (on ? add(fn, ms, args, Math.max(1, Number(ms) || 0)) : real.si(fn, ms, ...args));
  window.clearInterval = id => { if (timers.delete(id)) return; real.ci(id); };
  const seek = () => {
    for (const a of document.getAnimations()) {
      if (!born.has(a)) {
        // first seen: its age so far on the virtual clock (a fresh one is ~0)
        born.set(a, v - Math.max(0, Number(a.currentTime) || 0) * 0);
        try { a.pause(); } catch (e) {}
      }
      try { a.currentTime = v - born.get(a); } catch (e) {}
    }
  };
  window.__vt = {
    start() { perf0 = real.perf(); date0 = real.date(); v = 0; on = true; seek(); return date0; },
    now() { return v; },
    async step(ms) {
      v += ms;
      for (let guard = 0; guard < 2000; guard++) {
        let next = null;
        for (const [id, t] of timers) if (t.at <= v && (!next || t.at < next[1].at)) next = [id, t];
        if (!next) break;
        const [id, t] = next;
        if (t.every != null) t.at += t.every; else timers.delete(id);
        try { typeof t.fn === 'function' ? t.fn(...(t.args || [])) : (0, eval)(String(t.fn)); } catch (e) {}
      }
      const cbs = [...rafs.values()];
      rafs.clear();
      for (const cb of cbs) { try { cb(perf0 + v); } catch (e) {} }
      // React commits and new animations start on microtasks / the real frame: let them land, then seek.
      await new Promise(r => real.st(r, 0));
      seek();
      await new Promise(r => real.raf(() => r()));
    },
  };
})();`;
