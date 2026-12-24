(() => {
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  const root = document.documentElement;
  const screenEl = $('.screen');
  const appContent = $('.app-content');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  // Enables :active press states on iOS Safari.
  document.addEventListener('touchstart', () => {}, { passive: true });
  // Native apps don't pinch-zoom the whole UI.
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  // ---------- Saved data ----------
  // Workouts and the profile live in the account (shared/app-data.js). Training settings, equipment and
  // today's progress stay on this device, kept separately for each account. Each part of the app
  // registers a getter in `savers`; saveStore() merges them over what was loaded.
  const APP_DATA = window.AppData;
  const STORE_KEY = APP_DATA.userKey();
  const stored = (() => {
    try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
  })();
  const savers = {};
  let saveTimer;
  function saveStore() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      Object.entries(savers).forEach(([k, get]) => { stored[k] = get(); });
      try { localStorage.setItem(STORE_KEY, JSON.stringify(stored)); } catch { /* private mode or full */ }
    }, 120);
  }
  const isoDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ---------- Haptics ----------
  // iOS Safari 18+ fires a system haptic when a switch-style checkbox is toggled via its label.
  const settings = { haptics: true, reminders: false, restReminders: true, deload: false };
  let hapticLabel;
  function haptic() {
    if (!settings.haptics) return;
    if (navigator.vibrate) { navigator.vibrate(10); return; }
    if (!hapticLabel) {
      hapticLabel = document.createElement('label');
      hapticLabel.style.display = 'none';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.setAttribute('switch', '');
      hapticLabel.append(input);
      document.body.append(hapticLabel);
    }
    hapticLabel.click();
  }

  // ---------- Physics ----------
  // Apple-style spring: damping ratio + response (seconds), mass 1.
  function spring({ from, to, velocity = 0, damping = 1, response = 0.38, precision = 0.5, onUpdate, onDone }) {
    if (reduceMotion.matches) {
      onUpdate(to);
      onDone?.();
      return { stop() {} };
    }
    const k = (2 * Math.PI / response) ** 2;
    const c = (4 * Math.PI * damping) / response;
    let x = from, v = velocity, last = performance.now(), raf;
    const step = (now) => {
      const dt = Math.min(0.064, (now - last) / 1000);
      last = now;
      for (let i = 0; i < 8; i++) {
        const h = dt / 8;
        v += (-k * (x - to) - c * v) * h;
        x += v * h;
      }
      if (Math.abs(x - to) < precision && Math.abs(v) < precision * 20) {
        onUpdate(to);
        onDone?.();
        return;
      }
      onUpdate(x);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return { stop: () => cancelAnimationFrame(raf) };
  }

  // Where a flick would come to rest (UIScrollView deceleration).
  const project = (velocity, rate = 0.998) => (velocity / 1000) * rate / (1 - rate);
  const rubberband = (x, dim, c = 0.55) => (x * dim * c) / (dim + c * x);
  const unrubberband = (r, dim, c = 0.55) => (r * dim) / (c * (dim - r));

  function velocityTracker() {
    const pts = [];
    return {
      add(v) {
        const t = performance.now();
        pts.push([v, t]);
        while (pts.length > 2 && t - pts[0][1] > 100) pts.shift();
      },
      velocity() {
        if (pts.length < 2) return 0;
        const [v0, t0] = pts[0];
        const [v1, t1] = pts[pts.length - 1];
        if (performance.now() - t1 > 80 || t1 === t0) return 0;
        return ((v1 - v0) / (t1 - t0)) * 1000;
      },
    };
  }

  // ---------- Gesture router ----------
  // A gesture only claims the pointer after 6px of travel along its axis, so taps still click.
  let gesture = null;

  function beginGesture(e, axis, handlers) {
    gesture = { id: e.pointerId, x0: e.clientX, y0: e.clientY, axis, active: false, track: velocityTracker(), ...handlers };
  }

  function suppressNextClick() {
    const remove = () => removeEventListener('click', block, { capture: true });
    const block = (e) => {
      if (e.target === hapticLabel || e.target.parentNode === hapticLabel) return;
      e.stopPropagation();
      e.preventDefault();
      remove();
    };
    addEventListener('click', block, { capture: true });
    setTimeout(remove, 60);
  }

  addEventListener('pointermove', (e) => {
    const g = gesture;
    if (!g || e.pointerId !== g.id) return;
    const dx = (e.clientX - g.x0);
    const dy = (e.clientY - g.y0);
    if (!g.active) {
      if (Math.hypot(dx, dy) < 6) return;
      const main = g.axis === 'x' ? dx : dy;
      const cross = g.axis === 'x' ? dy : dx;
      if (Math.abs(main) < Math.abs(cross)) {
        gesture = null;
        g.cancel?.();
        return;
      }
      g.active = true;
      try { screenEl.setPointerCapture(e.pointerId); } catch {}
      g.start?.();
    }
    const d = g.axis === 'x' ? dx : dy;
    g.track.add(d);
    g.move(d);
  });

  const endGesture = (e) => {
    const g = gesture;
    if (!g || e.pointerId !== g.id) return;
    gesture = null;
    if (!g.active) return g.cancel?.();
    suppressNextClick();
    g.end(e.type === 'pointercancel' ? 0 : g.track.velocity());
  };
  addEventListener('pointerup', endGesture);
  addEventListener('pointercancel', endGesture);

  screenEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const sheetPg = e.target.closest('.sheet-page');
    if (sheetPg && (e.clientX - sheet.getBoundingClientRect().left) < 28) return startSheetPageSwipe(e);
    if (e.target.closest('.sheet-header') && !e.target.closest('.sheet-back')) return startSheetDrag(e);
    if (e.target.closest('.wo-header')) return startCoverDrag(e);
    const scrub = e.target.closest('[data-scrub]');
    if (scrub) return startScrub(e, scrub.dataset.scrub);
    const hist = e.target.closest('[data-history]');
    if (hist) return startHistoryScrub(e, hist);
    const range = e.target.closest('[data-range]');
    if (range) return startRepDrag(e, range);
    const localX = (e.clientX - screenEl.getBoundingClientRect().left);
    const st = currentStack();
    if (st.length > 1 && localX < 28 && e.target.closest('.view') === st[st.length - 1]
      && !e.target.closest('.nav-bar, .back-btn')) return startEdgeSwipe(e);
  });

  function scrollToTop(sc) {
    if (!sc) return;
    sc.scrollTo({ top: 0, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  }

  // ---------- Large title → compact header ----------
  $$('.scroller').forEach((sc) => {
    const view = sc.closest('.view');
    if (!view) return;
    const targets = $$('[data-collapse]', view);
    const from = Number(sc.dataset.collapseFrom ?? 40);
    const update = () => {
      const t = clamp((sc.scrollTop - from) / 50, 0, 1);
      targets.forEach((el) => {
        el.style.opacity = t;
        el.style.pointerEvents = t > 0.5 ? 'auto' : 'none';
      });
    };
    sc.addEventListener('scroll', update, { passive: true });
    update();
  });

  // ---------- Navigation stack (push / pop / edge swipe) ----------
  // Each tab keeps its own stack; transitions animate the top two views as a pair.
  let activeTab = 'home';
  const stacks = Object.fromEntries(
    $$('.tab-panel').map((panel) => [panel.dataset.panel, [$('.view', panel)]])
  );
  const currentStack = () => stacks[activeTab];
  let navAnim = null;

  function setPair(a, p) {
    a.p = p;
    const W = screenEl.clientWidth;
    a.over.style.transform = `translate3d(${(1 - p) * W}px, 0, 0)`;
    a.under.style.transform = p ? `translate3d(${-0.3 * W * p}px, 0, 0)` : '';
    a.under.style.setProperty('--dim', 0.35 * p);
    a.under.style.visibility = p === 1 ? 'hidden' : '';
  }

  function runNav(under, over, from, to, velocity = 0, done) {
    navAnim?.spring.stop();
    const a = navAnim = { under, over, p: from, to, done };
    a.spring = spring({
      from,
      to,
      velocity,
      response: 0.38,
      precision: 0.001,
      onUpdate: (p) => setPair(a, p),
      onDone: () => {
        if (navAnim === a) navAnim = null;
        done?.();
      },
    });
  }

  function finishNav() {
    if (!navAnim) return;
    const a = navAnim;
    a.spring.stop();
    navAnim = null;
    setPair(a, a.to);
    a.done?.();
  }

  function push(view) {
    const st = currentStack();
    if (!view || st.includes(view)) return;
    finishNav();
    const under = st[st.length - 1];
    st.push(view);
    const backLabel = $('.back-label', view);
    if (backLabel) backLabel.textContent = under.dataset.title || 'Back';
    const sc = $('.scroller', view);
    sc.scrollTop = 0;
    sc.dispatchEvent(new Event('scroll'));
    view.style.zIndex = st.length;
    view.hidden = false;
    view.inert = false;
    under.inert = true;
    const a = { under, over: view };
    setPair(a, 0);
    runNav(under, view, 0, 1);
  }

  function pop(velocity = 0, from) {
    const st = currentStack();
    if (st.length < 2) return;
    const over = st.pop();
    const under = st[st.length - 1];
    if (from === undefined) from = navAnim?.over === over ? navAnim.p : 1;
    if (navAnim?.over !== over) finishNav();
    over.inert = true;
    under.inert = false;
    runNav(under, over, from, 0, velocity, () => {
      over.hidden = true;
      over.style.transform = '';
    });
  }

  function popToRoot() {
    const st = currentStack();
    finishNav();
    while (st.length > 2) {
      const [v] = st.splice(1, 1);
      v.hidden = true;
      v.inert = true;
      v.style.transform = '';
      v.style.visibility = '';
      v.style.removeProperty('--dim');
    }
    pop();
  }

  // Pops back to `view` if it's in the stack (dropping everything between), otherwise pushes it.
  function popTo(view) {
    const st = currentStack();
    const i = st.indexOf(view);
    if (i < 0) return push(view);
    finishNav();
    while (st.length > i + 2) {
      const [v] = st.splice(i + 1, 1);
      v.hidden = true;
      v.inert = true;
      v.style.transform = '';
      v.style.visibility = '';
      v.style.removeProperty('--dim');
    }
    pop();
  }

  function startEdgeSwipe(e) {
    const st = currentStack();
    const over = st[st.length - 1];
    const under = st[st.length - 2];
    let p0 = 1;
    if (navAnim?.over === over) {
      navAnim.spring.stop();
      p0 = navAnim.p;
      navAnim = null;
    } else {
      finishNav();
    }
    const a = { under, over, p: p0 };
    const W = screenEl.clientWidth;
    beginGesture(e, 'x', {
      move(dx) { setPair(a, clamp(p0 - dx / W, 0, 1)); },
      end(v) {
        const restingX = (1 - a.p) * W + project(v);
        if (restingX > W / 2) pop(-v / W, a.p);
        else runNav(under, over, a.p, 1, -v / W);
      },
      cancel() { runNav(under, over, a.p, 1); },
    });
  }

  // ---------- Sheet (detents, drag to dismiss, background push-back) ----------
  const sheet = $('.sheet');
  const scrim = $('.scrim');
  const sheetBody = $('.sheet-body');
  let sheetY = 0, sheetSpring, sheetDetent = null;
  // The layer a sheet presents over (the app, or the live workout when it's up).
  let sheetBackdrop = appContent;
  let sheetBackdropFor = () => appContent;

  function sheetMetrics() {
    const closed = sheet.offsetHeight;
    const last = sheetBody.lastElementChild;
    const content = last
      ? last.offsetTop + last.offsetHeight + parseFloat(getComputedStyle(sheetBody).paddingBottom)
      : closed;
    return {
      closed,
      medium: Math.max(0, closed - screenEl.clientHeight * 0.55),
      large: 0,
      fit: Math.max(0, closed - content),
    };
  }

  function setSheet(y) {
    sheetY = y;
    const { closed, medium } = sheetMetrics();
    sheet.style.transform = `translate3d(0, ${y}px, 0)`;
    scrim.style.opacity = 0.5 * clamp((closed - y) / (closed - medium), 0, 1);
    // Only the large detent pushes the app back, like a UIKit page sheet.
    const q = medium ? clamp(1 - y / medium, 0, 1) : 0;
    const safeTop = parseFloat(getComputedStyle(sheet).top) - 10;
    sheetBackdrop.style.transform = q ? `translate3d(0, ${q * (safeTop - 6)}px, 0) scale(${1 - 0.07 * q})` : '';
    sheetBackdrop.style.borderRadius = q ? `${q * 38}px` : '';
  }

  function animateSheet(to, velocity = 0, bouncy = false, onDone) {
    sheetSpring?.stop();
    sheetSpring = spring({
      from: sheetY,
      to,
      velocity,
      damping: bouncy ? 0.85 : 1,
      response: bouncy ? 0.32 : 0.38,
      onUpdate: setSheet,
      onDone,
    });
  }

  function syncSwitches() {
    $$('[data-setting]').forEach((sw) => sw.setAttribute('aria-checked', String(!!settings[sw.dataset.setting])));
    $$('[data-pref-value]', sheetBody).forEach((el) => { el.textContent = prefValue[el.dataset.prefValue]?.() ?? ''; });
    syncConnections();
  }

  function openSheet(id, detent = 'medium') {
    const tpl = document.getElementById(id);
    if (!tpl) return;
    $('.sheet-title').textContent = tpl.dataset.title || '';
    resetSheetPage();
    sheetBody.replaceChildren(tpl.content.cloneNode(true));
    sheetBody.scrollTop = 0;
    syncSwitches();
    sheet.hidden = false;
    scrim.hidden = false;
    if (sheetDetent === null) {
      sheetBackdrop = sheetBackdropFor();
      setSheet(sheetMetrics().closed);
    }
    sheetBackdrop.inert = true;
    sheetDetent = detent;
    animateSheet(sheetMetrics()[detent]);
  }

  // The first onboarding step (name and birthday) is required, so its sheet can't be dismissed.
  function closeSheet(velocity = 0) {
    if (sheetDetent === null) return;
    if (!aboutDone) { sheetDetent = 'large'; animateSheet(sheetMetrics().large, velocity); return; }
    sheetDetent = null;
    const backdrop = sheetBackdrop;
    backdrop.inert = false;
    animateSheet(sheetMetrics().closed, velocity, false, () => {
      resetSheetPage();
      sheet.hidden = true;
      scrim.hidden = true;
      backdrop.style.transform = '';
      backdrop.style.borderRadius = '';
    });
  }

  function startSheetDrag(e) {
    if (sheetDetent === null) return;
    const y0 = sheetY;
    beginGesture(e, 'y', {
      start() { sheetSpring?.stop(); },
      move(dy) {
        const y = y0 + dy;
        setSheet(y < 0 ? -rubberband(-y, sheet.offsetHeight) : y);
      },
      end(v) {
        const m = sheetMetrics();
        const resting = sheetY + project(v);
        const stops = sheetDetent === 'fit'
          ? [['fit', m.fit], ['closed', m.closed]]
          : [['large', m.large], ['medium', m.medium], ['closed', m.closed]];
        const [name, target] = stops
          .reduce((a, b) => (Math.abs(b[1] - resting) < Math.abs(a[1] - resting) ? b : a));
        if (name === 'closed') return closeSheet(v);
        if (name !== sheetDetent) haptic();
        sheetDetent = name;
        animateSheet(target, v, Math.abs(v) > 300);
      },
    });
  }

  scrim.addEventListener('click', () => closeSheet());
  addEventListener('keydown', (e) => {
    const card = e.target.closest?.('[data-stat]');
    if (card && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      return openStat(card.dataset.stat);
    }
    if (e.target.closest?.('[data-history]') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      return selectHistory(statSel + (e.key === 'ArrowRight' ? 1 : -1));
    }
    if (e.key !== 'Escape') return;
    if (sheetDetent !== null) closeSheet();
    else if (workoutOpen()) minimizeWorkout();
    else pop();
  });

  // ---------- Tabs ----------
  function activeScroller() {
    const st = currentStack();
    return $('.scroller', st[st.length - 1]);
  }

  const tabBar = $('.tab-bar');
  const tabs = $$('.tab', tabBar);
  const dockMini = $('.dock-mini', tabBar);

  function showActiveTab(tab) {
    tabs.forEach((t) => t.classList.toggle('is-active', t.dataset.tab === tab));
  }

  function selectTab(tab) {
    if (tab === 'start') return openWorkout();
    if (tab === activeTab) {
      // Re-tapping the current tab pops to root, then scrolls to top.
      if (currentStack().length > 1) popToRoot();
      else scrollToTop(activeScroller());
      return;
    }
    haptic();
    finishNav();
    activeTab = tab;
    tabs.forEach((t) => {
      const on = t.dataset.tab === tab;
      t.classList.toggle('is-active', on);
      if (on) t.setAttribute('aria-current', 'page');
      else t.removeAttribute('aria-current');
    });
    $$('.tab-panel').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
    setDock(false);
  }

  // Pointer presses select on release (see below); this only handles keyboard activation.
  tabs.forEach((btn) => btn.addEventListener('click', (e) => {
    if (e.detail === 0) selectTab(btn.dataset.tab);
  }));

  // ---------- Tab bar press: the whole bar responds, and the selection follows the finger ----------
  let barPress = null;
  // Even slots, not live tab rects: the previewed tab widens, which would shift its neighbours under the finger.
  const tabAtX = (x) => {
    const r = tabBar.getBoundingClientRect();
    return tabs[clamp(Math.floor(((x - r.left) / r.width) * tabs.length), 0, tabs.length - 1)];
  };

  tabBar.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const from = dockIsMin ? null : e.target.closest('.tab');
    barPress = { id: e.pointerId, from, over: from };
    tabBar.classList.add('is-pressed');
    if (from) showActiveTab(from.dataset.tab);
  });

  addEventListener('pointermove', (e) => {
    if (!barPress || e.pointerId !== barPress.id || dockIsMin) return;
    const over = tabAtX(e.clientX);
    if (over === barPress.over) return;
    barPress.over = over;
    showActiveTab(over.dataset.tab);
    haptic();
  });

  const endBarPress = (e) => {
    const p = barPress;
    if (!p || e.pointerId !== p.id) return;
    barPress = null;
    tabBar.classList.remove('is-pressed');
    showActiveTab(activeTab);
    if (e.type === 'pointercancel') return;
    suppressNextClick();
    if (dockIsMin) {
      haptic();
      setDock(false);
    } else if (p.over) {
      selectTab(p.over.dataset.tab);
    }
  };
  addEventListener('pointerup', endBarPress);
  addEventListener('pointercancel', endBarPress);

  // ---------- Dock minimize: scrolling down during a workout folds the live bar into the tab bar row ----------
  let dockIsMin = false, dockP = 0, dockSpring;
  const scrollMemo = new WeakMap();

  function setDockP(p) {
    dockP = p;
    appContent.style.setProperty('--dock', p);
  }

  function setDock(min) {
    if (min === dockIsMin) return;
    dockIsMin = min;
    tabBar.classList.toggle('is-min', min);
    tabBar.setAttribute('aria-label', min ? 'Show tabs' : 'Primary');
    if (min) dockMini.innerHTML = $('svg', tabs.find((t) => t.dataset.tab === activeTab)).outerHTML;
    dockSpring?.stop();
    dockSpring = spring({ from: dockP, to: min ? 1 : 0, response: 0.42, precision: 0.002, onUpdate: setDockP });
  }

  appContent.addEventListener('scroll', (e) => {
    const sc = e.target;
    if (!sc.classList?.contains('scroller')) return;
    const y = sc.scrollTop;
    const memo = scrollMemo.get(sc) ?? { y, up: 0 };
    const dy = y - memo.y;
    memo.y = y;
    memo.up = dy < 0 ? memo.up - dy : 0;
    scrollMemo.set(sc, memo);
    if (!wo || wo.open || liveBar.hidden) return;
    if (y <= 8 || memo.up > 28) setDock(false);
    else if (dy > 2 && y > 48) setDock(true);
  }, { capture: true, passive: true });

  // ---------- Workout settings (Training tab) ----------
  const PREFS = {
    split: 'ppl', days: [0, 1, 3, 4], length: '45', style: 'balanced', repLo: 6, repHi: 12, sets: '3',
    intensity: 'moderate', lastSet: 'reserve', pace: 'standard', goal: 'strength', experience: 'intermediate', phase: 'build',
    location: 'gym', dbMax: 100, jump: '1', units: 'lb', program: 'ai',
    periodization: 'auto', basis: 'recent', squat: 0, bench: 0, deadlift: 0, ohp: 0, snatch: 0, cj: 0, meetDate: '',
    rest: 'auto', tempo: 'normal', techniques: [], variety: 'some', priority: [], limits: [], cardio: '0', extraDay: null,
  };
  PREFS.units = APP_DATA.accountUnit();
  Object.assign(settings, { warmups: true, flexible: false, twoADay: false });

  // Picking a style fills in these defaults; each can still be changed.
  const STYLE_PRESETS = {
    balanced: { repLo: 6, repHi: 12, sets: '3', intensity: 'moderate', lastSet: 'reserve', rest: 'auto', techniques: [] },
    bodybuilding: { repLo: 8, repHi: 15, sets: '4', intensity: 'moderate', lastSet: 'failure', rest: '60', techniques: ['drop', 'superset'] },
    hit: { repLo: 6, repHi: 10, sets: '1', intensity: 'hard', lastSet: 'failure', rest: '180', techniques: ['forced', 'negatives', 'restpause'] },
    powerlifting: { repLo: 1, repHi: 5, sets: '4', intensity: 'hard', lastSet: 'reserve', rest: '300', techniques: [], basis: 'percent' },
    powerbuilding: { repLo: 3, repHi: 10, sets: '4', intensity: 'hard', lastSet: 'reserve', rest: '180', techniques: ['drop'] },
    strongman: { repLo: 1, repHi: 8, sets: '4', intensity: 'hard', lastSet: 'reserve', rest: '300', techniques: [] },
    weightlifting: { repLo: 1, repHi: 3, sets: '5', intensity: 'moderate', lastSet: 'reserve', rest: '120', techniques: ['cluster'], tempo: 'explosive' },
    calisthenics: { repLo: 5, repHi: 15, sets: '3', intensity: 'moderate', lastSet: 'reserve', rest: '120', techniques: ['negatives'] },
    hybrid: { repLo: 5, repHi: 20, sets: '3', intensity: 'hard', lastSet: 'reserve', rest: '60', techniques: ['superset'], cardio: '3' },
    endurance: { repLo: 15, repHi: 25, sets: '3', intensity: 'moderate', lastSet: 'reserve', rest: '60', techniques: ['superset', 'myo'] },
  };
  const PREF_CHOICES = {
    split: { title: 'Split', foot: 'Your split decides which muscles each workout trains.', options: [
      ['ppl', 'Push / Pull / Legs', 'Each muscle twice a week on 6 days, once on 3'],
      ['ul', 'Upper / Lower', 'Simple and balanced, great for 4 days'],
      ['full', 'Full body', 'Every muscle each session, best for 2–3 days'],
      ['bro', 'Body-part split', 'One muscle group per day'],
      ['sbd', 'Squat / Bench / Deadlift', 'One main lift per day, for powerlifting'],
      ['events', 'Strongman events', 'Event day, heavy lower, heavy upper, conditioning']] },
    style: { title: 'Training style', foot: 'Sets your rep range, sets, effort and rest. Fine-tune any of them after.', options: [
      ['balanced', 'Balanced', 'Strength and size together, 6–12 reps'],
      ['bodybuilding', 'Bodybuilding', 'More volume for size, 8–15 reps, drop sets'],
      ['hit', 'HIT (High Intensity)', 'One all-out set per exercise, Mentzer and Yates style'],
      ['powerlifting', 'Powerlifting', 'Heavy squat, bench, deadlift, 1–5 reps on % of 1RM'],
      ['powerbuilding', 'Powerbuilding', 'Heavy main lift, then size work'],
      ['strongman', 'Strongman', 'Events, carries and heavy pressing'],
      ['weightlifting', 'Olympic weightlifting', 'Snatch, clean and jerk, fast low-rep sets'],
      ['calisthenics', 'Calisthenics', 'Bodyweight strength and skills'],
      ['hybrid', 'Hybrid / CrossFit', 'Lifting plus conditioning'],
      ['endurance', 'Muscular endurance', 'Lighter weights, 15–25 reps']] },
    goal: { title: 'Primary goal', foot: 'Shapes rep ranges and how fast load goes up.', options: [
      ['strength', 'Strength', 'Lift heavier'],
      ['muscle', 'Build muscle', 'Grow size'],
      ['fatloss', 'Lose fat', 'Keep muscle while dieting'],
      ['sport', 'Sport performance', 'Power and speed for your sport'],
      ['endurance', 'Endurance', 'Go longer'],
      ['general', 'General fitness', 'Feel good, stay healthy']] },
    experience: { title: 'Experience', foot: 'Used to set your starting weights and how much volume you can recover from.', options: [
      ['new', 'Brand new', 'Never lifted before'],
      ['beginner', 'Beginner', 'Less than 1 year'],
      ['intermediate', 'Intermediate', '1–3 years'],
      ['advanced', 'Advanced', '3+ years'],
      ['elite', 'Competitive', 'You compete or coach']] },
    units: { title: 'Units', foot: 'Changes every weight in the app, including your saved maxes.', options: [
      ['lb', 'Pounds (lb)', ''],
      ['kg', 'Kilograms (kg)', '']] },
    program: { title: 'Program', foot: 'Follow a known program and we fill in its weights from your maxes, or log freely.', options: [
      ['ai', 'Built for you', 'Strongman AI plans every session'],
      ['531', '5/3/1', 'Wendler, 4-week waves on a training max'],
      ['ss', 'Starting Strength', 'Beginner linear progression, 3×5'],
      ['gzclp', 'GZCLP', 'Tiered beginner–intermediate progression'],
      ['nsuns', 'nSuns', 'High-volume 5/3/1 variant'],
      ['phul', 'PHUL', 'Power and hypertrophy, upper and lower'],
      ['own', 'My own plan', 'Log what you want, we only suggest weights']] },
    periodization: { title: 'Periodization', foot: 'How weights and reps change from week to week.', options: [
      ['auto', 'By feel', 'Adjusts every session from how your sets went'],
      ['linear', 'Linear', 'Add a little weight every week'],
      ['undulating', 'Undulating', 'Heavy, medium and light days each week'],
      ['block', 'Block', 'Weeks of volume, then strength, then peak']] },
  };
  const INTENSITY_RPE = { easy: 'RPE 6–7', moderate: 'RPE 7–8.5', hard: 'RPE 8.5–10' };
  const PACE_NOTE = { steady: 'Every 3 weeks', standard: 'Every 2 weeks', fast: 'Weekly' };
  const REST_NOTE = { auto: 'Based on the lift', 60: '1 min', 120: '2 min', 180: '3 min', 300: '5 min' };
  const PHASE_NOTE = { build: 'Adding muscle', maintain: 'Holding steady', cut: 'Dieting', peak: 'Peaking for a meet' };

  const EQUIP_CATALOG = [
    ['Free weights', [['barbell', 'Barbell'], ['plates', 'Plates'], ['dumbbells', 'Dumbbells'], ['kettlebells', 'Kettlebells'], ['ezbar', 'EZ bar'], ['trapbar', 'Trap bar'], ['bumpers', 'Bumper plates'], ['platform', 'Lifting platform']]],
    ['Racks & benches', [['rack', 'Power rack'], ['smith', 'Smith machine'], ['flatbench', 'Flat bench'], ['adjbench', 'Adjustable bench'], ['preacher', 'Preacher bench'], ['ghd', 'GHD']]],
    ['Machines', [['cable', 'Cable stack'], ['pulldown', 'Lat pulldown'], ['row', 'Seated row'], ['legpress', 'Leg press'], ['hack', 'Hack squat'], ['legext', 'Leg extension'], ['legcurl', 'Leg curl'], ['chestpress', 'Chest press'], ['pecdeck', 'Pec deck'], ['hipthrust', 'Hip thrust']]],
    ['Bodyweight', [['pullup', 'Pull-up bar'], ['dip', 'Dip station'], ['rings', 'Rings'], ['bands', 'Bands'], ['parallettes', 'Parallettes']]],
    ['Strongman', [['log', 'Log'], ['axle', 'Axle'], ['yoke', 'Yoke'], ['stones', 'Atlas stones'], ['farmers', 'Farmer’s handles'], ['sled', 'Sled'], ['sandbag', 'Sandbag']]],
    ['Cardio', [['rower', 'Rower'], ['bike', 'Air bike'], ['treadmill', 'Treadmill'], ['ski', 'SkiErg']]],
  ];
  const EQUIP_NAMES = Object.fromEntries(EQUIP_CATALOG.flatMap(([, items]) => items));
  const EQUIP = {
    gym: new Set(['barbell', 'plates', 'dumbbells', 'kettlebells', 'ezbar', 'trapbar', 'rack', 'smith', 'flatbench', 'adjbench', 'preacher', 'cable', 'pulldown', 'row', 'legpress', 'hack', 'legext', 'legcurl', 'chestpress', 'pecdeck', 'pullup', 'dip', 'bands', 'rower', 'bike', 'treadmill']),
    home: new Set(['barbell', 'plates', 'dumbbells', 'rack', 'adjbench', 'pullup', 'bands']),
    travel: new Set(['dumbbells', 'flatbench', 'treadmill', 'bands']),
    park: new Set(['pullup', 'dip', 'parallettes', 'bands']),
  };
  const LOCATION_NAMES = { gym: 'Commercial gym', home: 'Home gym', travel: 'Hotel or travel', park: 'Park or outdoors' };
  const JUMPS = { lb: [1.25, 2.5, 5], kg: [0.5, 1.25, 2.5] };
  const LB_PER_KG = 2.20462;

  // Chosen days plus the coach's extra leg day, if it was added.
  const trainDays = () => (PREFS.extraDay === null || PREFS.days.includes(PREFS.extraDay) ? PREFS.days : [...PREFS.days, PREFS.extraDay]);
  const repZone = (lo, hi) => hi <= 5 ? 'strength' : lo >= 15 ? 'endurance' : lo >= 6 && hi <= 12 ? 'size' : 'mixed';
  const choiceLabel = (key) => PREF_CHOICES[key].options.find(([v]) => v === PREFS[key])[1];
  const prefValue = {
    split: () => choiceLabel('split'),
    style: () => choiceLabel('style').replace(' (High Intensity)', ''),
    goal: () => choiceLabel('goal'),
    experience: () => choiceLabel('experience'),
    periodization: () => choiceLabel('periodization'),
    days: () => `${trainDays().length} a week`,
    length: () => `${PREFS.length} min`,
    reps: () => `${PREFS.repLo}–${PREFS.repHi} reps`,
    sets: () => PREFS.sets === '1' ? '1 all-out set' : `${PREFS.sets}${PREFS.sets === '5' ? '+' : ''} sets`,
    intensity: () => INTENSITY_RPE[PREFS.intensity],
    lastSet: () => PREFS.lastSet === 'failure' ? 'RPE 10' : 'RPE 8–9',
    pace: () => PACE_NOTE[PREFS.pace],
    phase: () => PHASE_NOTE[PREFS.phase],
    equipCount: () => `${EQUIP[PREFS.location].size} items`,
    locationName: () => LOCATION_NAMES[PREFS.location],
    dbMax: () => `${PREFS.dbMax} ${PREFS.units}`,
    jump: () => `${JUMPS[PREFS.units][PREFS.jump]} ${PREFS.units}`,
    units: () => PREFS.units,
    unit: () => PREFS.units,
    program: () => choiceLabel('program'),
    basis: () => PREFS.basis === 'percent' ? 'Percent-based' : 'Auto from history',
    rest: () => REST_NOTE[PREFS.rest],
    tempo: () => ({ normal: '1-0-1', slow: '3-1-1', explosive: 'Fast up' })[PREFS.tempo],
    variety: () => ({ staples: 'Same each week', some: 'Swap a few', rotate: 'New each block' })[PREFS.variety],
    cardio: () => ({ 0: 'Lifting only', 1: 'Short finishers', 3: 'Full sessions' })[PREFS.cardio],
  };
  const flag = (key) => key in settings ? !!settings[key] : null;
  function showIf(cond) {
    if (cond.startsWith('!')) return !flag(cond.slice(1));
    const [k, v] = cond.split('=');
    return String(PREFS[k]) === v;
  }

  function renderEquipGroups() {
    $('#equip-groups').innerHTML = EQUIP_CATALOG.map(([name, items]) => `
      <div class="train-section equip-group">
        <p class="group-label">${name}<button class="equip-all" type="button" data-equip-all="${name}"></button></p>
        <div class="group"><div class="row row--stack"><div class="chips">${items.map(([id, label]) =>
          `<button type="button" class="chip" data-equip="${id}">${label}</button>`).join('')}</div></div></div>
      </div>`).join('');
  }

  function renderReps() {
    const track = $('.reps-track');
    $$('i', track).forEach((d, i) => d.classList.toggle('on', i + 1 >= PREFS.repLo && i + 1 <= PREFS.repHi));
    ['lo', 'hi'].forEach((k) => {
      const v = k === 'lo' ? PREFS.repLo : PREFS.repHi;
      const thumb = $(`[data-thumb="${k}"]`, track);
      thumb.style.left = `calc(10.5px + (100% - 21px) * ${(v - 1) / 29})`;
      thumb.setAttribute('aria-valuenow', v);
    });
  }

  function renderPrefs() {
    $$('[data-pref-value]').forEach((el) => { el.textContent = prefValue[el.dataset.prefValue]?.() ?? ''; });
    $$('[data-day]').forEach((b) => b.setAttribute('aria-pressed', String(trainDays().includes(Number(b.dataset.day)))));
    $$('[data-seg]').forEach((b) => b.setAttribute('aria-checked', String(String(PREFS[b.dataset.seg]) === b.dataset.val)));
    $$('[data-seg="jump"]').forEach((b) => { b.textContent = `${JUMPS[PREFS.units][b.dataset.val]} ${PREFS.units}`; });
    $$('[data-chip]').forEach((b) => b.setAttribute('aria-pressed', String(PREFS[b.dataset.chip].includes(b.dataset.val))));
    const have = EQUIP[PREFS.location];
    $$('[data-equip]').forEach((b) => b.setAttribute('aria-pressed', String(have.has(b.dataset.equip))));
    EQUIP_CATALOG.forEach(([name, items]) => {
      const btn = $(`[data-equip-all="${name}"]`);
      if (btn) btn.textContent = items.every(([id]) => have.has(id)) ? 'Clear' : 'Select all';
    });
    $('#equip-kicker').textContent = `${LOCATION_NAMES[PREFS.location]} · ${have.size} items`;
    $$('[data-num]').forEach((inp) => { if (document.activeElement !== inp) inp.value = PREFS[inp.dataset.num] || ''; });
    $$('[data-show-if]').forEach((el) => { el.hidden = !showIf(el.dataset.showIf); });
    renderReps();
    const n = trainDays().length;
    const target = $('#train-target');
    const drawn = $('svg', target);
    if ((drawn ? drawn.getAttribute('aria-label') : target.textContent) !== String(n)) {
      target.textContent = n;
      // Before start-up finishes, the global dot-num pass draws it.
      if (drawn) renderDotNum(target);
    }
    $('#train-caption').textContent = `${settings.flexible ? 'workouts a week, any days' : 'workouts a week'} · ${PREFS.length} min each`;
    renderArtWeek();
    prefsChanged?.();
    saveStore();
  }
  // Set by the workout engine further down so the plan rebuilds whenever a setting changes.
  let prefsChanged = null;

  function setPref(key, val) {
    if (key === 'location' && PREFS.location !== val) PREFS.location = val;
    else PREFS[key] = val;
    renderPrefs();
    haptic();
  }

  function applyStyle(style) {
    const preset = STYLE_PRESETS[style];
    Object.assign(PREFS, { style }, structuredClone(preset));
    const label = choiceLabel('style').replace(' (High Intensity)', '');
    $('#style-note').textContent = `${label} defaults applied: ${PREFS.repLo}–${PREFS.repHi} reps, ${prefValue.sets()}, ${PREFS.lastSet === 'failure' ? 'last set to failure' : 'stop 1–2 reps short'}. You can still change each one.`;
  }

  function setUnits(u) {
    if (u === PREFS.units) return;
    const f = u === 'kg' ? 1 / LB_PER_KG : LB_PER_KG;
    const step = u === 'kg' ? 2.5 : 5;
    PREFS.dbMax = Math.max(step, Math.round((PREFS.dbMax * f) / step) * step);
    ['squat', 'bench', 'deadlift', 'ohp', 'snatch', 'cj'].forEach((k) => { PREFS[k] = Math.round((PREFS[k] * f) / step) * step; });
    PREFS.units = u;
  }

  function openChoice(key) {
    const c = PREF_CHOICES[key];
    const tpl = $('#sheet-choice');
    const check = '<svg class="row-check" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
    tpl.dataset.title = c.title;
    tpl.content.querySelector('#choice-list').innerHTML = c.options.map(([v, label, sub]) => `
      <button class="row choice-row ${PREFS[key] === v ? 'is-on' : ''}" type="button" data-choice="${key}" data-val="${v}">
        <span class="row-label">${label}${sub ? `<span class="row-sub">${sub}</span>` : ''}</span>${check}
      </button>`).join('');
    tpl.content.querySelector('#choice-foot').textContent = c.foot;
    openSheet('sheet-choice', c.options.length > 6 ? 'large' : 'fit');
  }

  // Rep range: drag either thumb (the nearest one to the finger) across the 30 dots.
  function repAt(range, clientX) {
    const dots = $$('.reps-track i', range);
    let best = 1, dist = Infinity;
    dots.forEach((d, i) => {
      const r = d.getBoundingClientRect();
      const dd = Math.abs(r.left + r.width / 2 - clientX);
      if (dd < dist) { dist = dd; best = i + 1; }
    });
    return best;
  }
  function setRep(which, v) {
    const prev = [PREFS.repLo, PREFS.repHi];
    if (which === 'lo') PREFS.repLo = clamp(v, 1, PREFS.repHi);
    else PREFS.repHi = clamp(v, PREFS.repLo, 30);
    if (prev[0] !== PREFS.repLo || prev[1] !== PREFS.repHi) { renderPrefs(); haptic(); }
  }
  function startRepDrag(e, range) {
    const v0 = repAt(range, e.clientX);
    const which = e.target.closest('[data-thumb]')?.dataset.thumb
      ?? (Math.abs(v0 - PREFS.repLo) <= Math.abs(v0 - PREFS.repHi) && !(v0 > PREFS.repHi) ? 'lo' : 'hi');
    $$('.reps-thumb', range).forEach((t) => t.classList.toggle('is-active', t.dataset.thumb === which));
    range.classList.add('is-dragging');
    setRep(which, v0);
    const x0 = e.clientX;
    const done = () => range.classList.remove('is-dragging');
    beginGesture(e, 'x', {
      move: (dx) => setRep(which, repAt(range, x0 + dx)),
      end: done,
      cancel: done,
    });
  }
  screenEl.addEventListener('keydown', (e) => {
    const thumb = e.target.closest?.('[data-thumb]');
    if (!thumb) return;
    const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    if (!d) return;
    e.preventDefault();
    setRep(thumb.dataset.thumb, (thumb.dataset.thumb === 'lo' ? PREFS.repLo : PREFS.repHi) + d);
  });

  // Hook for the camera detector (experiments/camera-equipment-detect): pass it the
  // ids it recognised and they get checked off for the current location.
  function applyDetectedEquipment(ids) {
    ids.filter((id) => id in EQUIP_NAMES).forEach((id) => EQUIP[PREFS.location].add(id));
    renderPrefs();
  }
  function startEquipmentScan() {
    openSheet('sheet-scan', 'fit');
  }

  // ---------- Connected apps ----------
  const APP_ICONS = {
    health: `<svg viewBox="0 0 60 60"><defs><linearGradient id="hg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff6b8b"/><stop offset="1" stop-color="#ff2d55"/></linearGradient></defs><rect width="60" height="60" fill="#fff"/><path fill="url(#hg)" d="M41 10.5c-3.3 0-5.6 1.9-7 4.2-1.4-2.3-3.7-4.2-7-4.2-4.4 0-7.5 3.5-7.5 7.9 0 7.4 10.4 13.6 14.5 16.1 4.1-2.5 14.5-8.7 14.5-16.1 0-4.4-3.1-7.9-7.5-7.9Z"/></svg>`,
    strava: `<svg viewBox="-4.5 -4 33 32"><rect x="-4.5" y="-4" width="33" height="32" fill="#fc4c02"/><path fill="#fff" d="M10.463 8.229l2.836 5.598h4.172L10.463 0l-7 13.828h4.169z"/><path fill="#fff" opacity=".6" d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066z"/></svg>`,
    garmin: `<svg viewBox="0 0 60 60"><rect width="60" height="60" fill="#0d0d0f"/><path fill="#11a9ed" stroke="#11a9ed" stroke-width="3" stroke-linejoin="round" d="M30 15 45 42H15z"/></svg>`,
    whoop: `<svg viewBox="0 0 60 60"><rect width="60" height="60" fill="#000"/><text x="30" y="34.5" text-anchor="middle" fill="#fff" font-family="Inter, sans-serif" font-size="12.5" font-weight="800" letter-spacing=".4">WHOOP</text></svg>`,
    oura: `<svg viewBox="0 0 60 60"><rect width="60" height="60" fill="#000"/><circle cx="30" cy="33" r="12" fill="none" stroke="#fff" stroke-width="3"/><path d="M23 14.5h14" stroke="#fff" stroke-width="3" stroke-linecap="round"/></svg>`,
  };
  const APPS = {
    health: { name: 'Apple Health', pitch: 'Sleep, heart rate and weight' },
    strava: { name: 'Strava', pitch: 'Post finished workouts' },
    garmin: { name: 'Garmin Connect', pitch: 'Heart rate during sets' },
    whoop: { name: 'WHOOP', pitch: 'Recovery and strain' },
    oura: { name: 'Oura', pitch: 'Readiness and sleep' },
  };
  
  const appIcon = (key, size = 32) => `<span class="app-icon" style="--s: ${size}px" aria-hidden="true">${APP_ICONS[key]}</span>`;

  function syncConnections() {
    const box = $('#conn-lists', sheetBody);
    if (!box) return;
    box.innerHTML = `<p class="group-label">Connected apps</p><div class="group">${Object.keys(APPS).map((k) => `
      <div class="row conn-row">
        ${appIcon(k)}
        <span class="row-label">${APPS[k].name}<span class="row-sub">${APPS[k].pitch}</span></span>
        <span class="row-value row-soon">Coming soon</span>
      </div>`).join('')}</div>`;
  }

  // Settings-style push inside the sheet: the page slides in from the right,
  // the list underneath shifts 30% left and dims. Edge-swipe or ‹ goes back.
  let sheetPage = null, sheetPageSpring = null, sheetPageX = 0;
  const sheetBack = $('.sheet-back');
  function setSheetPage(x) {
    sheetPageX = x;
    const w = sheet.offsetWidth, p = 1 - x / w;
    sheetPage.style.transform = `translate3d(${x}px, 0, 0)`;
    sheetBody.style.transform = `translate3d(${-0.3 * w * p}px, 0, 0)`;
    sheetBody.style.opacity = String(1 - 0.5 * p);
    sheetBack.style.opacity = String(p);
    $('.sheet-title').style.opacity = String(Math.abs(p - 0.5) * 2);
  }
  function animateSheetPage(to, velocity = 0, onDone) {
    sheetPageSpring?.stop();
    sheetPageSpring = spring({ from: sheetPageX, to, velocity, response: 0.36, onUpdate: setSheetPage, onDone });
  }
  function pushSheetPage(html, title, backLabel) {
    resetSheetPage();
    sheetPage = document.createElement('div');
    sheetPage.className = 'sheet-body sheet-page';
    sheetPage.innerHTML = html;
    sheet.appendChild(sheetPage);
    sheetPage._title = title;
    sheetPage._under = $('.sheet-title').textContent;
    $('.sheet-back-label').textContent = backLabel;
    sheetBack.hidden = false;
    syncSwitches();
    setSheetPage(sheet.offsetWidth);
    let swapped = false;
    animateSheetPage(0, 0);
    const swapTitle = () => {
      if (!swapped && sheetPageX < sheet.offsetWidth / 2) { swapped = true; $('.sheet-title').textContent = title; }
      if (!swapped) requestAnimationFrame(swapTitle);
    };
    requestAnimationFrame(swapTitle);
    sheetBody.inert = true;
  }
  function popSheetPage(velocity = 0) {
    if (!sheetPage) return;
    const page = sheetPage;
    $('.sheet-title').textContent = page._under;
    animateSheetPage(sheet.offsetWidth, velocity, () => { if (sheetPage === page) resetSheetPage(); });
  }
  function resetSheetPage() {
    sheetPageSpring?.stop();
    if (sheetPage) { $('.sheet-title').textContent = sheetPage._under; sheetPage.remove(); }
    sheetPage = null;
    sheetBack.hidden = true;
    sheetBody.inert = false;
    sheetBody.style.transform = sheetBody.style.opacity = '';
    $('.sheet-title').style.opacity = '';
  }
  function startSheetPageSwipe(e) {
    sheetPageSpring?.stop();
    const x0 = sheetPageX;
    beginGesture(e, 'x', {
      move: (dx) => setSheetPage(Math.max(0, x0 + dx)),
      end(v) {
        const back = sheetPageX + project(v) > sheet.offsetWidth / 2;
        back ? popSheetPage(v) : animateSheetPage(0, v);
      },
    });
  }

  function handleConnClick(e) {
    if (e.target.closest('[data-action="sheet-back"]')) { popSheetPage(); return true; }
    return false;
  }

  function handlePrefClick(e) {
    const seg = e.target.closest('[data-seg]');
    if (seg) {
      if (String(PREFS[seg.dataset.seg]) !== seg.dataset.val) setPref(seg.dataset.seg, seg.dataset.val);
      return true;
    }
    const day = e.target.closest('[data-day]');
    if (day) {
      const d = Number(day.dataset.day);
      // The coach's extra leg day shows as a chosen day; turning it off undoes that adjustment.
      if (d === PREFS.extraDay && !PREFS.days.includes(d)) {
        ADJUST.applied = false;
        setPref('extraDay', null);
        return true;
      }
      const on = PREFS.days.includes(d);
      if (on && PREFS.days.length === 1) return true;
      setPref('days', on ? PREFS.days.filter((x) => x !== d) : [...PREFS.days, d].sort());
      return true;
    }
    const chip = e.target.closest('[data-chip]');
    if (chip) {
      const list = PREFS[chip.dataset.chip], v = chip.dataset.val;
      setPref(chip.dataset.chip, list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
      return true;
    }
    const eq = e.target.closest('[data-equip]');
    if (eq) {
      const have = EQUIP[PREFS.location];
      have.has(eq.dataset.equip) ? have.delete(eq.dataset.equip) : have.add(eq.dataset.equip);
      renderPrefs();
      haptic();
      return true;
    }
    const all = e.target.closest('[data-equip-all]');
    if (all) {
      const items = EQUIP_CATALOG.find(([n]) => n === all.dataset.equipAll)[1].map(([id]) => id);
      const have = EQUIP[PREFS.location];
      const full = items.every((id) => have.has(id));
      items.forEach((id) => (full ? have.delete(id) : have.add(id)));
      renderPrefs();
      haptic();
      return true;
    }
    const bump = e.target.closest('[data-bump]');
    if (bump) {
      const kg = PREFS.units === 'kg';
      setPref('dbMax', clamp(PREFS.dbMax + Number(bump.dataset.dir) * (kg ? 2.5 : 5), kg ? 2.5 : 5, kg ? 90 : 200));
      return true;
    }
    if (e.target.closest('[data-action="scan-equipment"]')) { startEquipmentScan(); return true; }
    const choose = e.target.closest('[data-choose]');
    if (choose) { openChoice(choose.dataset.choose); return true; }
    const choice = e.target.closest('[data-choice]');
    if (choice) {
      const key = choice.dataset.choice, v = choice.dataset.val;
      if (key === 'style') applyStyle(v);
      else if (key === 'units') setUnits(v);
      else PREFS[key] = v;
      $$('[data-choice]', sheetBody).forEach((b) => b.classList.toggle('is-on', b === choice));
      renderPrefs();
      haptic();
      setTimeout(closeSheet, 220);
      return true;
    }
    const link = e.target.closest('[data-tab-link]');
    if (link) {
      if (sheetDetent !== null) closeSheet();
      selectTab(link.dataset.tabLink);
      return true;
    }
    return false;
  }

  screenEl.addEventListener('input', (e) => {
    const inp = e.target.closest('[data-num]');
    if (!inp) return;
    if (inp.type !== 'date') inp.value = inp.value.replace(/[^\d.]/g, '');
    PREFS[inp.dataset.num] = inp.type === 'date' ? inp.value : parseFloat(inp.value) || 0;
    saveStore();
  });

  savers.prefs = () => PREFS;
  savers.settings = () => settings;
  savers.equip = () => Object.fromEntries(Object.entries(EQUIP).map(([k, set]) => [k, [...set]]));
  Object.assign(PREFS, stored.prefs);
  Object.assign(settings, stored.settings, { reminders: APP_DATA.remindersOn() });
  Object.entries(stored.equip || {}).forEach(([k, ids]) => { EQUIP[k] = new Set(ids); });

  renderEquipGroups();
  renderPrefs();
  syncSwitches();

  // ---------- Actions ----------
  screenEl.addEventListener('click', (e) => {
    const sw = e.target.closest('[data-setting]');
    if (sw) {
      settings[sw.dataset.setting] = !settings[sw.dataset.setting];
      if (sw.dataset.setting === 'reminders') {
        APP_DATA.setReminders(settings.reminders, trainDays()).then((on) => { settings.reminders = on; syncSwitches(); });
      }
      syncSwitches();
      renderPrefs();
      haptic();
      return;
    }
    const step = e.target.closest('[data-step]');
    if (step) {
      // Pointer presses step on pointerdown; this only handles keyboard activation.
      if (e.detail === 0) stepField(step.dataset.step, Number(step.dataset.dir));
      return;
    }
    if (handleLibraryClick(e)) return;
    if (handleAdjustClick(e)) return;
    if (handleAccountClick(e)) return;
    if (handleConnClick(e)) return;
    if (handlePrefClick(e)) return;
    if (handleWorkoutClick(e)) return;
    const el = e.target.closest('[data-sheet], [data-push], [data-report], [data-jump], [data-action], [data-stat]');
    if (!el) return;
    if (el.dataset.sheet) {
      openSheet(el.dataset.sheet, el.dataset.detent);
      onSheetOpened(el.dataset.sheet);
      if (el.dataset.detent === 'fit') animateSheet(sheetMetrics().fit);
    }
    else if (el.dataset.push) push($(`[data-view="${el.dataset.push}"]`));
    else if (el.dataset.report) openReport(Number(el.dataset.report));
    else if (el.dataset.stat) openStat(el.dataset.stat);
    else if (el.dataset.jump) jumpToSection(el.dataset.jump);
    else if (el.dataset.action === 'back') pop();
    else if (el.dataset.action === 'close-sheet') closeSheet();
    else if (el.dataset.action === 'top') scrollToTop(activeScroller());
    else if (el.dataset.action === 'library') popTo($('[data-view="library"]'));
  });

  // ---------- Library & articles ----------
  // Round dot; fill 'acc' uses the accent via CSS so it picks up display-p3.
  const dot = (x, y, r, fill = '#fff', op = 1) =>
    `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}"${fill === 'acc' ? ' class="acc"' : ` fill="${fill}"`}${op < 1 ? ` fill-opacity="${op.toFixed(2)}"` : ''}/>`;
  const svgWrap = (vb, body) => `<svg viewBox="${vb}" aria-hidden="true">${body}</svg>`;

  // Cover / thumbnail art: white dot illustrations that sit on the hero-stat glow.
  const ART = {
    stairs() {
      let s = '';
      for (let i = 0; i < 8; i++) for (let j = 0; j < 2 + i; j++) s += dot(15 + i * 20, 100 - j * 10.5, 3.6, '#fff', i === 7 ? 1 : 0.22 + i * 0.07);
      return svgWrap('0 0 170 110', s);
    },
    fibers() {
      let s = '';
      for (let row = -4; row <= 4; row++) for (let col = -6; col <= 6; col++) {
        const x = 85 + col * 15 + (row & 1 ? 7.5 : 0), y = 55 + row * 13;
        const d = Math.hypot((x - 85) / 78, (y - 55) / 50);
        if (d <= 1) s += dot(x, y, (6.6 - d * 2.4).toFixed(1), '#fff', 1 - d * 0.6);
      }
      return svgWrap('0 0 170 110', s);
    },
    tissue() {
      return svgWrap('0 0 170 110', `
        <rect x="4" y="38" width="9" height="34" rx="4.5" fill="#fff" fill-opacity=".3"/>
        <rect x="157" y="38" width="9" height="34" rx="4.5" fill="#fff" fill-opacity=".3"/>
        <path d="M13 55 H40 M130 55 H157" stroke="#fff" stroke-opacity=".6" stroke-width="4" stroke-linecap="round"/>
        <path d="M38 55 C58 20 112 20 132 55 C112 90 58 90 38 55Z" fill="#fff"/>
        <path d="M54 45 C74 35 96 35 116 45 M48 55 H122 M54 65 C74 75 96 75 116 65" stroke="#000" stroke-opacity=".2" stroke-width="1.6" fill="none" stroke-linecap="round"/>`);
    },
    moon() {
      let s = '';
      for (let y = 13; y <= 97; y += 7) for (let x = 38; x <= 122; x += 7) {
        if ((x - 80) ** 2 + (y - 55) ** 2 <= 42 ** 2 && (x - 101) ** 2 + (y - 42) ** 2 > 34 ** 2) s += dot(x, y, 2.3);
      }
      [[128, 24, 1.8], [144, 46, 1.3], [122, 84, 1.5], [152, 74, 1.1]].forEach(([x, y, r]) => { s += dot(x, y, r, '#fff', 0.5); });
      return svgWrap('0 0 170 110', s);
    },
    effort() {
      let s = '';
      for (let i = 0; i < 10; i++) for (let j = 0; j <= i; j++) s += dot(11 + i * 16.4, 100 - j * 9.6, 3.2, '#fff', i >= 6 && i <= 8 ? 1 : 0.25);
      return svgWrap('0 0 170 110', s);
    },
  };

  // In-article figures: flat gray dots with one orange focus, per the dot-chart rule.
  const FIG = {
    overload() {
      const W = 300, H = 150, n = 12;
      const x = (i) => 8 + (i * (W - 16)) / (n - 1);
      const y = (v) => H - 24 - v;
      const prog = Array.from({ length: n }, (_, i) => 12 + i * 9.4);
      const flat = Array.from({ length: n }, (_, i) => 12 + 34 * (1 - Math.exp(-i / 1.6)));
      let s = `<path d="M0 ${H - 16} H${W}" stroke="#2a2a2a"/>`;
      flat.forEach((v, i) => { s += dot(x(i), y(v), 3.4, '#5a5a5f'); });
      prog.forEach((v, i) => { s += i === n - 1 ? dot(x(i), y(v), 5.5, 'acc') : dot(x(i), y(v), 3.4, '#d4d4d4'); });
      s += `<text x="${x(n - 1) - 12}" y="${y(prog[n - 1]) + 4}" text-anchor="end" style="fill:#f5f5f5">Keeps climbing</text>`;
      s += `<text x="${x(n - 1)}" y="${y(flat[n - 1]) - 12}" text-anchor="end">Plateau</text>`;
      s += `<text x="0" y="${H - 1}">Week 1</text><text x="${W}" y="${H - 1}" text-anchor="end">Week 12</text>`;
      return svgWrap(`0 0 ${W} ${H}`, s);
    },
    fibers() {
      const pts = [];
      for (let row = -3; row <= 3; row++) for (let col = -4; col <= 4; col++) {
        const px = col + (row & 1 ? 0.5 : 0), py = row * 0.866;
        if (px * px + py * py <= 3.1 * 3.1) pts.push([px, py]);
      }
      const focus = pts.findIndex(([px, py]) => px === 1 && py === 0);
      const bundle = (cx, scale, r, fill) => `<circle cx="${cx}" cy="66" r="${3.1 * scale + r + 4}" fill="none" stroke="#3a3a3c" stroke-width="1.5" stroke-dasharray="2 4" stroke-linecap="round"/>`
        + pts.map(([px, py], i) => dot(cx + px * scale, 66 + py * scale, r, i === focus ? 'acc' : fill)).join('');
      return svgWrap('0 0 300 150', bundle(72, 12.5, 5.2, '#48484a') + bundle(222, 16.5, 7.6, '#8e8e93')
        + `<path d="M134 66 H160" stroke="#5a5a5f" stroke-width="2" stroke-dasharray="0 6" stroke-linecap="round"/><path d="M156 61 l6 5 -6 5" fill="none" stroke="#5a5a5f" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`
        + `<text x="72" y="146" text-anchor="middle">Before</text><text x="222" y="146" text-anchor="middle" style="fill:#f5f5f5">After months of training</text>`);
    },
    volume() {
      const W = 300, x = (i) => 6 + (i * (W - 12)) / 24;
      let s = '';
      for (let i = 0; i < 25; i++) {
        const sets = i + 1;
        s += dot(x(i), 30, 4.4, sets >= 10 && sets <= 20 ? 'acc' : sets > 20 ? '#5a5a5f' : '#3a3a3c');
      }
      s += `<text x="${x(9)}" y="14" text-anchor="middle" style="fill:#f5f5f5">10</text><text x="${x(19)}" y="14" text-anchor="middle" style="fill:#f5f5f5">20</text>`;
      s += `<text x="${(x(0) + x(8)) / 2}" y="58" text-anchor="middle">Maintain</text>`;
      s += `<text x="${(x(9) + x(19)) / 2}" y="58" text-anchor="middle" class="acc">Grow</text>`;
      s += `<text x="${(x(20) + x(24)) / 2}" y="58" text-anchor="middle">Too much</text>`;
      return svgWrap(`0 0 ${W} 64`, s);
    },
    deload() {
      const weeks = [8, 10, 12, 14, 6, 10, 12, 15];
      const x = (i) => 24 + i * 36;
      let s = '';
      weeks.forEach((v, i) => {
        for (let j = 0; j < v; j++) s += dot(x(i), 118 - j * 6.6, 2.7, i === 4 ? 'acc' : '#6b6b6b');
        s += `<text x="${x(i)}" y="138" text-anchor="middle"${i === 4 ? ' class="acc"' : ''}>W${i + 1}</text>`;
      });
      s += `<text x="${x(4)}" y="${118 - 6 * 6.6 - 8}" text-anchor="middle" style="fill:#f5f5f5">Deload</text>`;
      return svgWrap('0 0 300 142', s);
    },
    arm() {
      return svgWrap('0 0 320 160', `
        <g data-part="bone" data-kind="fill"><rect x="14" y="112" width="222" height="14" rx="7"/><circle cx="22" cy="119" r="12"/><circle cx="230" cy="119" r="11"/></g>
        <path data-part="bone" data-kind="stroke" d="M236 114 L300 52" fill="none" stroke-width="13" stroke-linecap="round"/>
        <path data-part="tendon" data-kind="stroke" d="M66 84 C50 92 38 102 28 110 M202 82 C218 86 232 94 244 106" fill="none" stroke-width="5" stroke-linecap="round"/>
        <path data-part="muscle" data-kind="fill" d="M62 84 C92 36 170 36 206 82 C170 108 92 108 62 84Z"/>
        <path d="M88 68 C116 56 152 56 180 68 M80 82 H188 M90 94 C116 102 152 102 178 94" stroke="#000" stroke-opacity=".22" stroke-width="1.6" fill="none" stroke-linecap="round"/>
        <text data-label="muscle" x="134" y="30" text-anchor="middle">Biceps</text>
        <text data-label="tendon" x="6" y="80">Tendon</text>
        <text data-label="bone" x="125" y="150" text-anchor="middle">Bone</text>`);
    },
    body() {
      const spots = [[30, 52], [74, 60], [22, 100], [66, 160], [68, 204]];
      return svgWrap('0 0 104 220', `
        <circle cx="52" cy="18" r="12" fill="#3a3a3c"/>
        <rect x="34" y="38" width="36" height="78" rx="15" fill="#3a3a3c"/>
        <path d="M34 50 L24 100 L20 138 M70 50 L80 100 L84 138 M42 110 L38 162 L36 206 M62 110 L66 162 L68 206" fill="none" stroke="#3a3a3c" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
        ${spots.map(([x, y], i) => `<circle data-spot="${i}" cx="${x}" cy="${y}" r="4.5" fill="#fff" stroke="#1e1e1e" stroke-width="2.5"/>`).join('')}`);
    },
  };

  $$('[data-art]').forEach((el) => { el.innerHTML = ART[el.dataset.art](); });
  $$('[data-fig]').forEach((el) => { el.innerHTML = FIG[el.dataset.fig](); });
  drawCurve($('#growth-curve'), [2, 5, 8, 9.5, 10, 9.6, 8.8, 7.6, 6.2, 4.8, 3.6, 2.6]);

  // Double progression: reps climb inside 8–12, weight goes up once every set hits 12.
  const PO_WEEKS = [
    { w: 100, r: [9, 8, 8] }, { w: 100, r: [10, 10, 9] }, { w: 100, r: [11, 11, 10] },
    { w: 100, r: [12, 12, 11] }, { w: 100, r: [12, 12, 12] }, { w: 105, r: [9, 9, 8] },
  ];
  const poSim = $('#po-sim');
  let poWeek = 0;
  $('#po-sets').innerHTML = [0, 1, 2].map((s) => `<div class="po-set"><span>Set ${s + 1}</span><div class="po-dots">${
    Array.from({ length: 12 }, (_, k) => `<i${k >= 7 ? ' class="in-range"' : ''}></i>`).join('')}</div><b></b></div>`).join('');
  $('#po-weeks').innerHTML = PO_WEEKS.map((_, i) => `<button type="button" data-po-week="${i}" aria-label="Week ${i + 1}">${i + 1}</button>`).join('');

  function renderPO(i) {
    poWeek = clamp(i, 0, PO_WEEKS.length - 1);
    const { w, r } = PO_WEEKS[poWeek];
    const prev = PO_WEEKS[poWeek - 1];
    const top = r.every((x) => x === 12);
    const bump = !!prev && w > prev.w;
    poSim.classList.toggle('is-top', top);
    poSim.classList.toggle('is-bump', bump);
    $('#po-week').textContent = `Week ${poWeek + 1}`;
    $('#po-weight').textContent = w;
    $$('.po-set', poSim).forEach((row, s) => {
      $$('.po-dots i', row).forEach((d, k) => d.classList.toggle('on', k < r[s]));
      $('b', row).textContent = r[s];
    });
    const togo = 36 - r.reduce((a, b) => a + b, 0);
    $('#po-status').textContent = top ? 'Every set hit 12. Next week, the weight goes up.'
      : bump ? 'Up 5 lb. Reps start back near the bottom and the climb begins again.'
      : poWeek === 0 ? 'Your starting point. Next week: same weight, one more rep where you can.'
      : `Same weight, more reps. ${togo} rep${togo === 1 ? '' : 's'} from moving up.`;
    $$('[data-po-week]').forEach((b) => b.setAttribute('aria-current', String(Number(b.dataset.poWeek) === poWeek)));
    $('[data-po="-1"]').disabled = poWeek === 0;
    $('[data-po="1"]').disabled = poWeek === PO_WEEKS.length - 1;
  }

  const TISSUE = {
    muscle: ['Muscle', 'The thick middle of your arm. Its fibers shorten to pull your forearm up. This is the part that grows when you train.'],
    tendon: ['Tendons', 'Tough cords at each end that anchor the muscle to bone. They don’t contract. They pass the pull along, like a cable.'],
    bone: ['Bones', 'The levers. Tendons pull on them and they swing at the joint, here your elbow.'],
  };
  const TISSUE_GRAY = { muscle: '#5a5a5f', tendon: '#aeaeb2', bone: '#3a3a3c' };
  function setTissue(part) {
    const fig = $('[data-fig="arm"]');
    $$('[data-part]', fig).forEach((el) => { el.style[el.dataset.kind] = el.dataset.part === part ? 'var(--accent)' : TISSUE_GRAY[el.dataset.part]; });
    $$('[data-label]', fig).forEach((el) => { el.style.fill = el.dataset.label === part ? 'var(--text-primary)' : ''; });
    $$('[data-tissue]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.tissue === part)));
    const [title, text] = TISSUE[part];
    $('#tissue-desc').innerHTML = `<b>${title}</b><span>${text}</span>`;
  }

  function setTendon(i) {
    $$('[data-spot]').forEach((c) => {
      const on = Number(c.dataset.spot) === i;
      c.setAttribute('r', on ? 7 : 4.5);
      c.style.fill = on ? 'var(--accent)' : '';
    });
    $$('[data-tendon]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.tendon) === i)));
  }

  const SLEEP = {
    5: [55, '<b>Train light.</b> Keep the weight, drop a set or two.'],
    6: [70, '<b>Okay, not great.</b> Expect lifts to feel heavier than usual.'],
    7: [85, '<b>Good to go.</b> Most people train well here.'],
    8: [100, '<b>Fully charged.</b> A great day to chase a rep record.'],
  };
  const RING_C = 2 * Math.PI * 70;
  function setSleep(h) {
    const [pct, note] = SLEEP[h];
    const fill = $('#sleep-fill');
    fill.style.strokeDasharray = RING_C;
    fill.style.strokeDashoffset = RING_C * (1 - pct / 100);
    $('#sleep-pct').textContent = `${pct}%`;
    $('#sleep-note').innerHTML = note;
    $$('[data-sleep]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.sleep === String(h))));
  }

  const RPE = {
    1: ['Very light', 'Barely working. Could go all day.'], 2: ['Very light', 'Barely working. Could go all day.'],
    3: ['Light', 'Way more than 6 reps left.'], 4: ['Light', 'Way more than 6 reps left.'],
    5: ['Easy', 'About 5 or more reps left in the tank.'], 6: ['Moderate', 'About 4 reps left in the tank.'],
    7: ['Challenging', '3 reps left in the tank. Counts as a hard set.'], 8: ['Hard', '2 reps left in the tank. Right where you want to be.'],
    9: ['Very hard', '1 rep left. Great for a last set.'], 10: ['All-out', 'Nothing left. Use sparingly.'],
  };
  $('#rpe-scale').insertAdjacentHTML('beforeend', Array.from({ length: 10 }, (_, i) => `
    <button type="button" data-rpe="${i + 1}" class="${i >= 6 && i <= 8 ? 'in-zone' : ''}" aria-label="RPE ${i + 1}">${'<i></i>'.repeat(i + 1)}<span>${i + 1}</span></button>`).join(''));
  function setRpe(n) {
    $$('[data-rpe]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.rpe) === n)));
    $('#rpe-num').textContent = n;
    $('#rpe-name').textContent = RPE[n][0];
    $('#rpe-rir').textContent = RPE[n][1];
  }

  // "Your week" in the recovery article mirrors the Training tab's days.
  function renderArtWeek() {
    const wrap = $('#art-days');
    if (!wrap) return;
    const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const on = PREFS.days;
    const rest = 7 - on.length;
    wrap.innerHTML = names.map((d, i) => `<span class="${on.includes(i) ? 'is-on' : ''}" aria-label="${d}: ${on.includes(i) ? 'training' : 'rest'}">${d[0]}</span>`).join('');
    $('#art-week-sub').textContent = `${on.length} training · ${rest} rest`;
    const backToBack = on.some((d) => on.includes((d + 1) % 7));
    $('#art-days-note').innerHTML = `You train <b>${on.map((i) => names[i]).join(', ')}</b>. `
      + (rest === 0 ? 'No rest days at all. Try to keep at least one.'
        : backToBack ? 'Back-to-back days are fine because your split trains different muscles each day.'
        : 'Every workout gets a full rest day after it.');
  }

  function handleLibraryClick(e) {
    const t = e.target.closest('[data-lib-cat], [data-po], [data-po-week], [data-tissue], [data-tendon], [data-sleep], [data-rpe]');
    if (!t) return false;
    const d = t.dataset;
    if (d.libCat) {
      if (t.getAttribute('aria-checked') === 'true') return true;
      $$('[data-lib-cat]').forEach((b) => b.setAttribute('aria-checked', String(b === t)));
      $$('[data-view="library"] [data-cat]').forEach((el) => { el.hidden = d.libCat !== 'all' && el.dataset.cat !== d.libCat; });
    }
    else if (d.po) renderPO(poWeek + Number(d.po));
    else if (d.poWeek) renderPO(Number(d.poWeek));
    else if (d.tissue) setTissue(d.tissue);
    else if (d.tendon) setTendon(Number(d.tendon));
    else if (d.sleep) setSleep(Number(d.sleep));
    else if (d.rpe) setRpe(Number(d.rpe));
    haptic();
    return true;
  }

  renderPO(0);
  setTissue('muscle');
  setTendon(0);
  setSleep(7);
  setRpe(8);
  renderArtWeek();

  $$('.art-view').forEach((view) => {
    const sc = $('.scroller', view);
    const bar = $('.read-progress span', view);
    sc.addEventListener('scroll', () => {
      const max = sc.scrollHeight - sc.clientHeight;
      bar.style.transform = `scaleX(${max > 0 ? clamp(sc.scrollTop / max, 0, 1) : 0})`;
    }, { passive: true });
  });

  $$('.view').forEach((view) => {
    const els = $$('.reveal', view);
    if (!els.length) return;
    if (reduceMotion.matches || !('IntersectionObserver' in window)) return els.forEach((el) => el.classList.add('is-in'));
    const io = new IntersectionObserver((entries) => entries.forEach((en) => {
      if (!en.isIntersecting) return;
      en.target.classList.add('is-in');
      io.unobserve(en.target);
    }), { root: $('.scroller', view), rootMargin: '0px 0px -6% 0px' });
    els.forEach((el) => io.observe(el));
  });

  // ---------- Dot-matrix font (5×7) ----------
  const GLYPHS = {
    '0': ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
    '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
    '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
    '3': ['#####', '...#.', '..#..', '...#.', '....#', '#...#', '.###.'],
    '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
    '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
    '6': ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
    '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
    '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
    '9': ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
    '/': ['....#', '....#', '...#.', '..#..', '.#...', '#....', '#....'],
    '.': ['.', '.', '.', '.', '.', '.', '#'],
  };
  const OFF_DOT = 'rgba(255, 255, 255, 0.07)';

  const dots = (pts, r = 0.4) => pts.map(([x, y]) => `<circle cx="${x + 0.5}" cy="${y + 0.5}" r="${r}"/>`).join('');
  const squareDots = (pts, size = 0.7, reveal = false) => pts
    .map(([x, y]) => `<rect x="${x + (1 - size) / 2}" y="${y + (1 - size) / 2}" width="${size}" height="${size}" rx="0.14"${reveal ? ` style="animation-delay:${x * 22 + y * 8}ms"` : ''}/>`)
    .join('');

  function renderDotNum(el, { reveal = false } = {}) {
    const text = el.textContent.trim();
    const lit = [];
    let x = 0;
    [...text].forEach((ch, i) => {
      const g = GLYPHS[ch];
      if (!g) { x += 3; return; }
      g.forEach((row, y) => [...row].forEach((c, col) => { if (c === '#') lit.push([x + col, y]); }));
      x += g[0].length + (i < text.length - 1 ? 1 : 0);
    });
    el.innerHTML = `<svg viewBox="0 0 ${x} 7" role="img" aria-label="${text}"${reveal ? ' class="dots-reveal"' : ''}><g fill="#fff">${squareDots(lit, 0.7, reveal)}</g></svg>`;
  }

  // Dotted trend line along the bottom of a hero stat, with a marker at its start.
  function drawCurve(svg, values) {
    const draw = () => {
      const W = Math.min(screenEl.clientWidth - 28, 680);
      const H = 96;
      const lo = Math.min(...values), hi = Math.max(...values);
      const pts = values.map((v, i) => [
        12 + (i / (values.length - 1)) * (W + 8),
        H - 16 - ((v - lo) / (hi - lo || 1)) * (H - 40),
      ]);
      let d = `M${pts[0][0]},${pts[0][1]}`;
      for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
        d += ` C${p1[0] + (p2[0] - p0[0]) / 6},${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6},${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]},${p2[1]}`;
      }
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      svg.innerHTML = `<path d="${d}" fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="0 7"/>
        <circle cx="${pts[0][0]}" cy="${pts[0][1]}" r="9" fill="#fff"/>`;
    };
    svg._draw = draw;
    draw();
  }
  addEventListener('resize', () => $$('.hero-curve').forEach((svg) => svg._draw?.()));

  const MONTHS = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'Jun.', 'Jul.', 'Aug.', 'Sep.', 'Oct.', 'Nov.', 'Dec.'];
  const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  const longDate = (d) => `${MONTHS[d.getMonth()]} ${ordinal(d.getDate())}`;
  const shortDate = (d) => `${MONTHS[d.getMonth()].replace('.', '')} ${d.getDate()}`;
  const parseDay = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  // ---------- Stats: everything below is computed from the signed-in user's logged workouts ----------
  const WEEKS = 12, GOAL_SPAN = 16;
  const GROUP_OF = {
    chest: 'Chest', back: 'Back', traps: 'Back', shoulders: 'Shoulders', 'rear delts': 'Shoulders', biceps: 'Arms', triceps: 'Arms',
    quads: 'Legs', hamstrings: 'Legs', glutes: 'Legs', calves: 'Legs', core: 'Core',
  };
  const GROUPS = ['Chest', 'Back', 'Shoulders', 'Arms', 'Legs', 'Core'];
  let REPORTS = [], PRS = [], BALANCE = [], STATS = null;

  function buildStats() {
    const now = parseDay(isoDate());
    const monday = addDays(now, -((now.getDay() + 6) % 7));
    const weekIndex = (d) => Math.round((monday - addDays(d, -((d.getDay() + 6) % 7))) / 604800000);
    const target = trainDays().length;
    const sessions = HISTORY.map((h) => ({ ...h, at: parseDay(h.date) })).filter((h) => h.at <= now);
    const volumeOf = (h) => Object.values(h.exercises).flat().reduce((n, [w, r]) => n + w * r, 0);
    const byWeek = {};
    sessions.forEach((h) => (byWeek[weekIndex(h.at)] ||= []).push(h));
    const daysIn = (i) => new Set((byWeek[i] || []).map((h) => h.date)).size;
    const first = sessions.length ? Math.max(...sessions.map((h) => weekIndex(h.at))) : -1;

    // Full Monday–Sunday weeks since the first workout, newest first.
    REPORTS = Array.from({ length: Math.min(WEEKS, Math.max(0, first)) }, (_, k) => weekReport(k + 1));
    function weekReport(i) {
      const list = byWeek[i] || [];
      const start = addDays(monday, -7 * i), end = addDays(start, 6);
      const days = daysIn(i), rest = 7 - days, restGoal = 7 - target;
      const exercises = list.flatMap((h) => Object.entries(h.exercises));
      const sets = exercises.reduce((n, [, s]) => n + s.length, 0);
      const groups = new Set(exercises.map(([n]) => GROUP_OF[muscleOf(n)]).filter((g) => g && g !== 'Core')).size;
      const avgSets = exercises.length ? Math.round((sets / exercises.length) * 10) / 10 : 0;
      const inRange = exercises.reduce((n, [name, s]) => {
        const [lo, hi] = LIBRARY[name] ? repRange(LIBRARY[name]) : [PREFS.repLo, PREFS.repHi];
        return n + s.filter(([, r]) => r >= lo && r <= hi).length;
      }, 0);
      const goalSets = Number(PREFS.sets);
      const scores = days ? {
        rest: Math.round(25 * (restGoal > 0 ? Math.min(1, rest / restGoal) : 1)),
        eff: Math.round(12.5 * (groups / 5) + 12.5 * Math.min(1, avgSets / goalSets)),
        cons: Math.round(17.5 * Math.min(1, days / target) + 7.5 * (sets ? inRange / sets : 0)),
      } : { rest: 0, eff: 0, cons: 0 };
      const ago = i < 4 ? `${plural(i, 'Week')} Ago` : `${plural(Math.max(1, Math.round(i / 4.345)), 'Month')} Ago`;
      return {
        start, end, scores, total: scores.rest + scores.eff + scores.cons,
        kicker: `${i === 1 ? 'Most Recent' : i < 4 ? 'Recent' : 'Past'} - ${ago}`,
        rest: {
          rows: [['Rest Days', rest, 7, 'days'], ['Workout Frequency', days, target, 'days']],
          note: !days ? 'No workouts logged this week.' : days > target
            ? 'You trained more than planned. Consider lowering workout frequency to the suggested rate for better recovery, or change it <button class="inline-link" type="button" data-tab-link="training">here</button>.'
            : days === target ? 'Workout frequency matched your plan.' : 'You trained less than planned this week.',
        },
        efficiency: {
          rows: [['Muscle Dispersion', groups, 5, 'groups'], ['Set Quantity', avgSets, goalSets, 'avg. sets']],
          note: (groups === 5 ? 'All major muscle groups trained. ' : `${plural(5 - groups, 'muscle group')} skipped this week. `)
            + (avgSets < goalSets ? 'Consider increasing set quantity to allow full stimulation of a targeted muscle group.' : 'Set quantity matched your plan.'),
        },
        consistency: {
          rows: [['Planned Sessions', Math.min(days, target), target, 'done'], ['Reps on Target', inRange, sets, 'sets']],
          note: days >= target ? 'You showed up for every planned session.'
            : `You missed ${plural(target - days, 'planned session')}. Try scheduling workouts at the same time each day.`,
        },
      };
    }

    // Weekly target hit or missed, oldest first. The week in progress only counts once it's hit.
    const goalWeeks = [];
    for (let i = Math.min(first, 519); i >= 0; i--) if (i > 0 || daysIn(0) >= target) goalWeeks.push({ i, hit: daysIn(i) >= target });
    let run = 0, best = 0;
    goalWeeks.forEach((w) => { run = w.hit ? run + 1 : 0; w.run = run; best = Math.max(best, run); });

    // Rolling 7-day volume, oldest first.
    const today = now.getTime();
    const volume = Array.from({ length: WEEKS }, (_, k) => {
      const end = today - (WEEKS - 1 - k) * 604800000;
      return sessions.filter((h) => h.at <= end + 43200000 && h.at > end - 604800000 + 43200000).reduce((n, h) => n + volumeOf(h), 0);
    });
    const months = Array.from({ length: 12 }, (_, k) => {
      const d = new Date(now.getFullYear(), now.getMonth() - 11 + k, 1);
      return { d, n: sessions.filter((h) => h.at.getFullYear() === d.getFullYear() && h.at.getMonth() === d.getMonth()).length };
    });

    // Heaviest set per lift, from each session it was improved in.
    const lifts = {};
    [...sessions].sort((a, b) => a.at - b.at).forEach((h) => Object.entries(h.exercises).forEach(([name, s]) => {
      const top = Math.max(0, ...s.map(([w]) => w));
      const steps = (lifts[name] ||= []);
      if (top > 0 && (!steps.length || top > steps[steps.length - 1].w)) steps.push({ w: top, at: h.at });
    }));
    APP_DATA.records().forEach(({ name, w, date }) => {
      const steps = (lifts[name] ||= []);
      if (!steps.length || w > steps[steps.length - 1].w) steps.push({ w, at: parseDay(date) });
    });
    PRS = Object.entries(lifts).filter(([, s]) => s.length)
      .map(([lift, steps]) => ({ lift, steps, top: steps[steps.length - 1], prev: steps[steps.length - 2] }))
      .sort((a, b) => b.top.at - a.top.at || b.top.w - a.top.w).slice(0, 5);

    const recent = sessions.filter((h) => h.at > addDays(now, -30));
    const muscles = {};
    recent.forEach((h) => Object.entries(h.exercises).forEach(([n, s]) => {
      const m = muscleOf(n);
      if (m) muscles[m] = (muscles[m] || 0) + s.length;
    }));
    const sums = Object.fromEntries(GROUPS.map((g) => [g, 0]));
    Object.entries(muscles).forEach(([m, n]) => { sums[GROUP_OF[m]] += n; });
    const upper = Math.round((sums.Chest + sums.Back + sums.Shoulders + sums.Arms) / 4);
    const gap = upper - sums.Legs;
    BALANCE = GROUPS.map((g) => [g, sums[g], g === 'Legs' && gap > 0]);
    STATS = { days: Array.from({ length: WEEKS }, (_, k) => daysIn(WEEKS - 1 - k)), target, goalWeeks, run, best, volume, months, upper, legs: sums.Legs, gap, muscles, recent: recent.length, now };
  }

  // ---------- Stats rendering ----------
  const arrowIcon = '<svg class="line-arrow" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h15M13 5.5 19.5 12 13 18.5"/></svg>';
  const fraction = (n, d, unit = '') => `<span class="line-value"><b>${n}</b>/${d}${unit ? ' ' + unit : ''}</span>`;
  const curveOf = (values) => (values.length > 1 ? values : [values[0] || 0, values[0] || 0]);
  const volUnit = (lb) => { const v = dispW(lb); return v >= 1000 ? [(v / 1000).toFixed(1), `k ${PREFS.units}`] : [String(Math.round(v)), PREFS.units]; };
  const pctChange = (a, b) => (b ? `${a >= b ? '+' : '−'}${Math.abs(Math.round((a / b - 1) * 100))}%` : '');
  function setDotNum(el, text) { el.textContent = text; renderDotNum(el); }
  function setMetric(key, value, unit, sub) {
    const card = $(`.metric[data-stat="${key}"]`);
    $('.metric-value', card).innerHTML = `${value}<small>${unit}</small>`;
    $('.metric-sub', card).textContent = sub;
  }

  function renderStats() {
    buildStats();
    const { run, best, volume, months, gap, goalWeeks } = STATS;
    const has = REPORTS.length > 0;
    drawCurve($('#train-curve'), STATS.days);
    $('#latest-report-title').textContent = has ? `Weekly Summary - ${longDate(REPORTS[0].end)}` : 'Weekly Summary';
    $('#latest-report-sub').textContent = has ? 'Reflect on your training and visualize your progress for the week'
      : 'Your first report is ready after your first full week of training';
    $('.summary-card .actions').hidden = !has;
    $('#stats-all-reports').hidden = !has;

    setDotNum($('#streak-num'), String(run));
    $('#streak-caption').textContent = `${run === 1 ? 'week' : 'weeks'} · best ${best}`;
    drawCurve($('#streak-curve'), curveOf(goalWeeks.slice(-GOAL_SPAN).map((w) => w.run)));

    const [month, prevMonth] = [months[11], months[10]];
    const diffM = month.n - prevMonth.n;
    setMetric('workouts', month.n, 'this mo.', `${diffM >= 0 ? '+' : '−'}${Math.abs(diffM)} vs ${MONTH_NAMES[prevMonth.d.getMonth()]}`);
    const [v, u] = volUnit(volume[WEEKS - 1]);
    const pct = pctChange(volume[WEEKS - 1], volume[WEEKS - 2]);
    setMetric('volume', v, u, `Last 7 days${pct ? ` · ${pct}` : ''}`);
    setMetric('sleep', '—', 'hrs', 'Not tracked yet');
    setMetric('effort', '—', 'RPE', 'Not tracked yet');

    // Dot-column chart, like a treadmill incline program. Newest week is lit in accent.
    const weeks = Array.from({ length: WEEKS }, (_, k) => REPORTS[WEEKS - 1 - k] || null);
    const rows = 12, colW = 2, gapW = 1, width = WEEKS * (colW + gapW) - gapW;
    const off = [], gray = [], hot = [];
    weeks.forEach((r, i) => {
      const h = r && r.total ? clamp(Math.round((r.total / 75) * rows), 1, rows) : 0;
      for (let c = 0; c < colW; c++) for (let y = 0; y < rows; y++) {
        const pt = [i * (colW + gapW) + c, y];
        (y < rows - h ? off : i === WEEKS - 1 ? hot : gray).push(pt);
      }
    });
    $('#trend-chart').innerHTML = `<svg viewBox="0 0 ${width} ${rows}" role="img" aria-label="Weekly score for the last 12 weeks">
      <g fill="${OFF_DOT}">${dots(off)}</g><g fill="#5c5c5c">${dots(gray)}</g><g fill="var(--accent)">${dots(hot)}</g></svg>`;
    $('#trend-start').textContent = shortDate(weekEnd(WEEKS - 1));
    $('#trend-end').textContent = shortDate(weekEnd(0));
    const oldest = REPORTS[REPORTS.length - 1];
    const diff = has ? REPORTS[0].total - oldest.total : 0;
    $('#trend-note').textContent = !has ? 'Your score starts after your first full week.'
      : REPORTS.length < 2 ? `${REPORTS[0].total}/75 last week.`
        : `${REPORTS[0].total}/75 last week, ${diff >= 0 ? 'up' : 'down'} ${plural(Math.abs(diff), 'point')} from ${longDate(oldest.end)}.`;

    $('#pr-list').innerHTML = PRS.map(({ lift, top, prev }, i) => `
      <div class="line-row" data-stat="pr-${i}" role="button" tabindex="0" aria-label="${esc(lift)} history">
        <span class="line-label">${esc(lift)}<span class="line-sub">${longDate(top.at)}</span></span>
        <span class="line-value">${fmtW(top.w)}${prev ? `<span class="line-delta">+${dispW(top.w - prev.w)}</span>` : ''}</span>
      </div>`).join('') || '<div class="line-row"><span class="line-label">No records yet<span class="line-sub">Finish a workout to set your first</span></span></div>';

    $('#balance').innerHTML = balanceRows(BALANCE, Math.max(30, ...BALANCE.map(([, n]) => n)));
    $('#balance-note').textContent = !STATS.recent ? 'Log a workout to see how your training is spread.'
      : gap > 0 ? `Legs are ${plural(gap, 'set')} behind your upper-body average this month.` : 'Your legs are keeping up with your upper body this month.';

    $('#report-list').innerHTML = REPORTS.map((r, i) => `
      <button class="report-row" type="button" data-report="${i}">
        <span class="report-text">
          <span class="report-kicker">${r.kicker}</span>
          <span class="report-title">Weekly Summary - <em>${longDate(r.end)}</em></span>
        </span>
        ${arrowIcon}
      </button>`).join('');
    renderAdjustData();
  }

  // ---------- Adjust: leg balance report + article ----------
  const EXTRA_LEG_SETS = 8;
  const ADJUST = {
    plan: [
      null,
      ['Romanian Deadlift', '3 × 8–10 · hamstrings', '+3 sets'],
      ['Bulgarian Split Squat', '2 × 10 each leg · glutes, quads', '+2 sets'],
      ['Seated Leg Curl', '2 × 12 · hamstrings', '+1 set'],
      ['Standing Calf Raise', '2 × 15 · calves', '+2 sets'],
    ],
    applied: false,
    hidden: false,
  };
  Object.assign(ADJUST, stored.adjust);
  savers.adjust = () => ({ applied: ADJUST.applied, hidden: ADJUST.hidden });
  function balanceRows(rows, max = 36) {
    return rows.map(([name, sets, focus]) => {
      const total = 24, on = clamp(Math.round((sets / max) * total), 0, total);
      const pts = Array.from({ length: total }, (_, i) => [i, 0]);
      return `<div class="balance-row ${focus ? 'is-focus' : ''}">
        <span>${name}</span>
        <span class="balance-dots"><svg viewBox="0 0 ${total} 1" aria-hidden="true">
          <g fill="${OFF_DOT}">${dots(pts.slice(on))}</g>
          <g fill="${focus ? 'var(--accent)' : '#5c5c5c'}">${dots(pts.slice(0, on))}</g>
        </svg></span>
        <b>${sets}</b>
      </div>`;
    }).join('');
  }
  function renderAdjustData() {
    const { upper, legs, gap, muscles, recent } = STATS;
    // Only suggest more leg work when the log clearly shows a gap (or the plan is already on).
    $('#adjust-card').hidden = ADJUST.hidden || !(ADJUST.applied || (recent >= 3 && gap >= 3 && gap >= upper * 0.2));
    const split = balanceRows([['Upper body', upper], ['Legs', legs, true]], Math.max(36, upper, legs));
    $('#adjust-split').innerHTML = split;
    $('#article-split').innerHTML = split;
    setDotNum($('#adjust-gap'), String(Math.max(0, gap)));
    const shares = [['Quads', 'quads', 0.35], ['Hamstrings', 'hamstrings', 0.28], ['Glutes', 'glutes', 0.22], ['Calves', 'calves', 0.15]]
      .map(([label, m, share]) => ({ label, n: muscles[m] || 0, goal: Math.max(1, Math.round(upper * share)) }));
    $('#adjust-muscles').innerHTML = shares.map(({ label, n, goal }) => `
      <div class="line-row"><span class="line-label">${label}<span class="line-sub">${n < goal ? `${goal - n} short of ${goal}` : 'On target'}</span></span>${fraction(n, goal, 'sets')}</div>`).join('');
    const worst = [...shares].sort((a, b) => a.n / a.goal - b.n / b.goal)[0];
    $('#adjust-worst').textContent = worst.n < worst.goal ? `${worst.label} are furthest behind.` : 'Every leg muscle is on target.';
    const weeks = Math.max(1, Math.ceil(gap / EXTRA_LEG_SETS));
    $('#adjust-plan-note').textContent = `That’s ${EXTRA_LEG_SETS} more leg sets a week, enough to close the gap in about ${plural(weeks, 'week')} without cutting any upper-body work.`;
    $('#adjust-legs').innerHTML = `+${EXTRA_LEG_SETS}<small>/ week</small>`;
    $('#adjust-legs-sub').textContent = `${legs} in the last 30 days`;
    $('#adjust-weeks').innerHTML = `${weeks}<small>week${weeks === 1 ? '' : 's'}</small>`;
    $('#adjust-upper').innerHTML = `${upper}<small>/ 30 days</small>`;
    $('#adjust-source').textContent = `Based on ${plural(recent, 'workout')} logged in the last 30 days. Strongman AI compares working sets per muscle group.`;
    $('#article-gap').textContent = upper && gap > 0 ? ` Right now your legs are ${Math.round((gap / upper) * 100)}% behind your upper body.` : '';
    const weekly = Array.from({ length: 8 }, (_, k) => {
      const from = addDays(STATS.now, -7 * (8 - k)), to = addDays(STATS.now, -7 * (7 - k));
      return HISTORY.filter((h) => parseDay(h.date) > from && parseDay(h.date) <= to)
        .reduce((n, h) => n + Object.entries(h.exercises).reduce((m, [name, s]) => m + (GROUP_OF[muscleOf(name)] === 'Legs' ? s.length : 0), 0), 0);
    });
    drawCurve($('#adjust-curve'), weekly);
    renderAdjust();
  }

  // The proposed week is the user's real split plus one leg day on a free day.
  function renderAdjust() {
    const extra = ADJUST.applied ? PREFS.extraDay : freeLegDay();
    const week = weekFor(extra);
    const short = { Shoulders: 'Delts' };
    const plan = [extra !== null
      ? ['Add an extra leg day', `${MON_FIRST[extra]} · about ${PREFS.length} min`, '+1 / wk']
      : ['Add leg work to upper days', 'Your week has no free day', '+2 sets'], ...ADJUST.plan.slice(1)];
    $('#adjust-plan').innerHTML = plan.map(([t, sub, v], i) => `
      <div class="line-row"><span class="line-label">${t}${i === 0 ? '<span class="adj-tag">New</span>' : ''}<span class="line-sub">${sub}</span></span><span class="line-value">${v}</span></div>`).join('');
    $('#adjust-week').innerHTML = week.map((label, i) => {
      const train = label !== 'Rest';
      const text = i === extra ? `${short[label] || label} B` : short[label] || label;
      return `<div class="adj-day ${train ? 'is-train' : ''} ${i === extra ? 'is-new' : ''}"><b>${MON_FIRST[i][0]}</b><i></i><span>${text}</span></div>`;
    }).join('');
    $('#adjust-time').textContent = extra !== null ? PREFS.length : 15;
    $('#adjust-time-sub').textContent = extra !== null ? 'One extra session' : 'Spread across your week';
    const btn = $('#adjust-apply');
    btn.textContent = ADJUST.applied ? 'Added to Your Plan ✓' : 'Add to My Plan';
    if (ADJUST.applied) btn.setAttribute('aria-disabled', 'true');
    else btn.removeAttribute('aria-disabled');
    const alt = $('#adjust-alt');
    alt.textContent = ADJUST.applied ? 'Hide' : 'Learn More';
    alt.dataset.adjust = ADJUST.applied ? 'hide' : 'article';
    $('#adjust-cta').textContent = ADJUST.applied ? 'View Plan' : 'See Recommended';
    $('#adjust-sub').textContent = !ADJUST.applied
      ? `You’ve trained ${plural(Math.max(0, STATS.gap), 'less set')} of your legs than upper body in the past month.`
      : extra !== null ? `${legDayType() === 'Lower' ? 'Lower' : 'Leg'} Day B starts ${MON_FIRST[extra]}. We’ll track your leg sets each week.`
        : 'Extra leg sets are in your upper days. We’ll track your leg sets each week.';
  }

  function openAdjust(kind) {
    const view = $(`[data-view="${kind === 'article' ? 'imbalance-article' : 'adjust-report'}"]`);
    const st = currentStack();
    if (st[st.length - 1] === view) return;
    if (st[st.length - 2] === view) { pop(); return; }
    push(view);
  }
  // Adds the leg day to the real week and makes hamstrings and glutes priority muscles.
  function applyAdjust() {
    if (ADJUST.applied) return;
    ADJUST.applied = true;
    PREFS.extraDay = freeLegDay();
    PREFS.priority = [...new Set([...PREFS.priority, 'hamstrings', 'glutes'])];
    renderPrefs();
    haptic();
  }
  // Fades a Home card out, then closes the gap it leaves in the stack.
  function dismissCard(el) {
    if (reduceMotion.matches) { el.hidden = true; return; }
    const gap = parseFloat(getComputedStyle(el.parentNode).rowGap) || 0;
    el.style.overflow = 'hidden';
    el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.96)' }],
      { duration: 200, easing: 'ease-in', fill: 'forwards' }).finished
      .then(() => el.animate([{ height: `${el.offsetHeight}px` }, { height: '0px', paddingTop: '0px', paddingBottom: '0px', borderWidth: '0px', marginTop: `-${gap}px` }],
        { duration: 320, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'forwards' }).finished)
      .then(() => {
        el.hidden = true;
        el.style.overflow = '';
        el.getAnimations().forEach((a) => a.cancel());
      });
  }
  function handleAdjustClick(e) {
    const el = e.target.closest('[data-adjust]');
    if (!el) return false;
    if (el.dataset.adjust === 'apply') applyAdjust();
    else if (el.dataset.adjust === 'hide') { ADJUST.hidden = true; saveStore(); dismissCard($('#adjust-card')); haptic(); }
    else openAdjust(el.dataset.adjust);
    return true;
  }

  const reportView = $('[data-view="report"]');

  function renderReport(r, i) {
    const section = (key, title, data) => `
      <section class="report-section" data-section="${key}">
        <h2 class="section-title">${title}</h2>
        <div class="line-list">
          ${data.rows.map(([label, n, d, unit]) => `<div class="line-row"><span class="line-label">${label}</span>${fraction(n, d, unit)}</div>`).join('')}
        </div>
        <p class="report-note">${data.note}</p>
      </section>`;
    $('#report-range').textContent = `${shortDate(r.start)} - ${shortDate(r.end)}`;
    const prev = REPORTS[i + 1];
    const diff = prev ? r.total - prev.total : 0;
    $('#report-body').innerHTML = `
      <div class="report-hero">
        <section class="hero-stat">
          <div class="hero-stat-head">
            <h2 class="hero-stat-title">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 17a8 8 0 1 1 15 0"/><path d="m12 13 3.5-4"/></svg>
              Week Score
            </h2>
            <span class="hero-actions">
              <button class="hero-info" type="button" data-sheet="sheet-sections" aria-label="Jump to section">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 7h14M5 12h14M5 17h14"/></svg>
              </button>
              <button class="hero-info" type="button" data-sheet="sheet-score-info" data-detent="fit" aria-label="About week score">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v6M12 7.5v.01"/></svg>
              </button>
            </span>
          </div>
          <div class="dot-num">${r.total}/75</div>
          <p class="hero-stat-caption">points${prev ? ` · ${diff >= 0 ? '+' : '−'}${Math.abs(diff)} vs last week` : ''}</p>
          <svg class="hero-curve" aria-hidden="true"></svg>
        </section>
      </div>
      <section class="report-section" data-section="score">
        <h2 class="section-title">Your Score</h2>
        <div class="line-list">
          <button class="line-row" type="button" data-jump="rest"><span class="line-label">Rest and Recovery</span>${fraction(r.scores.rest, 25)}${arrowIcon}</button>
          <button class="line-row" type="button" data-jump="efficiency"><span class="line-label">Training Efficiency</span>${fraction(r.scores.eff, 25)}${arrowIcon}</button>
          <button class="line-row" type="button" data-jump="consistency"><span class="line-label">Effort Consistency</span>${fraction(r.scores.cons, 25)}${arrowIcon}</button>
          <div class="line-row"><span class="line-label">Overall</span>${fraction(r.total, 75)}</div>
        </div>
      </section>
      ${section('rest', 'Rest and Recovery', r.rest)}
      ${section('efficiency', 'Training Efficiency', r.efficiency)}
      ${section('consistency', 'Effort Consistency', r.consistency)}`;
    $$('.dot-num', reportView).forEach((el) => renderDotNum(el));
    const history = REPORTS.slice(i, i + 12).reverse().map((w) => w.total);
    drawCurve($('.hero-curve', reportView), history.length > 1 ? history : [r.total, r.total]);
  }

  function openReport(i) {
    const r = REPORTS[i];
    if (!r) return;
    renderReport(r, i);
    push(reportView);
  }

  // ---------- Stat detail: history viewer + explanation ----------
  const STAT_ICONS = {
    streak: '<path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.2 1-3.6 2-4.6.3 1.6 1.2 2.6 2.3 2.6C11 8.5 11 5.5 12 3Z"/>',
    workouts: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4M16 3v4M4 10h16M9 15l2 2 4-4"/>',
    volume: '<path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/>',
    sleep: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/>',
    effort: '<path d="M13 3 5 13.5h6L10 21l8-10.5h-6L13 3Z"/>',
    score: '<path d="M4.5 17a8 8 0 1 1 15 0"/><path d="m12 13 3.5-4"/>',
    pr: '<path d="M8 4h8v5a4 4 0 0 1-8 0V4ZM8 6H5a3 3 0 0 0 3 3M16 6h3a3 3 0 0 1-3 3M12 13v4M8.5 20h7"/>',
    balance: '<path d="M12 4v16M5 8h14M5 8l-2.5 6a3 3 0 0 0 5 0L5 8ZM19 8l-2.5 6a3 3 0 0 0 5 0L19 8ZM8 20h8"/>',
  };
  // Sundays of the last full weeks; 0 = the most recent one.
  const weekEnd = (weeksAgo) => { const t = parseDay(isoDate()); return addDays(t, -((t.getDay() + 6) % 7) - 1 - 7 * weeksAgo); };
  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const fmtDelta = (d, digits = 0, unit = '') => (d === 0 ? 'Same' : `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(digits)}${unit}`);

  function statConfig(key) {
    const { goalWeeks, run, best, volume, months, upper, gap, now } = STATS;
    if (key === 'streak') {
      const shown = goalWeeks.slice(-GOAL_SPAN);
      if (!shown.length) return null;
      const runs = shown.map((w) => w.run);
      const labels = shown.map((w) => `Week of ${shortDate(weekEnd(w.i - 1))}`);
      return {
        title: 'Goal streak', icon: STAT_ICONS.streak, big: String(run), caption: `${run === 1 ? 'week' : 'weeks'} · best ${best}`, curve: runs,
        unit: 'week streak', values: runs, labels, axis: [shortDate(weekEnd(shown[0].i - 1)), shortDate(weekEnd(shown[shown.length - 1].i - 1))], lo: 0,
        show: (v, i) => (shown[i].hit ? [v, 'week streak'] : ['0', 'target missed']),
        row: (v, i) => (shown[i].hit ? `Target hit · ${v} in a row` : 'Missed — streak reset'),
        about: [
          'Your goal streak counts the weeks in a row you hit your workout target. Miss a week and it starts over from zero.',
          run >= best ? 'This is your best streak so far.' : `You’re ${plural(best - run, 'week')} from your best of ${best}.`,
        ],
      };
    }
    if (key === 'workouts') {
      const values = months.map((m) => m.n);
      const name = MONTH_NAMES[now.getMonth()], d = values[11] - values[10];
      const top = Math.max(...values);
      return {
        title: 'Workouts', icon: STAT_ICONS.workouts, big: String(values[11]), caption: `workouts in ${name} · ${d >= 0 ? '+' : '−'}${Math.abs(d)} vs ${MONTH_NAMES[months[10].d.getMonth()]}`, curve: values,
        unit: 'workouts', values, labels: months.map((m) => `${MONTH_NAMES[m.d.getMonth()]} ${m.d.getFullYear()}`), axis: [months[0], months[11]].map((m) => MONTH_NAMES[m.d.getMonth()].slice(0, 3)), lo: 0,
        row: (v, i) => (i ? `${fmtDelta(v - values[i - 1])} vs prior month` : 'First month shown'),
        about: [
          'Every logged session counts as a workout, whether you finished the plan or stopped early.',
          top && values[11] === top ? `${name} is your best month of the last 12.` : 'Consistency is what lets the plan keep adding load.',
        ],
      };
    }
    if (key === 'volume') {
      const values = volume.map((lb) => dispW(lb) / 1000);
      const [big, unit] = volUnit(volume[WEEKS - 1]);
      const pct = pctChange(volume[WEEKS - 1], volume[WEEKS - 2]);
      const ends = Array.from({ length: WEEKS }, (_, k) => shortDate(addDays(now, -7 * (WEEKS - 1 - k))));
      return {
        title: 'Volume', icon: STAT_ICONS.volume, big, caption: `${unit} last 7 days${pct ? ` · ${pct}` : ''}`, curve: values,
        unit: `k ${PREFS.units}`, values, labels: ends.map((e) => `7 days to ${e}`), axis: [ends[0], ends[WEEKS - 1]], digits: 1, lo: 0,
        row: (v, i) => (i && values[i - 1] ? `${fmtDelta(Math.round(((v - values[i - 1]) / values[i - 1]) * 100), 0, '%')} vs prior week` : 'No prior week to compare'),
        about: [
          'Volume is the total weight you moved: weight × reps, added up across every logged set.',
          'A steady climb with the occasional lighter week is exactly the shape progressive overload should have.',
        ],
      };
    }
    if (key === 'score') {
      if (!REPORTS.length) return null;
      const weeks = REPORTS.slice().reverse();
      const values = weeks.map((r) => r.total);
      return {
        title: 'Weekly score', icon: STAT_ICONS.score, big: `${values[values.length - 1]}/75`, caption: 'points last week', curve: values,
        unit: 'points', values, labels: weeks.map((r) => `Week of ${shortDate(r.end)}`), axis: [shortDate(weeks[0].end), shortDate(weeks[weeks.length - 1].end)], lo: 0, hi: 75,
        report: (i) => weeks.length - 1 - i,
        row: (v, i) => (i ? `${fmtDelta(v - values[i - 1])} pts` : 'First week shown'),
        about: [
          'Your week score adds up three categories worth 25 points each: rest and recovery, training efficiency, and effort consistency.',
          'Tap any week below to open its full report.',
        ],
      };
    }
    if (key.startsWith('pr-')) {
      const pr = PRS[Number(key.slice(3))];
      if (!pr) return null;
      const steps = pr.steps.slice(-8);
      const values = steps.map((s) => dispW(s.w));
      return {
        title: esc(pr.lift), icon: STAT_ICONS.pr, big: String(dispW(pr.top.w)), caption: `${PREFS.units} · set ${longDate(pr.top.at)}`, curve: values,
        unit: PREFS.units, values, labels: steps.map((s) => `${shortDate(s.at)}, ${s.at.getFullYear()}`), axis: [shortDate(steps[0].at), shortDate(steps[steps.length - 1].at)],
        digits: values.some((v) => v % 1) ? 1 : 0,
        row: (v, i) => (i ? `New PR · ${fmtDelta(v - values[i - 1], (v - values[i - 1]) % 1 ? 1 : 0)} ${PREFS.units}` : 'Starting point'),
        about: [
          `Each time you lifted a heavier set of ${esc(pr.lift.toLowerCase())}, from your logged workouts.`,
          values.length > 1 ? `You’ve added ${Math.round((values[values.length - 1] - values[0]) * 10) / 10} ${PREFS.units} since ${longDate(steps[0].at)}.` : 'Beat it and your progress shows up here.',
        ],
      };
    }
    if (key === 'balance') {
      const values = BALANCE.map(([, n]) => n);
      return {
        title: 'Muscle balance', icon: STAT_ICONS.balance, big: String(Math.abs(gap)), caption: `leg sets ${gap > 0 ? 'behind' : 'ahead of'} your upper-body average`,
        curve: values, unit: 'sets', values, labels: BALANCE.map(([n]) => n), axis: ['Chest', 'Core'], lo: 0, hi: Math.max(30, ...values),
        start: 4, list: 'By muscle',
        row: (v) => (v >= upper ? `${v - upper} above upper-body average` : `${upper - v} below upper-body average`),
        about: [
          'Hard sets per muscle group over the last 30 days. Balanced training keeps weak links from limiting your big lifts.',
          gap > 0 ? 'Adding a lower-body day would close the gap.' : 'Your legs are keeping pace with your upper body.',
        ],
      };
    }
    return null;
  }

  const statView = $('[data-view="stat"]');
  let statCfg = null, statSel = 0;

  function drawHistory() {
    const c = statCfg, n = c.values.length;
    const rows = 12, colW = n <= 8 ? 4 : 2, gap = 1;
    const width = n * (colW + gap) - gap;
    const lo = c.lo ?? Math.min(...c.values) - (Math.max(...c.values) - Math.min(...c.values)) * 0.6;
    const hi = c.hi ?? Math.max(...c.values);
    const off = [], gray = [], hot = [];
    c.values.forEach((v, i) => {
      const h = clamp(Math.round(((v - lo) / (hi - lo || 1)) * rows), v > lo ? 1 : 0, rows);
      for (let x = 0; x < colW; x++) {
        for (let y = 0; y < rows; y++) {
          const pt = [i * (colW + gap) + x, y];
          if (y < rows - h) off.push(pt);
          else (i === statSel ? hot : gray).push(pt);
        }
      }
    });
    $('#hist-chart').innerHTML = `<svg viewBox="0 0 ${width} ${rows}" aria-hidden="true">
      <g fill="${OFF_DOT}">${dots(off)}</g><g fill="#5c5c5c">${dots(gray)}</g><g fill="var(--accent)">${dots(hot)}</g></svg>`;
    const [val, unit] = c.show ? c.show(c.values[statSel], statSel) : [c.values[statSel].toFixed(c.digits || 0), c.unit];
    $('#hist-value').innerHTML = `${val}<small>${unit}</small>`;
    $('#hist-label').textContent = c.labels[statSel];
  }

  function selectHistory(i) {
    i = clamp(i, 0, statCfg.values.length - 1);
    if (i === statSel) return;
    statSel = i;
    drawHistory();
    haptic();
  }

  // Selection follows the finger from the first touch; vertical drags hand off to scrolling.
  function startHistoryScrub(e, chart) {
    const indexAt = (clientX) => {
      const r = chart.getBoundingClientRect();
      return Math.floor(((clientX - r.left) / r.width) * statCfg.values.length);
    };
    selectHistory(indexAt(e.clientX));
    const x0 = e.clientX;
    beginGesture(e, 'x', {
      move: (dx) => selectHistory(indexAt(x0 + dx)),
      end() {},
    });
  }

  function openStat(key) {
    const c = statConfig(key);
    if (!c) return;
    statCfg = c;
    statSel = c.start ?? c.values.length - 1;
    $('#stat-nav-title').textContent = c.title;
    const n = c.values.length;
    const rows = c.values.map((v, i) => {
      const [val, unit] = c.show ? c.show(v, i) : [v.toFixed(c.digits || 0), c.unit];
      const inner = `<span class="line-label">${c.labels[i]}<span class="line-sub">${c.row(v, i)}</span></span>
        <span class="line-value">${val} ${unit}</span>`;
      return c.report
        ? `<button class="line-row" type="button" data-report="${c.report(i)}">${inner}${arrowIcon}</button>`
        : `<div class="line-row">${inner}</div>`;
    });
    if (!c.list) rows.reverse();
    $('#stat-body').innerHTML = `
      <div class="report-hero">
        <section class="hero-stat">
          <div class="hero-stat-head">
            <h2 class="hero-stat-title">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${c.icon}</svg>
              ${c.title}
            </h2>
          </div>
          <div class="dot-num">${c.big}</div>
          <p class="hero-stat-caption">${c.caption}</p>
          <svg class="hero-curve" aria-hidden="true"></svg>
        </section>
      </div>
      <section class="report-section">
        <h2 class="section-title">History</h2>
        <section class="card stat-card hist-card">
          <div class="hist-readout"><span class="hist-value" id="hist-value"></span><span class="hist-label" id="hist-label"></span></div>
          <div class="hist-chart" id="hist-chart" data-history role="slider" tabindex="0"
            aria-label="${c.title} history" aria-valuemin="0" aria-valuemax="${n - 1}"></div>
          <div class="trend-axis"><span>${c.axis[0]}</span><span>${c.axis[1]}</span></div>
          <p class="hist-hint">Drag across the chart to see each ${c.list ? 'muscle' : 'period'}</p>
        </section>
      </section>
      <section class="report-section">
        <h2 class="section-title">${c.list || 'All entries'}</h2>
        <div class="line-list">${rows.join('')}</div>
      </section>
      <section class="report-section">
        <h2 class="section-title">About</h2>
        ${c.about.map((t) => `<p class="report-note">${t}</p>`).join('')}
      </section>`;
    $$('.dot-num', statView).forEach((el) => renderDotNum(el));
    drawCurve($('.hero-curve', statView), c.curve);
    drawHistory();
    push(statView);
  }

  function jumpToSection(key) {
    if (sheetDetent !== null) closeSheet();
    const view = currentStack()[currentStack().length - 1];
    const target = $(`[data-section="${key}"]`, view);
    const sc = $('.scroller', view);
    if (!target || !sc) return;
    const navH = $('.nav-bar', view)?.offsetHeight || 0;
    const top = Math.min(target.offsetTop - navH + 4, sc.scrollHeight - sc.clientHeight);
    sc.scrollTo({ top, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  }

  $$('.dot-num').forEach((el) => renderDotNum(el));

  // ---------- Live workout: exercise library ----------
  const EXPERIENCE_SCALE = { new: 0.8, beginner: 1, intermediate: 1.35, advanced: 1.7, elite: 1.9 };
  const INTENSITY_SCALE = { easy: 0.9, moderate: 1, hard: 1.05 };

  // range = target reps; inc = progression jump; step = +/- micro-adjust; rest in seconds;
  // start = beginner starting weight (lb). gear = EQUIP_CATALOG ids: space-separated are
  // all required, `a|b` means either one; empty needs nothing.
  const LIBRARY = {
    'Back Squat': { equip: 'barbell', range: [5, 8], inc: 10, step: 5, rest: 180, start: 95, focus: 'Legs', muscle: 'quads', gear: 'barbell plates rack|smith' },
    'Romanian Deadlift': { equip: 'barbell', range: [6, 10], inc: 10, step: 5, rest: 150, start: 95, focus: 'Legs', muscle: 'hamstrings', gear: 'barbell plates' },
    'Leg Press': { equip: 'machine', range: [8, 12], inc: 20, step: 10, rest: 120, start: 180, focus: 'Legs', muscle: 'quads', gear: 'legpress' },
    'Leg Curl': { equip: 'machine', range: [10, 15], inc: 10, step: 5, rest: 90, start: 60, focus: 'Legs', muscle: 'hamstrings', gear: 'legcurl' },
    'Walking Lunge': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 90, start: 25, focus: 'Legs', muscle: 'glutes', gear: 'dumbbells|kettlebells' },
    'Leg Extension': { equip: 'machine', range: [10, 15], inc: 10, step: 5, rest: 75, start: 60, focus: 'Legs', muscle: 'quads', gear: 'legext' },
    'Calf Raise': { equip: 'machine', range: [10, 15], inc: 10, step: 10, rest: 60, start: 90, focus: 'Legs', muscle: 'calves', gear: 'smith|legpress|dumbbells' },
    'Hip Thrust': { equip: 'barbell', range: [8, 12], inc: 10, step: 5, rest: 120, start: 95, focus: 'Legs', muscle: 'glutes', gear: 'hipthrust|barbell hipthrust|flatbench|adjbench' },
    'Bulgarian Split Squat': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 90, start: 20, focus: 'Legs', muscle: 'quads', gear: 'dumbbells flatbench|adjbench' },
    'Goblet Squat': { equip: 'dumbbell', range: [10, 15], inc: 5, step: 5, rest: 75, start: 35, focus: 'Legs', muscle: 'quads', gear: 'dumbbells|kettlebells' },
    'Bodyweight Squat': { equip: 'bodyweight', range: [15, 25], inc: 5, step: 5, rest: 60, start: 0, focus: 'Legs', muscle: 'quads', gear: '' },
    'Glute Bridge': { equip: 'bodyweight', range: [12, 20], inc: 5, step: 5, rest: 60, start: 0, focus: 'Legs', muscle: 'glutes', gear: '' },
    'Front Squat': { equip: 'barbell', range: [5, 8], inc: 10, step: 5, rest: 180, start: 75, focus: 'Legs', muscle: 'quads', gear: 'barbell plates rack|smith' },
    'Pause Squat': { equip: 'barbell', range: [3, 6], inc: 10, step: 5, rest: 180, start: 85, focus: 'Legs', muscle: 'quads', gear: 'barbell plates rack|smith' },
    'Smith Machine Squat': { equip: 'machine', range: [6, 10], inc: 10, step: 5, rest: 150, start: 65, focus: 'Legs', muscle: 'quads', gear: 'smith' },
    'Hack Squat': { equip: 'machine', range: [8, 12], inc: 10, step: 10, rest: 150, start: 90, focus: 'Legs', muscle: 'quads', gear: 'hack' },
    'Single-Leg Leg Press': { equip: 'machine', range: [10, 12], inc: 10, step: 10, rest: 90, start: 90, focus: 'Legs', muscle: 'quads', gear: 'legpress' },
    'Single-Leg Leg Extension': { equip: 'machine', range: [10, 15], inc: 5, step: 5, rest: 60, start: 30, focus: 'Legs', muscle: 'quads', gear: 'legext' },
    'Split Squat': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 90, start: 20, focus: 'Legs', muscle: 'quads', gear: 'dumbbells|kettlebells' },
    'Step-Up': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 90, start: 20, focus: 'Legs', muscle: 'quads', gear: 'dumbbells flatbench|adjbench' },
    'Stiff-Leg Deadlift': { equip: 'barbell', range: [6, 10], inc: 10, step: 5, rest: 150, start: 95, focus: 'Legs', muscle: 'hamstrings', gear: 'barbell plates' },
    'Dumbbell Romanian Deadlift': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 120, start: 35, focus: 'Legs', muscle: 'hamstrings', gear: 'dumbbells|kettlebells' },
    'Single-Leg Romanian Deadlift': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 90, start: 25, focus: 'Legs', muscle: 'hamstrings', gear: 'dumbbells|kettlebells' },
    'Lying Leg Curl': { equip: 'machine', range: [10, 15], inc: 10, step: 5, rest: 90, start: 50, focus: 'Legs', muscle: 'hamstrings', gear: 'legcurl' },
    'Single-Leg Leg Curl': { equip: 'machine', range: [10, 15], inc: 5, step: 5, rest: 60, start: 25, focus: 'Legs', muscle: 'hamstrings', gear: 'legcurl' },
    'Reverse Lunge': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 90, start: 25, focus: 'Legs', muscle: 'glutes', gear: 'dumbbells|kettlebells' },
    'Lateral Lunge': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 75, start: 15, focus: 'Legs', muscle: 'glutes', gear: 'dumbbells|kettlebells' },
    'Single-Leg Hip Thrust': { equip: 'bodyweight', range: [10, 15], inc: 5, step: 5, rest: 60, start: 0, focus: 'Legs', muscle: 'glutes', gear: 'flatbench|adjbench' },
    'Dumbbell Hip Thrust': { equip: 'dumbbell', range: [10, 15], inc: 5, step: 5, rest: 75, start: 40, focus: 'Legs', muscle: 'glutes', gear: 'dumbbells flatbench|adjbench' },
    'Single-Leg Glute Bridge': { equip: 'bodyweight', range: [10, 15], inc: 5, step: 5, rest: 60, start: 0, focus: 'Legs', muscle: 'glutes', gear: '' },
    'Seated Calf Raise': { equip: 'dumbbell', range: [12, 20], inc: 5, step: 5, rest: 60, start: 45, focus: 'Legs', muscle: 'calves', gear: 'dumbbells|plates flatbench|adjbench' },
    'Single-Leg Calf Raise': { equip: 'bodyweight', range: [10, 20], inc: 5, step: 5, rest: 60, start: 0, focus: 'Legs', muscle: 'calves', gear: '' },
    'Dumbbell Shoulder Press': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 90, start: 25, focus: 'Push', muscle: 'shoulders', gear: 'dumbbells' },
    'Cable Fly': { equip: 'cable', range: [12, 15], inc: 5, step: 5, rest: 60, start: 20, focus: 'Push', muscle: 'chest', gear: 'cable' },
    'Skull Crusher': { equip: 'barbell', range: [8, 12], inc: 5, step: 5, rest: 75, start: 45, focus: 'Push', muscle: 'triceps', gear: 'ezbar|barbell flatbench|adjbench' },
    'Machine Chest Press': { equip: 'machine', range: [8, 12], inc: 10, step: 5, rest: 90, start: 70, focus: 'Push', muscle: 'chest', gear: 'chestpress' },
    'Barbell Bench Press': { equip: 'barbell', range: [5, 8], inc: 5, step: 5, rest: 150, start: 95, focus: 'Push', muscle: 'chest', gear: 'barbell plates flatbench|adjbench' },
    'Dumbbell Bench Press': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 120, start: 35, focus: 'Push', muscle: 'chest', gear: 'dumbbells flatbench|adjbench' },
    'Overhead Press': { equip: 'barbell', range: [5, 8], inc: 5, step: 5, rest: 150, start: 55, focus: 'Push', muscle: 'shoulders', gear: 'barbell plates' },
    'Incline Dumbbell Press': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 120, start: 30, focus: 'Push', muscle: 'chest', gear: 'dumbbells adjbench' },
    'Lateral Raise': { equip: 'dumbbell', range: [12, 20], inc: 5, step: 5, rest: 60, start: 10, focus: 'Push', muscle: 'shoulders', gear: 'dumbbells|bands' },
    'Tricep Pushdown': { equip: 'cable', range: [10, 15], inc: 5, step: 5, rest: 60, start: 30, focus: 'Push', muscle: 'triceps', gear: 'cable|bands' },
    'Push-Up': { equip: 'bodyweight', range: [8, 20], inc: 5, step: 5, rest: 75, start: 0, focus: 'Push', muscle: 'chest', gear: '' },
    'Pike Push-Up': { equip: 'bodyweight', range: [6, 12], inc: 5, step: 5, rest: 90, start: 0, focus: 'Push', muscle: 'shoulders', gear: '' },
    'Dip': { equip: 'bodyweight', range: [6, 12], inc: 5, step: 5, rest: 120, start: 0, focus: 'Push', muscle: 'triceps', gear: 'dip|rings|parallettes' },
    'Incline Barbell Bench Press': { equip: 'barbell', range: [6, 10], inc: 5, step: 5, rest: 150, start: 85, focus: 'Push', muscle: 'chest', gear: 'barbell plates adjbench' },
    'Decline Barbell Bench Press': { equip: 'barbell', range: [6, 10], inc: 5, step: 5, rest: 150, start: 95, focus: 'Push', muscle: 'chest', gear: 'barbell plates adjbench' },
    'Close-Grip Bench Press': { equip: 'barbell', range: [6, 10], inc: 5, step: 5, rest: 120, start: 85, focus: 'Push', muscle: 'triceps', gear: 'barbell plates flatbench|adjbench' },
    'Decline Dumbbell Press': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 120, start: 35, focus: 'Push', muscle: 'chest', gear: 'dumbbells adjbench' },
    'Single-Arm Dumbbell Bench Press': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 90, start: 30, focus: 'Push', muscle: 'chest', gear: 'dumbbells flatbench|adjbench' },
    'Incline Machine Press': { equip: 'machine', range: [8, 12], inc: 10, step: 5, rest: 90, start: 60, focus: 'Push', muscle: 'chest', gear: 'chestpress' },
    'Single-Arm Machine Chest Press': { equip: 'machine', range: [10, 12], inc: 5, step: 5, rest: 75, start: 30, focus: 'Push', muscle: 'chest', gear: 'chestpress' },
    'High-to-Low Cable Fly': { equip: 'cable', range: [12, 15], inc: 5, step: 5, rest: 60, start: 20, focus: 'Push', muscle: 'chest', gear: 'cable' },
    'Low-to-High Cable Fly': { equip: 'cable', range: [12, 15], inc: 5, step: 5, rest: 60, start: 15, focus: 'Push', muscle: 'chest', gear: 'cable' },
    'Single-Arm Cable Fly': { equip: 'cable', range: [12, 15], inc: 5, step: 5, rest: 60, start: 10, focus: 'Push', muscle: 'chest', gear: 'cable' },
    'Dumbbell Fly': { equip: 'dumbbell', range: [10, 15], inc: 5, step: 5, rest: 75, start: 15, focus: 'Push', muscle: 'chest', gear: 'dumbbells flatbench|adjbench' },
    'Incline Dumbbell Fly': { equip: 'dumbbell', range: [10, 15], inc: 5, step: 5, rest: 75, start: 15, focus: 'Push', muscle: 'chest', gear: 'dumbbells adjbench' },
    'Pec Deck': { equip: 'machine', range: [10, 15], inc: 10, step: 5, rest: 60, start: 50, focus: 'Push', muscle: 'chest', gear: 'pecdeck' },
    'Incline Push-Up': { equip: 'bodyweight', range: [10, 20], inc: 5, step: 5, rest: 60, start: 0, focus: 'Push', muscle: 'chest', gear: '' },
    'Decline Push-Up': { equip: 'bodyweight', range: [8, 15], inc: 5, step: 5, rest: 75, start: 0, focus: 'Push', muscle: 'chest', gear: '' },
    'Diamond Push-Up': { equip: 'bodyweight', range: [8, 15], inc: 5, step: 5, rest: 75, start: 0, focus: 'Push', muscle: 'triceps', gear: '' },
    'Chest Dip': { equip: 'bodyweight', range: [6, 12], inc: 5, step: 5, rest: 120, start: 0, focus: 'Push', muscle: 'chest', gear: 'dip|rings' },
    'Bench Dip': { equip: 'bodyweight', range: [10, 15], inc: 5, step: 5, rest: 60, start: 0, focus: 'Push', muscle: 'triceps', gear: 'flatbench|adjbench' },
    'Push Press': { equip: 'barbell', range: [3, 6], inc: 5, step: 5, rest: 150, start: 65, focus: 'Push', muscle: 'shoulders', gear: 'barbell plates' },
    'Seated Dumbbell Shoulder Press': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 90, start: 25, focus: 'Push', muscle: 'shoulders', gear: 'dumbbells adjbench' },
    'Single-Arm Dumbbell Shoulder Press': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 75, start: 20, focus: 'Push', muscle: 'shoulders', gear: 'dumbbells|kettlebells' },
    'Arnold Press': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 90, start: 20, focus: 'Push', muscle: 'shoulders', gear: 'dumbbells' },
    'Landmine Press': { equip: 'barbell', range: [8, 12], inc: 5, step: 5, rest: 75, start: 25, focus: 'Push', muscle: 'shoulders', gear: 'barbell plates' },
    'Single-Arm Cable Lateral Raise': { equip: 'cable', range: [12, 20], inc: 5, step: 5, rest: 45, start: 5, focus: 'Push', muscle: 'shoulders', gear: 'cable' },
    'Front Raise': { equip: 'dumbbell', range: [10, 15], inc: 5, step: 5, rest: 60, start: 10, focus: 'Push', muscle: 'shoulders', gear: 'dumbbells|cable|plates' },
    'Rope Pushdown': { equip: 'cable', range: [10, 15], inc: 5, step: 5, rest: 60, start: 25, focus: 'Push', muscle: 'triceps', gear: 'cable' },
    'Single-Arm Cable Pushdown': { equip: 'cable', range: [12, 15], inc: 5, step: 5, rest: 45, start: 10, focus: 'Push', muscle: 'triceps', gear: 'cable' },
    'Overhead Cable Triceps Extension': { equip: 'cable', range: [10, 15], inc: 5, step: 5, rest: 60, start: 25, focus: 'Push', muscle: 'triceps', gear: 'cable' },
    'Dumbbell Overhead Triceps Extension': { equip: 'dumbbell', range: [10, 15], inc: 5, step: 5, rest: 60, start: 30, focus: 'Push', muscle: 'triceps', gear: 'dumbbells|kettlebells' },
    'Single-Arm Overhead Triceps Extension': { equip: 'dumbbell', range: [10, 15], inc: 5, step: 5, rest: 45, start: 10, focus: 'Push', muscle: 'triceps', gear: 'dumbbells' },
    'Dumbbell Skull Crusher': { equip: 'dumbbell', range: [10, 15], inc: 5, step: 5, rest: 60, start: 15, focus: 'Push', muscle: 'triceps', gear: 'dumbbells flatbench|adjbench' },
    'Barbell Row': { equip: 'barbell', range: [6, 10], inc: 5, step: 5, rest: 120, start: 75, focus: 'Pull', muscle: 'back', gear: 'barbell plates' },
    'Lat Pulldown': { equip: 'cable', range: [8, 12], inc: 5, step: 5, rest: 90, start: 70, focus: 'Pull', muscle: 'back', gear: 'pulldown|cable' },
    'Seated Row': { equip: 'cable', range: [8, 12], inc: 5, step: 5, rest: 90, start: 70, focus: 'Pull', muscle: 'back', gear: 'row|cable' },
    'Face Pull': { equip: 'cable', range: [12, 20], inc: 5, step: 5, rest: 60, start: 30, focus: 'Pull', muscle: 'rear delts', gear: 'cable|bands' },
    'Dumbbell Curl': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 60, start: 20, focus: 'Pull', muscle: 'biceps', gear: 'dumbbells' },
    'Hammer Curl': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 60, start: 20, focus: 'Pull', muscle: 'biceps', gear: 'dumbbells' },
    'Rear Delt Fly': { equip: 'dumbbell', range: [12, 20], inc: 5, step: 5, rest: 60, start: 10, focus: 'Pull', muscle: 'rear delts', gear: 'dumbbells' },
    'Chest-Supported Row': { equip: 'machine', range: [8, 12], inc: 10, step: 5, rest: 90, start: 70, focus: 'Pull', muscle: 'back', gear: 'row' },
    'Pull-Up': { equip: 'bodyweight', range: [5, 10], inc: 5, step: 5, rest: 120, start: 0, focus: 'Pull', muscle: 'back', gear: 'pullup|rings' },
    'Chin-Up': { equip: 'bodyweight', range: [5, 10], inc: 5, step: 5, rest: 120, start: 0, focus: 'Pull', muscle: 'back', gear: 'pullup|rings' },
    'Deadlift': { equip: 'barbell', range: [3, 6], inc: 10, step: 5, rest: 180, start: 135, focus: 'Pull', muscle: 'back', gear: 'barbell plates' },
    'Rack Pull': { equip: 'barbell', range: [4, 6], inc: 10, step: 5, rest: 150, start: 135, focus: 'Pull', muscle: 'back', gear: 'barbell plates rack' },
    'T-Bar Row': { equip: 'barbell', range: [6, 10], inc: 10, step: 5, rest: 120, start: 45, focus: 'Pull', muscle: 'back', gear: 'barbell plates' },
    'Pendlay Row': { equip: 'barbell', range: [5, 8], inc: 5, step: 5, rest: 120, start: 75, focus: 'Pull', muscle: 'back', gear: 'barbell plates' },
    'Single-Arm Dumbbell Row': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 75, start: 35, focus: 'Pull', muscle: 'back', gear: 'dumbbells|kettlebells' },
    'Close-Grip Pulldown': { equip: 'cable', range: [8, 12], inc: 5, step: 5, rest: 90, start: 70, focus: 'Pull', muscle: 'back', gear: 'pulldown|cable' },
    'Straight-Arm Pulldown': { equip: 'cable', range: [12, 15], inc: 5, step: 5, rest: 60, start: 30, focus: 'Pull', muscle: 'back', gear: 'cable|bands' },
    'Inverted Row': { equip: 'bodyweight', range: [8, 15], inc: 5, step: 5, rest: 75, start: 0, focus: 'Pull', muscle: 'back', gear: 'rack|smith|rings' },
    'Reverse Pec Deck': { equip: 'machine', range: [12, 20], inc: 10, step: 5, rest: 60, start: 40, focus: 'Pull', muscle: 'rear delts', gear: 'pecdeck' },
    'Barbell Curl': { equip: 'barbell', range: [8, 12], inc: 5, step: 5, rest: 75, start: 45, focus: 'Pull', muscle: 'biceps', gear: 'barbell|ezbar' },
    'Preacher Curl': { equip: 'machine', range: [8, 12], inc: 5, step: 5, rest: 60, start: 40, focus: 'Pull', muscle: 'biceps', gear: 'preacher ezbar|barbell|dumbbells' },
    'Cable Curl': { equip: 'cable', range: [10, 15], inc: 5, step: 5, rest: 60, start: 30, focus: 'Pull', muscle: 'biceps', gear: 'cable' },
    'Band Curl': { equip: 'bodyweight', range: [12, 20], inc: 5, step: 5, rest: 60, start: 0, focus: 'Pull', muscle: 'biceps', gear: 'bands' },
    'Incline Dumbbell Curl': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 60, start: 15, focus: 'Pull', muscle: 'biceps', gear: 'dumbbells adjbench' },
    'Dumbbell Shrug': { equip: 'dumbbell', range: [10, 15], inc: 5, step: 5, rest: 60, start: 40, focus: 'Pull', muscle: 'traps', gear: 'dumbbells' },
    'Barbell Shrug': { equip: 'barbell', range: [10, 15], inc: 10, step: 5, rest: 75, start: 95, focus: 'Pull', muscle: 'traps', gear: 'barbell plates' },
    'Trap Bar Shrug': { equip: 'barbell', range: [10, 15], inc: 10, step: 5, rest: 75, start: 95, focus: 'Pull', muscle: 'traps', gear: 'trapbar plates' },
    'Sumo Deadlift': { equip: 'barbell', range: [3, 6], inc: 10, step: 5, rest: 180, start: 135, focus: 'Pull', muscle: 'back', gear: 'barbell plates' },
    'Trap Bar Deadlift': { equip: 'barbell', range: [3, 6], inc: 10, step: 5, rest: 180, start: 135, focus: 'Pull', muscle: 'back', gear: 'trapbar plates' },
    'Deficit Deadlift': { equip: 'barbell', range: [3, 6], inc: 10, step: 5, rest: 180, start: 115, focus: 'Pull', muscle: 'back', gear: 'barbell plates' },
    'Underhand Barbell Row': { equip: 'barbell', range: [6, 10], inc: 5, step: 5, rest: 120, start: 75, focus: 'Pull', muscle: 'back', gear: 'barbell plates' },
    'Bent-Over Dumbbell Row': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 90, start: 30, focus: 'Pull', muscle: 'back', gear: 'dumbbells' },
    'Chest-Supported Dumbbell Row': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 90, start: 30, focus: 'Pull', muscle: 'back', gear: 'dumbbells adjbench' },
    'Single-Arm Chest-Supported Row': { equip: 'machine', range: [8, 12], inc: 5, step: 5, rest: 75, start: 35, focus: 'Pull', muscle: 'back', gear: 'row' },
    'Single-Arm Cable Row': { equip: 'cable', range: [8, 12], inc: 5, step: 5, rest: 75, start: 35, focus: 'Pull', muscle: 'back', gear: 'cable' },
    'Wide-Grip Seated Row': { equip: 'cable', range: [8, 12], inc: 5, step: 5, rest: 90, start: 60, focus: 'Pull', muscle: 'back', gear: 'row|cable' },
    'Single-Arm Lat Pulldown': { equip: 'cable', range: [10, 12], inc: 5, step: 5, rest: 75, start: 35, focus: 'Pull', muscle: 'back', gear: 'cable|pulldown' },
    'Underhand Lat Pulldown': { equip: 'cable', range: [8, 12], inc: 5, step: 5, rest: 90, start: 70, focus: 'Pull', muscle: 'back', gear: 'pulldown|cable' },
    'Wide-Grip Pull-Up': { equip: 'bodyweight', range: [5, 10], inc: 5, step: 5, rest: 120, start: 0, focus: 'Pull', muscle: 'back', gear: 'pullup' },
    'Neutral-Grip Pull-Up': { equip: 'bodyweight', range: [5, 10], inc: 5, step: 5, rest: 120, start: 0, focus: 'Pull', muscle: 'back', gear: 'pullup' },
    'Band-Assisted Pull-Up': { equip: 'bodyweight', range: [5, 10], inc: 5, step: 5, rest: 90, start: 0, focus: 'Pull', muscle: 'back', gear: 'pullup bands' },
    'Dumbbell Pullover': { equip: 'dumbbell', range: [10, 15], inc: 5, step: 5, rest: 75, start: 30, focus: 'Pull', muscle: 'back', gear: 'dumbbells flatbench|adjbench' },
    'Cable Rear Delt Fly': { equip: 'cable', range: [12, 20], inc: 5, step: 5, rest: 60, start: 10, focus: 'Pull', muscle: 'rear delts', gear: 'cable' },
    'Single-Arm Cable Rear Delt Fly': { equip: 'cable', range: [12, 20], inc: 5, step: 5, rest: 60, start: 5, focus: 'Pull', muscle: 'rear delts', gear: 'cable' },
    'Incline Rear Delt Fly': { equip: 'dumbbell', range: [12, 20], inc: 5, step: 5, rest: 60, start: 10, focus: 'Pull', muscle: 'rear delts', gear: 'dumbbells adjbench' },
    'Alternating Dumbbell Curl': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 60, start: 20, focus: 'Pull', muscle: 'biceps', gear: 'dumbbells' },
    'Concentration Curl': { equip: 'dumbbell', range: [10, 15], inc: 5, step: 5, rest: 60, start: 15, focus: 'Pull', muscle: 'biceps', gear: 'dumbbells flatbench|adjbench' },
    'Cross-Body Hammer Curl': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 60, start: 20, focus: 'Pull', muscle: 'biceps', gear: 'dumbbells' },
    'Rope Hammer Curl': { equip: 'cable', range: [10, 15], inc: 5, step: 5, rest: 60, start: 30, focus: 'Pull', muscle: 'biceps', gear: 'cable' },
    'EZ-Bar Curl': { equip: 'barbell', range: [8, 12], inc: 5, step: 5, rest: 75, start: 40, focus: 'Pull', muscle: 'biceps', gear: 'ezbar' },
    'Reverse Curl': { equip: 'barbell', range: [10, 15], inc: 5, step: 5, rest: 60, start: 30, focus: 'Pull', muscle: 'biceps', gear: 'ezbar|barbell' },
    'Single-Arm Preacher Curl': { equip: 'dumbbell', range: [8, 12], inc: 5, step: 5, rest: 60, start: 15, focus: 'Pull', muscle: 'biceps', gear: 'preacher dumbbells' },
    'Single-Arm Cable Curl': { equip: 'cable', range: [10, 15], inc: 5, step: 5, rest: 60, start: 15, focus: 'Pull', muscle: 'biceps', gear: 'cable' },
    'Bayesian Cable Curl': { equip: 'cable', range: [10, 15], inc: 5, step: 5, rest: 60, start: 15, focus: 'Pull', muscle: 'biceps', gear: 'cable' },
    'Spider Curl': { equip: 'dumbbell', range: [10, 15], inc: 5, step: 5, rest: 60, start: 15, focus: 'Pull', muscle: 'biceps', gear: 'dumbbells|ezbar adjbench' },
  };

  // Muscles each split day has to cover; recommendations fill any gap the routine leaves.
  const DAY_MUSCLES = {
    Push: ['chest', 'shoulders', 'triceps'],
    Pull: ['back', 'biceps', 'rear delts'],
    Legs: ['quads', 'hamstrings', 'glutes', 'calves'],
    Upper: ['chest', 'back', 'shoulders', 'biceps', 'triceps'],
    Lower: ['quads', 'hamstrings', 'glutes', 'calves'],
    Full: ['quads', 'chest', 'back', 'hamstrings', 'shoulders'],
    Chest: ['chest', 'triceps'],
    Back: ['back', 'rear delts', 'traps'],
    Shoulders: ['shoulders', 'rear delts', 'traps'],
    Arms: ['biceps', 'triceps'],
  };
  // Push, Pull and Legs match on the library's focus; the other day types match on muscle.
  const onDayType = (name, day) => (['Push', 'Pull', 'Legs'].includes(day)
    ? LIBRARY[name].focus === day : DAY_MUSCLES[day]?.includes(LIBRARY[name].muscle));

  // Monday-first weekly split.
  const SPLIT = {
    name: 'Push / Pull / Legs',
    days: ['Push', 'Pull', 'Legs', 'Push', 'Pull', 'Rest', 'Legs'],
    routines: {
      Push: ['Barbell Bench Press', 'Overhead Press', 'Incline Dumbbell Press', 'Lateral Raise', 'Tricep Pushdown'],
      Pull: ['Pull-Up', 'Barbell Row', 'Lat Pulldown', 'Seated Row', 'Face Pull', 'Dumbbell Curl'],
      Legs: ['Back Squat', 'Romanian Deadlift', 'Leg Press', 'Leg Curl', 'Walking Lunge'],
    },
  };

  const muscleGuess = [[/leg curl|romanian|hamstring|deadlift/i, 'hamstrings'], [/calf/i, 'calves'], [/glute|hip thrust/i, 'glutes'],
    [/squat|leg|lunge|quad/i, 'quads'], [/tricep|pushdown|skull|dip/i, 'triceps'], [/curl/i, 'biceps'], [/rear delt|face pull/i, 'rear delts'],
    [/shrug/i, 'traps'], [/shoulder|overhead|lateral|press.*log|log press/i, 'shoulders'], [/bench|chest|fly|push-?up/i, 'chest'],
    [/row|pull|chin|lat/i, 'back'], [/plank|crunch|sit-?up|core|\bab\b/i, 'core']];
  const muscleOf = (name) => LIBRARY[name]?.muscle || muscleGuess.find(([re]) => re.test(name))?.[1] || null;
  // Older logs only have a free-text title, so fall back to what was mostly trained.
  function dayTypeFor(title, exercises) {
    const t = String(title || '').trim();
    const named = Object.keys(RECOVERY_FOCUS).find((d) => new RegExp(`^${d}\\b`, 'i').test(t));
    if (named) return named;
    const n = { Push: 0, Pull: 0, Legs: 0 };
    Object.keys(exercises).forEach((name) => {
      const m = muscleOf(name);
      if (!m || m === 'core') return;
      n[['back', 'traps', 'biceps', 'rear delts'].includes(m) ? 'Pull' : ['chest', 'shoulders', 'triceps'].includes(m) ? 'Push' : 'Legs'] += 1;
    });
    return Object.keys(n).sort((a, b) => n[b] - n[a])[0];
  }

  // Logged sessions from the account, newest first. Sets are [weight in lb, reps].
  const HISTORY = [];
  function loadHistory() {
    HISTORY.splice(0, HISTORY.length, ...APP_DATA.history(dayTypeFor));
  }

  // The week follows the Training tab: the split's day types laid over the chosen days (Mon = 0),
  // plus the extra leg day if the coach's adjustment was added.
  const SPLIT_PATTERNS = {
    ppl: ['Push', 'Pull', 'Legs'], ul: ['Upper', 'Lower'], full: ['Full'],
    bro: ['Chest', 'Back', 'Legs', 'Shoulders', 'Arms'], sbd: ['Legs', 'Push', 'Pull'], events: ['Legs', 'Push', 'Pull'],
  };
  const SESSION_EXERCISES = { 30: 4, 45: 5, 60: 6, 90: 8 };
  const legDayType = () => (SPLIT_PATTERNS[PREFS.split]?.includes('Lower') ? 'Lower' : 'Legs');
  function weekFor(extra = PREFS.extraDay) {
    const pattern = SPLIT_PATTERNS[PREFS.split] || SPLIT_PATTERNS.ppl;
    const days = Array(7).fill('Rest');
    [...PREFS.days].sort((a, b) => a - b).forEach((d, i) => { days[d] = pattern[i % pattern.length]; });
    if (extra !== null && days[extra] === 'Rest') days[extra] = legDayType();
    return days;
  }
  function buildSplit() {
    const pattern = SPLIT_PATTERNS[PREFS.split] || SPLIT_PATTERNS.ppl;
    SPLIT.name = choiceLabel('split');
    SPLIT.days = weekFor();
    SPLIT.types = [...new Set([...pattern, ...SPLIT.days.filter((d) => d !== 'Rest')])];
  }
  // A free day for the extra leg session: not next to another leg day if possible.
  function freeLegDay() {
    const days = weekFor(null);
    const legs = (i) => ['Legs', 'Lower', 'Full'].includes(days[(i + 7) % 7]);
    const free = days.map((d, i) => i).filter((i) => days[i] === 'Rest');
    return free.find((i) => !legs(i - 1) && !legs(i + 1)) ?? free[0] ?? null;
  }

  // ---------- Live workout: guessing algorithm ----------
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MON_FIRST = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const roundTo = (w, step) => Math.max(0, Math.round(w / step) * step);

  // Weights are stored in lb; kg users see and step in kg plate jumps.
  const isKg = () => PREFS.units === 'kg';
  const kgStep = (lib) => (lib.step >= 10 ? 5 : 2.5);
  const stepLb = (lib) => (isKg() ? kgStep(lib) * LB_PER_KG : lib.step);
  const incLb = (lib) => (isKg() ? Math.max(kgStep(lib), roundTo(lib.inc / LB_PER_KG, kgStep(lib))) * LB_PER_KG : lib.inc);
  const snapW = (lb, lib) => (isKg() ? roundTo(lb / LB_PER_KG, kgStep(lib)) * LB_PER_KG : lb);
  const dispW = (lb, lib) => (isKg() ? roundTo(lb / LB_PER_KG, lib ? kgStep(lib) : 0.5) : Math.round(lb * 10) / 10);
  const fmtW = (lb, lib) => `${dispW(lb, lib)} ${PREFS.units}`;
  const unitFor = (lib) => PREFS.units + ({ dumbbell: ' each', bodyweight: ' added' }[lib.equip] || '');

  // Today's split day; on rest days, the day type trained longest ago.
  const RECOVERY_FOCUS = {
    Push: { muscles: 'chest, shoulders and triceps', stretch: 'Chest, shoulder and triceps stretches' },
    Pull: { muscles: 'back and biceps', stretch: 'Lat, biceps and rear-delt stretches' },
    Legs: { muscles: 'quads, hamstrings and glutes', stretch: 'Quad, hamstring and hip stretches' },
    Upper: { muscles: 'chest, back and arms', stretch: 'Chest, lat and shoulder stretches' },
    Lower: { muscles: 'quads, hamstrings and glutes', stretch: 'Quad, hamstring and hip stretches' },
    Full: { muscles: 'whole body', stretch: 'A full-body stretch flow' },
    Chest: { muscles: 'chest and triceps', stretch: 'Chest and triceps stretches' },
    Back: { muscles: 'back and traps', stretch: 'Lat and upper-back stretches' },
    Shoulders: { muscles: 'shoulders and traps', stretch: 'Shoulder and neck stretches' },
    Arms: { muscles: 'biceps and triceps', stretch: 'Biceps, triceps and forearm stretches' },
  };

  // Built from the session just finished: what was trained, how much, and when that day comes back.
  function recoveryPlan(day, sets, date = new Date()) {
    const focus = RECOVERY_FOCUS[day] || RECOVERY_FOCUS.Push;
    const protein = sets >= 15 ? 170 : 150;
    let next = null;
    for (let i = 1; i <= 7 && !next; i++) {
      const d = new Date(date);
      d.setDate(d.getDate() + i);
      const planned = SPLIT.days[(d.getDay() + 6) % 7];
      if (planned !== 'Rest') next = { day: planned, when: i === 1 ? 'tomorrow' : WEEKDAYS[d.getDay()] };
    }
    return {
      day,
      sets,
      protein,
      next,
      muscles: focus.muscles,
      sub: `Stretch your ${focus.muscles}, get ${protein} g protein and 8 h of sleep`,
    };
  }
  let recovery = null;
  // Today's skip or finish, kept for the rest of the day across reloads.
  const todayState = { skipped: null, done: null };

  function setDone(plan) {
    recovery = plan;
    todayState.done = plan ? { day: plan.day, sets: plan.sets } : null;
    saveStore();
    const row = $('.today-row');
    row.classList.remove('is-skipped');
    row.classList.toggle('is-done', !!plan);
    if (!plan) return;
    $('#recovery-title').textContent = '2. Recovery';
    $('#recovery-sub').textContent = plan.sub;
    $('#rec-title').textContent = `Recover from today’s ${plan.day} session`;
    $('#rec-kicker').textContent = `Made for your ${plan.sets} set${plan.sets === 1 ? '' : 's'} today · 3 min read`;
    const metric = (label, value, unit, note) => `<section class="card metric"><h3 class="metric-label">${label}</h3>
      <div class="metric-value">${value}<small>${unit}</small></div><span class="metric-sub">${note}</span></section>`;
    $('#rec-plan').innerHTML = [
      metric('Stretch', 10, 'min', `Your ${plan.muscles}`),
      metric('Protein', plan.protein, 'g', '40 g within 2 hours'),
      metric('Water', 3, 'L', 'Plus electrolytes'),
      metric('Sleep', 8, 'h', 'Tonight'),
    ].join('');
    $('#rec-next').textContent = `Next up is ${plan.next ? `${plan.next.day} ${plan.next.when}` : 'whenever you feel ready'}. If you’re still sore by then, Strongman AI will hold your loads steady instead of pushing you into a bad week.`;
  }

  function guessDay(date = new Date()) {
    if (settings.flexible) {
      const last = HISTORY.find((h) => SPLIT.types.includes(h.day))?.day;
      const day = SPLIT.types[(SPLIT.types.indexOf(last) + 1) % SPLIT.types.length];
      return { day, why: last ? `Next in your rotation after ${last}` : `First day of your ${SPLIT.name} rotation` };
    }
    const planned = SPLIT.days[(date.getDay() + 6) % 7];
    if (planned !== 'Rest') {
      return { day: planned, why: `${WEEKDAYS[date.getDay()]} is ${planned} day on your ${SPLIT.name} split` };
    }
    const lastTrained = (day) => {
      const s = HISTORY.find((h) => h.day === day);
      return s ? parseDay(s.date).getTime() : 0;
    };
    const day = [...SPLIT.types].sort((a, b) => lastTrained(a) - lastTrained(b))[0];
    return { day, why: `Rest day on your split · ${day} is the longest since you trained it` };
  }

  const hasGear = (name) => {
    const have = EQUIP[PREFS.location];
    return LIBRARY[name].gear.split(' ').filter(Boolean).every((g) => g.split('|').some((id) => have.has(id)));
  };
  // Movements that load each joint the user flagged in Training › Advanced › Limitations.
  const LIMITS = {
    lowback: /deadlift|good morning|barbell row|back squat|pendlay|t-bar/i,
    knees: /squat|lunge|leg extension|step-up|jump/i,
    shoulders: /overhead|military|push press|upright|dip|behind/i,
    elbows: /skull|french|close-grip|overhead tricep/i,
    wrists: /front squat|wrist|clean|snatch/i,
    hips: /hip thrust|sumo|lunge|split squat/i,
    neck: /shrug|neck/i,
  };
  const limited = (name) => PREFS.limits.some((k) => LIMITS[k]?.test(name));
  const usable = (name) => hasGear(name) && !limited(name);
  const isPriority = (muscle) => PREFS.priority.some((p) => p === muscle
    || (p === 'arms' && (muscle === 'biceps' || muscle === 'triceps'))
    || (p === 'shoulders' && muscle === 'rear delts'));
  const allFor = (day) => Object.keys(LIBRARY)
    .filter((n) => onDayType(n, day) && usable(n))
    .sort((a, b) => a.localeCompare(b));
  const normName = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  const NEAR_MUSCLES = {
    shoulders: ['rear delts', 'traps'], 'rear delts': ['shoulders', 'back'], traps: ['shoulders', 'back'],
    back: ['rear delts', 'traps'], chest: ['triceps', 'shoulders'], triceps: ['chest'], biceps: ['back'],
    quads: ['glutes'], glutes: ['hamstrings', 'quads'], hamstrings: ['glutes'], calves: [],
  };

  // Best guess at what a search meant within one day: shared words count most, then training
  // the same or a neighbouring muscle as the matches, then shared letter pairs. Returns null
  // when nothing is close enough to suggest.
  function closestOnDay(q, day, muscles = []) {
    const near = new Set(muscles.flatMap((m) => [m, ...NEAR_MUSCLES[m]]));
    const pairs = (s) => Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2));
    const qn = normName(q), qWords = qn.split(' '), qPairs = pairs(qn.replace(/ /g, ''));
    let best = null, bestScore = 0;
    allFor(day).forEach((n) => {
      const nn = normName(n), nWords = nn.split(' '), left = pairs(nn.replace(/ /g, ''));
      const total = left.length + qPairs.length;
      const shared = qWords.filter((w) => nWords.some((x) => x.startsWith(w))).length;
      let common = 0;
      qPairs.forEach((p) => {
        const k = left.indexOf(p);
        if (k >= 0) { common++; left.splice(k, 1); }
      });
      const text = shared + (total ? (2 * common) / total : 0);
      const score = text + (near.has(LIBRARY[n].muscle) ? 1 : 0);
      if (text >= 0.4 && score > bestScore) { best = n; bestScore = score; }
    });
    return best;
  }

  // The split's routine minus anything the equipment rules out. Each dropped exercise is swapped
  // for one that trains the same muscle, then any day muscle still untouched gets one too.
  // The split's routine minus anything the equipment or limitations rule out. Each dropped exercise
  // is swapped for one that trains the same muscle, any day muscle still untouched gets one too,
  // then priority muscles move to the front and the list fits the session length.
  function recommendedFor(day) {
    const routine = SPLIT.routines[day] || [];
    const list = routine.filter(usable);
    const logged = (n) => HISTORY.some((h) => h.exercises[n]);
    const pool = allFor(day).sort((a, b) => isPriority(LIBRARY[b].muscle) - isPriority(LIBRARY[a].muscle)
      || logged(b) - logged(a) || !!LIBRARY[b].gear - !!LIBRARY[a].gear);
    const add = (muscle) => {
      const n = pool.find((x) => LIBRARY[x].muscle === muscle && !list.includes(x));
      if (n) list.push(n);
    };
    routine.filter((n) => !usable(n)).forEach((n) => add(LIBRARY[n].muscle));
    DAY_MUSCLES[day].forEach((m) => {
      if (!list.some((n) => LIBRARY[n].muscle === m)) add(m);
    });
    const max = SESSION_EXERCISES[PREFS.length] || 5;
    DAY_MUSCLES[day].filter(isPriority).forEach(add);
    pool.forEach((n) => { if (list.length < max && !list.includes(n)) list.push(n); });
    const first = (n) => (isPriority(LIBRARY[n].muscle) ? 0 : 1);
    return list.sort((a, b) => first(a) - first(b)).slice(0, max);
  }

  // Barbell lifts use the Training tab's rep range; other lifts keep their own, moved toward it.
  function repRange(lib) {
    const [lo, hi] = lib.range;
    if (lib.equip === 'barbell') return [PREFS.repLo, PREFS.repHi];
    const a = Math.max(lo, PREFS.repLo), b = Math.min(hi, PREFS.repHi);
    if (a <= b) return [a, b];
    return PREFS.repHi < lo ? [lo, lo + 2] : [hi, hi + 3];
  }
  // Same effort at a different rep count (Epley).
  const atReps = (w, from, to) => (w * (1 + from / 30)) / (1 + to / 30);
  const setsFor = (lib) => Math.min(6, Number(PREFS.sets) + (isPriority(lib.muscle) ? 1 : 0));

  // Double progression from the last two sessions; a starting guess from experience otherwise.
  function predictLoad(name) {
    const lib = LIBRARY[name];
    const [lo, hi] = repRange(lib);
    const sets = setsFor(lib);
    const sessions = HISTORY.filter((h) => h.exercises[name]);
    if (!sessions.length) {
      const base = atReps(lib.start, lib.range[0] + 2, Math.min(hi, lo + 2));
      return {
        weight: roundTo(base * EXPERIENCE_SCALE[PREFS.experience] * INTENSITY_SCALE[PREFS.intensity], lib.step),
        reps: Math.min(hi, lo + 2),
        sets,
        why: 'First time logging this · starting guess for your level, dial it in',
      };
    }
    const last = sessions[0].exercises[name];
    const top = Math.max(...last.map(([w]) => w));
    const working = last.filter(([w]) => w === top).map(([, r]) => r);
    const minReps = Math.min(...working);
    const repList = working.join(', ');
    if (minReps > hi + 2 || Math.max(...working) < lo - 2) {
      const reps = Math.min(hi, lo + 1);
      const weight = roundTo(atReps(top, minReps, reps), lib.step);
      return { weight, reps, sets, why: `New ${lo}–${hi} rep range · ${fmtW(top, lib)} × ${minReps} last time is about ${fmtW(weight, lib)} × ${reps}` };
    }
    if (working.every((r) => r >= hi)) {
      return { weight: top + incLb(lib), reps: lo + 1, sets, why: `Hit ${hi} reps on every set last time (${repList}) → +${fmtW(incLb(lib), lib)}` };
    }
    const prev = sessions[1]?.exercises[name];
    const prevMissed = prev && Math.max(...prev.map(([w]) => w)) === top && Math.min(...prev.map(([, r]) => r)) < lo;
    if (minReps < lo && prevMissed) {
      return { weight: roundTo(top * 0.9, lib.step), reps: lo + 1, sets, why: `Under ${lo} reps two sessions in a row → 10% lighter to rebuild` };
    }
    const reps = clamp(minReps + 1, lo, hi);
    return { weight: top, reps, sets, why: `Same weight as last time (${repList}) · aim for ${reps} reps` };
  }

  // Adjusts the next set from the one just logged.
  function nextSetAfter(ex, set) {
    const target = ex.next.reps;
    const [lo, hi] = repRange(ex.lib);
    const step = stepLb(ex.lib);
    if (set.reps >= target + 2 && set.reps >= hi) {
      return { weight: set.weight + step, reps: target, why: `${set.reps} reps looked easy → +${fmtW(step, ex.lib)}` };
    }
    if (set.reps <= target - 2 || set.reps < lo) {
      return { weight: Math.max(0, set.weight - step), reps: target, why: `Short of ${target} reps → −${fmtW(step, ex.lib)} to stay in range` };
    }
    return { weight: set.weight, reps: target, why: `Repeat ${fmtW(set.weight, ex.lib)} · aim for ${target} reps` };
  }

  function makeExercise(name) {
    const lib = LIBRARY[name];
    const pred = predictLoad(name);
    return { name, lib, target: pred.sets, sets: [], next: { weight: pred.weight, reps: pred.reps, why: pred.why } };
  }

  // ---------- Live workout: state ----------
  const coverEl = $('#workout');
  const woLive = $('.wo-live', coverEl);
  const woDone = $('.wo-done', coverEl);
  const liveBar = $('.live-bar');
  let wo = null;
  let coverY = 0, coverSpring, clockTimer, advanceTimer, undoTimer, morphTimer;

  const workoutOpen = () => !!wo?.open;
  const curEx = () => wo.exercises[wo.cur];
  const fmtTime = (sec) => {
    sec = Math.max(0, Math.round(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  };
  const routine = () => recommendedFor(wo.day);
  const exFor = (name) => wo.exercises.find((e) => e.name === name);
  const isDone = (name) => !!exFor(name)?.finished;
  const totalPlanned = () => wo.exercises.reduce((n, e) => n + Math.max(e.target, e.sets.length), 0)
    + routine().filter((n) => !exFor(n)).reduce((n, name) => n + predictLoad(name).sets, 0);
  const totalLogged = () => wo.exercises.reduce((n, e) => n + e.sets.length, 0);
  const allDone = () => routine().every(isDone);

  sheetBackdropFor = () => (workoutOpen() ? coverEl : appContent);

  // Opens the picker only — clock and startedAt begin on the first exercise pick.
  function startWorkout() {
    clearInterval(clockTimer);
    wo = {
      day: guessDay().day,
      startedAt: null,
      exercises: [],
      cur: -1,
      weight: 0,
      reps: 0,
      undo: null,
      open: false,
      hinted: false,
    };
    woLive.hidden = false;
    woDone.hidden = true;
    showPicker(false);
  }

  function beginWorkout() {
    if (!wo || wo.startedAt) return;
    wo.startedAt = Date.now();
    clockTimer = setInterval(tickWorkout, 1000);
    tickWorkout();
  }

  const workoutBegun = () => wo && (wo.cur >= 0 || totalLogged() > 0);

  function loadValues() {
    const ex = curEx();
    wo.weight = snapW(ex.next.weight, ex.lib);
    wo.reps = ex.next.reps;
    saveStore();
  }

  // Phones close background tabs, so a workout in progress is saved after every set and picked up again.
  savers.live = () => (wo && !wo.ended && totalLogged()
    ? { day: wo.day, startedAt: wo.startedAt, exercises: wo.exercises.map(({ lib, ...ex }) => ex) } : null);
  function restoreWorkout(live) {
    if (!live || Date.now() - live.startedAt > 12 * 3600000) return;
    startWorkout();
    wo.day = live.day;
    wo.startedAt = live.startedAt;
    wo.exercises = live.exercises.filter((ex) => LIBRARY[ex.name]).map((ex) => ({ ...ex, lib: LIBRARY[ex.name] }));
    clockTimer = setInterval(tickWorkout, 1000);
    showPicker(false);
    coverEl.inert = true;
    liveBar.hidden = false;
    updateLiveBar();
  }

  // ---------- Live workout: presentation ----------
  function setCover(y) {
    coverY = y;
    coverEl.style.transform = y ? `translate3d(0, ${y}px, 0)` : '';
  }

  function animateCover(to, velocity = 0, done) {
    coverSpring?.stop();
    coverSpring = spring({ from: coverY, to, velocity, response: 0.42, onUpdate: setCover, onDone: done });
  }

  function openWorkout() {
    if (sheetDetent !== null) closeSheet();
    const fresh = !wo;
    if (fresh) startWorkout();
    if (coverEl.hidden) {
      coverEl.hidden = false;
      setCover(screenEl.clientHeight);
    }
    wo.open = true;
    appContent.inert = true;
    coverEl.inert = false;
    liveBar.hidden = true;
    haptic();
    animateCover(0);
    if (fresh) {
      $$('.wo-pick > *, .pick-row', coverEl).forEach((el, i) => {
        el.classList.remove('wo-rise');
        void el.offsetWidth;
        el.style.animationDelay = `${120 + Math.min(i, 10) * 45}ms`;
        el.classList.add('wo-rise');
      });
    }
  }

  function minimizeWorkout(velocity = 0) {
    if (!wo) return;
    if (!workoutBegun()) return discardWorkout();
    wo.open = false;
    appContent.inert = false;
    coverEl.inert = true;
    animateCover(screenEl.clientHeight, velocity, () => { coverEl.hidden = true; });
    updateLiveBar();
    setDock(false);
    liveBar.hidden = false;
  }

  function startCoverDrag(e) {
    if (!workoutOpen() || !woDone.hidden) return;
    const H = screenEl.clientHeight;
    beginGesture(e, 'y', {
      start() { coverSpring?.stop(); },
      move(dy) { setCover(dy < 0 ? -rubberband(-dy, H) * 0.3 : dy); },
      end(v) {
        if (coverY + project(v) > H / 2) minimizeWorkout(v);
        else animateCover(0, v);
      },
      cancel() { animateCover(0); },
    });
  }

  // ---------- Live workout: rendering ----------
  // mode: 'reveal' redraws dot by dot; ±1 ticks the number up or down.
  // mode: 'reveal' draws dot by dot; 'roll' floats the old value up and rolls the
  // new one in column by column; ±1 ticks the number up or down.
  function renderDot(el, value, mode) {
    if (el.dataset.value === String(value) && mode !== 'reveal' && mode !== 'roll') return;
    el.dataset.value = value;
    const old = el.firstElementChild;
    el.textContent = value;
    renderDotNum(el, { reveal: mode === 'reveal' && !reduceMotion.matches });
    if (reduceMotion.matches) return;
    const svg = el.firstElementChild;
    const ease = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
    if (mode === 'roll' && old) {
      old.classList.add('dot-ghost');
      el.prepend(old);
      old.animate(
        [{ transform: 'translate(-50%, 0)', opacity: 1, filter: 'blur(0)' }, { transform: 'translate(-50%, -30%)', opacity: 0, filter: 'blur(4px)' }],
        { duration: 380, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' }).onfinish = () => old.remove();
      $$('rect', svg).forEach((r) => r.animate(
        [{ transform: 'translateY(180%)', opacity: 0 }, { transform: 'none', opacity: 1 }],
        { duration: 560, delay: 140 + Number(r.getAttribute('x')) * 16, easing: ease, fill: 'backwards' }));
    } else if (typeof mode === 'number' && mode) {
      svg.animate(
        [{ transform: `translateY(${mode * 16}px)`, opacity: 0.25 }, { transform: 'none', opacity: 1 }],
        { duration: 240, easing: ease });
    }
  }

  function animateSetLabel() {
    if (reduceMotion.matches) return;
    $('#wo-set').animate(
      [{ transform: 'translateY(8px)', opacity: 0 }, { transform: 'none', opacity: 1 }],
      { duration: 420, delay: 120, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'backwards' });
  }

  function renderPicker() {
    const raw = $('#wo-search').value.trim();
    const q = raw.toLowerCase();
    const list = routine();
    const next = list.find((n) => !isDone(n));
    const onDay = (n) => LIBRARY[n].focus === wo.day;
    const words = normName(q).split(' ');
    const matches = (n) => {
      const name = normName(n);
      return words.every((w) => name.includes(w) || name.replace(/ /g, '').includes(w));
    };
    // Other days' exercises only show when nothing from today's day matches.
    const hits = q ? Object.keys(LIBRARY).filter((n) => hasGear(n) && matches(n)) : [];
    const sameDay = hits.filter(onDay);
    const names = q
      ? (sameDay.length ? sameDay : hits).sort((a, b) => list.includes(b) - list.includes(a) || a.localeCompare(b))
      : list;
    let hint = '';
    if (q && hits.length && !sameDay.length) {
      const tally = {};
      hits.forEach((n) => { tally[LIBRARY[n].focus] = (tally[LIBRARY[n].focus] || 0) + 1; });
      const other = Object.keys(tally).sort((a, b) => tally[b] - tally[a])[0];
      const near = closestOnDay(q, wo.day, [...new Set(hits.map((n) => LIBRARY[n].muscle))]);
      const link = (attr, text) => `<span class="pick-link" role="button" tabindex="0" ${attr}>${text}</span>`;
      const switchDay = link(`data-plan="${other}"`, `change today’s workout to ${other}`);
      hint = `<p class="pick-hint">There are no other exercises with this matching name. ${near
        ? `Did you mean ${link(`data-pick="${near}"`, near)}, or would you like to ${switchDay}?`
        : `Would you like to ${switchDay}?`}</p>`;
    }
    const muscles = RECOVERY_FOCUS[wo.day].muscles;
    $('#wo-pick-sub').textContent = !list.length ? `Nothing for ${wo.day} day with your equipment`
      : next ? `${muscles[0].toUpperCase()}${muscles.slice(1)}`
        : `Every ${wo.day} exercise is done`;
    $('#wo-plan-day').textContent = wo.day;
    const chevron = '<svg class="row-chevron" width="10" height="16" viewBox="0 0 10 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m2 2 6 6-6 6"/></svg>';
    const check = '<svg class="row-chevron" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
    const row = (n) => {
      const ex = exFor(n);
      const done = isDone(n);
      const logged = ex?.sets.length || 0;
      const sub = logged ? `<span class="line-sub">${logged} set${logged === 1 ? '' : 's'}${done ? ' done' : ''}</span>` : '';
      const end = done ? check : !q && n === next && list.includes(n) ? '<span class="pick-next">Next</span>' : chevron;
      return `<button class="row pick-row ${done ? 'is-done' : ''}" type="button" data-pick="${n}">
        <span class="row-label">${n}${sub}</span>${end}
      </button>`;
    };
    const group = (label, items) => items.length
      ? `<p class="group-label">${label}</p><div class="group">${items.map(row).join('')}</div>` : '';
    const skip = totalLogged() ? '' : '<button class="text-btn pick-skip" type="button" data-sheet="sheet-skip" data-detent="large">Skip today’s workout</button>';
    $('#wo-pick-list').innerHTML = q
      ? `${group('Results', names)}${hint}` || `<p class="pick-empty">No exercises match “${esc(raw)}” with your equipment</p>`
      : `${group('Recommended', list)}${group(`All ${wo.day}`, allFor(wo.day))}${skip}`;
    updateFinish();
  }

  function updateFinish() {
    const btn = $('.wo-finish', coverEl);
    const finish = totalLogged() > 0;
    const label = finish ? 'Finish' : 'Cancel';
    if (btn.textContent !== label) {
      btn.textContent = label;
      if (!reduceMotion.matches) {
        btn.animate([{ opacity: 0, transform: 'scale(0.92)' }, { opacity: 1, transform: 'none' }],
          { duration: 260, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
      }
    }
    btn.dataset.action = finish ? 'finish-workout' : 'cancel-workout';
    btn.classList.toggle('is-cancel', !finish);
    btn.classList.toggle('is-ready', finish && allDone());
    $('.today-row').classList.toggle('has-sets', !!totalLogged());
  }

  function setDay(day) {
    if (!wo || day === wo.day) return closeSheet();
    wo.day = day;
    refreshToday();
    closeSheet();
    haptic();
    renderPicker();
    if (!reduceMotion.matches) {
      $$('#wo-pick-sub, #wo-pick-list', coverEl).forEach((el) => el.animate(
        [{ transform: 'translateY(10px)', opacity: 0 }, { transform: 'none', opacity: 1 }],
        { duration: 380, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }));
    }
  }

  // ---------- Skipping today's workout ----------
  let skipReason = null;

  function setSkipped(reason, note) {
    const row = $('.today-row');
    const day = wo?.day || guessDay().day;
    row.classList.toggle('is-skipped', reason !== null);
    $('#today-title').textContent = reason !== null ? 'Workout skipped' : `1. Workout: ${day}`;
    $('#today-sub').textContent = reason !== null
      ? [reason || 'No reason given', note].filter(Boolean).join(' · ')
      : todaySub(day);
    todayState.skipped = reason !== null ? { reason, note: note || '' } : null;
    saveStore();
  }

  // "Bench Press + 4 more · ~45 min" from today's recommended list.
  function todaySub(day) {
    const list = recommendedFor(day);
    if (!list.length) return `Nothing for ${day} day with your equipment`;
    const more = list.length - 1;
    return `${list[0].replace(/^Barbell /, '')}${more ? ` + ${more} more` : ''} · ~${PREFS.length}\u00a0min`;
  }
  function refreshToday() {
    const row = $('.today-row');
    if (row.classList.contains('is-skipped') || row.classList.contains('is-done')) return;
    const day = wo?.day || guessDay().day;
    $('#today-title').textContent = `1. Workout: ${day}`;
    $('#today-sub').textContent = todaySub(day);
  }

  function confirmSkip() {
    const note = $('#skip-note')?.value.trim() || '';
    const reason = skipReason || '';
    closeSheet();
    if (wo) discardWorkout();
    setSkipped(reason, note);
    haptic();
  }

  function swapPane(show, hide, dir) {
    clearTimeout(advanceTimer);
    cancelMorph();
    hide.hidden = true;
    show.hidden = false;
    $('#wo-actions').hidden = show.id === 'wo-pick';
    $('#wo-plan-chip').hidden = show.id !== 'wo-pick';
    setHeadButton(show.id === 'wo-log-view');
    if (reduceMotion.matches) return;
    show.animate(
      [{ transform: `translateX(${dir * 40}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }],
      { duration: 360, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
  }

  function showPicker(animate = true) {
    $('#wo-search').value = '';
    renderPicker();
    $('#wo-pick-list').scrollTop = 0;
    updateFinish();
    const pick = $('#wo-pick'), log = $('#wo-log-view');
    if (animate) swapPane(pick, log, -1);
    else { log.hidden = true; pick.hidden = false; $('#wo-actions').hidden = true; $('#wo-plan-chip').hidden = false; setHeadButton(false); }
    if (!liveBar.hidden) updateLiveBar();
  }

  // Logging shows a back arrow to the picker; swiping the cover down still minimizes.
  function setHeadButton(back) {
    const btn = $('#wo-head-btn');
    if ((btn.dataset.action === 'back-to-picker') === back) return;
    btn.dataset.action = back ? 'back-to-picker' : 'minimize-workout';
    btn.setAttribute('aria-label', back ? 'Back to exercises' : 'Minimize workout');
    $('path', btn).setAttribute('d', back ? 'm15 6-6 6 6 6' : 'm6 9 6 6 6-6');
  }

  // A misclick shouldn't stick: an exercise left with no sets is dropped, and if nothing
  // has been logged at all the workout clock resets.
  function backToPicker() {
    const ex = curEx();
    if (ex && !ex.sets.length) {
      wo.exercises.splice(wo.cur, 1);
      if (wo.undo && wo.undo.index > wo.cur) wo.undo.index--;
      wo.cur = -1;
      if (!totalLogged()) {
        clearInterval(clockTimer);
        wo.startedAt = null;
      }
    }
    showPicker();
    haptic();
  }

  function pickExercise(name) {
    beginWorkout();
    let i = wo.exercises.findIndex((e) => e.name === name);
    if (i < 0) i = wo.exercises.push(makeExercise(name)) - 1;
    wo.exercises[i].finished = false;
    wo.cur = i;
    loadValues();
    document.activeElement?.blur();
    swapPane($('#wo-log-view'), $('#wo-pick'), 1);
    renderExercise();
    haptic();
    if (!wo.hinted && !reduceMotion.matches) {
      wo.hinted = true;
      setTimeout(() => $('#wo-weight svg')?.animate(
        [{ transform: 'none' }, { transform: 'translateX(-12px)' }, { transform: 'translateX(9px)' }, { transform: 'translateX(-4px)' }, { transform: 'none' }],
        { duration: 900, easing: 'ease-in-out' }), 900);
    }
  }

  function renderExercise(mode = 'reveal') {
    const ex = curEx();
    $('#wo-name').textContent = ex.name;
    $('#wo-set').textContent = setLabel(ex);
    const reached = ex.sets.length >= ex.target;
    renderLogButton();
    $('#wo-end').classList.toggle('is-rec', reached);
    const othersLeft = routine().some((n) => n !== ex.name && !isDone(n));
    $('#wo-end').textContent = othersLeft ? 'Finish Exercise' : 'Finish Workout';
    $('#wo-weight-unit').textContent = unitFor(ex.lib);
    updateFinish();
    renderValues(mode);
  }

  function renderValues(dir = { weight: 0, reps: 0 }) {
    const mode = typeof dir === 'string' ? { weight: dir, reps: dir } : dir;
    renderDot($('#wo-weight'), dispW(wo.weight, curEx().lib), mode.weight);
    renderDot($('#wo-reps'), wo.reps, mode.reps);
    $('#wo-reps-unit').textContent = wo.reps === 1 ? 'rep' : 'reps';

    const tick = (el, value, d) => {
      if (!el || el.textContent === String(value)) return;
      el.textContent = value;
      if (typeof d !== 'number' || !d || reduceMotion.matches) return;
      el.classList.remove('tick-up', 'tick-down');
      void el.offsetWidth;
      el.classList.add(d > 0 ? 'tick-up' : 'tick-down');
    };
    tick($('#adj-weight'), dispW(wo.weight, curEx().lib), mode.weight);
    tick($('#adj-reps'), wo.reps, mode.reps);
    const unit = $('#adj-weight-unit');
    if (unit) unit.textContent = unitFor(curEx().lib);
    if (!liveBar.hidden) updateLiveBar();
  }

  function setLabel(ex) {
    const setNo = ex.sets.length + 1;
    return setNo <= ex.target ? `Set ${setNo} of ${ex.target}` : `Set ${setNo}`;
  }

  // The dock bookmark shows only the current exercise and the time since the last logged set.
  function updateLiveBar() {
    if (!wo) return;
    const ex = $('#wo-pick').hidden ? curEx() : null;
    $('#live-title').textContent = ex ? ex.name : 'Select an exercise';
    tickWorkout();
  }

  const lastSetAt = () => wo.exercises.reduce(
    (t, ex) => ex.sets.reduce((m, s) => Math.max(m, s.at ?? 0), t), wo.startedAt ?? Date.now());

  function tickWorkout() {
    if (wo?.startedAt) $('#live-time').textContent = fmtTime((Date.now() - lastSetAt()) / 1000);
  }

  // ---------- Live workout: input ----------
  function setValue(field, value, dir) {
    const v = field === 'weight' ? Math.max(0, value) : clamp(value, 1, 50);
    if (v === wo[field]) return false;
    wo[field] = v;
    renderValues({ [field]: dir });
    return true;
  }

  function stepField(field, dir) {
    if (!wo || wo.cur < 0) return;
    const step = field === 'weight' ? stepLb(curEx().lib) : 1;
    if (setValue(field, wo[field] + dir * step, dir)) haptic();
  }

  // Press and hold +/- to repeat, accelerating.
  let holdTimer;
  screenEl.addEventListener('pointerdown', (e) => {
    const btn = e.target.closest('[data-step]');
    if (!btn || e.button !== 0 || !wo) return;
    const field = btn.dataset.step;
    const dir = Number(btn.dataset.dir);
    stepField(field, dir);
    let delay = 380;
    const repeat = () => {
      stepField(field, dir);
      delay = Math.max(60, delay * 0.8);
      holdTimer = setTimeout(repeat, delay);
    };
    holdTimer = setTimeout(repeat, delay);
  });
  ['pointerup', 'pointercancel'].forEach((t) => addEventListener(t, () => clearTimeout(holdTimer)));

  // Drag sideways across a number to scrub it, one step per 18px.
  function startScrub(e, field) {
    if (!wo || wo.cur < 0) return;
    const base = wo[field];
    const step = field === 'weight' ? stepLb(curEx().lib) : 1;
    let last = 0;
    beginGesture(e, 'x', {
      move(dx) {
        const n = Math.round(dx / 18);
        if (n === last) return;
        const dir = Math.sign(n - last);
        last = n;
        if (setValue(field, base + n * step, dir)) haptic();
      },
      end() {},
      cancel() {},
    });
  }

  // Trackpad / mouse wheel over a number scrubs it too (scroll up or right = more).
  const wheelAcc = { weight: 0, reps: 0 };
  screenEl.addEventListener('wheel', (e) => {
    const el = e.target.closest('[data-scrub]');
    if (!el || !wo || wo.cur < 0) return;
    e.preventDefault();
    const field = el.dataset.scrub;
    const d = Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    wheelAcc[field] += d;
    while (Math.abs(wheelAcc[field]) >= 24) {
      const dir = -Math.sign(wheelAcc[field]);
      wheelAcc[field] += dir * 24;
      stepField(field, dir);
    }
  }, { passive: false });

  $('#wo-search').addEventListener('input', () => wo && renderPicker());

  const LOG_ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
  const UNDO_ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';
  const UNDO_SECONDS = 10;

  function renderLogButton() {
    const btn = $('#wo-log');
    const ex = curEx();
    const left = wo.undo ? Math.ceil((wo.undo.until - Date.now()) / 1000) : 0;
    if (left > 0) {
      btn.dataset.action = 'undo-set';
      btn.classList.add('is-undo');
      btn.classList.remove('is-rec');
      btn.innerHTML = `${UNDO_ICON}<span>Undo Log Set (<b>${left}</b>)</span>`;
    } else {
      btn.dataset.action = 'log-set';
      btn.classList.remove('is-undo');
      btn.classList.toggle('is-rec', !!ex && ex.sets.length < ex.target);
      btn.innerHTML = `${LOG_ICON}<span>Log Set</span>`;
    }
  }

  function startUndoWindow() {
    clearInterval(undoTimer);
    renderLogButton();
    undoTimer = setInterval(() => {
      if (!wo?.undo || Date.now() >= wo.undo.until) clearUndo();
      else renderLogButton();
    }, 250);
  }

  function clearUndo() {
    clearInterval(undoTimer);
    if (!wo) return;
    wo.undo = null;
    renderLogButton();
  }

  // Big dot-matrix check the numbers collapse into (11 × 7 grid).
  const CHECK = [
    '.........##',
    '........##.',
    '.......##..',
    '##....##...',
    '.##..##....',
    '..####.....',
    '...##......',
  ];

  // Fly every lit dot of both numbers into a centered check, hold, then fly
  // out into the new numbers. `update` swaps the values while hidden.
  function cancelMorph() {
    clearTimeout(morphTimer);
    $('.wo-morph', coverEl)?.remove();
    $('#wo-card').classList.remove('is-morphing');
  }

  function morphThroughCheck(update) {
    const card = $('#wo-card');
    cancelMorph();
    if (reduceMotion.matches) return update();

    const box = card.getBoundingClientRect();
    const dotsIn = () => $$('.wo-val .dot-num svg:not(.dot-ghost) rect', card).map((r) => {
      const b = r.getBoundingClientRect();
      return { x: (b.left - box.left), y: (b.top - box.top), s: b.width };
    });
    const from = dotsIn();
    if (!from.length) return update();
    const size = from[0].s;
    const pitch = size / 0.7;
    const cw = card.offsetWidth, ch = card.offsetHeight;
    const targets = [];
    CHECK.forEach((row, y) => [...row].forEach((c, x) => {
      if (c === '#') targets.push({
        x: cw / 2 + (x - CHECK[0].length / 2) * pitch + (pitch - size) / 2,
        y: ch / 2 - 18 + (y - CHECK.length / 2) * pitch + (pitch - size) / 2,
      });
    }));

    const layer = document.createElement('div');
    layer.className = 'wo-morph';
    card.append(layer);
    card.classList.add('is-morphing');
    const ease = 'cubic-bezier(0.32, 0.72, 0, 1)';
    const make = (p) => {
      const d = document.createElement('i');
      d.style.width = d.style.height = `${size}px`;
      d.style.borderRadius = `${size * 0.2}px`;
      d.style.transform = `translate(${p.x}px, ${p.y}px)`;
      layer.append(d);
      return d;
    };
    const fly = (d, a, b, delay, duration = 420) => d.animate(
      [{ transform: `translate(${a.x}px, ${a.y}px)` }, { transform: `translate(${b.x}px, ${b.y}px)` }],
      { duration, delay, easing: ease, fill: 'both' });

    from.forEach((p, i) => fly(make(p), p, targets[i % targets.length], (i % 9) * 8));

    morphTimer = setTimeout(() => {
      update();
      const to = dotsIn();
      layer.replaceChildren();
      to.forEach((p, i) => {
        const t = targets[i % targets.length];
        fly(make(t), t, p, (i % 9) * 8, 460);
      });
      morphTimer = setTimeout(() => {
        layer.remove();
        card.classList.remove('is-morphing');
      }, 560);
    }, 420 + 64 + 380);
  }

  function logSet() {
    const ex = curEx();
    const set = { weight: wo.weight, reps: wo.reps, at: Date.now() };
    wo.undo = { index: wo.cur, next: ex.next, until: Date.now() + UNDO_SECONDS * 1000 };
    ex.sets.push(set);
    ex.next = nextSetAfter(ex, set);
    haptic();
    [$('#wo-log'), $('#wo-card')].forEach((el) => {
      const cls = el.id === 'wo-card' ? 'is-logged' : 'is-flash';
      el.classList.remove(cls);
      void el.offsetWidth;
      el.classList.add(cls);
    });
    loadValues();
    updateFinish();
    startUndoWindow();
    morphThroughCheck(() => {
      renderExercise({ weight: 0, reps: 0 });
      animateSetLabel();
    });
  }

  function finishExercise() {
    const ex = curEx();
    clearUndo();
    haptic();
    if (!ex.sets.length) return showPicker();
    ex.finished = true;
    saveStore();
    if (allDone()) return finishWorkout();
    showPicker();
  }

  function undoSet() {
    if (!wo?.undo) return;
    clearTimeout(advanceTimer);
    const { index, next } = wo.undo;
    clearUndo();
    const ex = wo.exercises[index];
    ex.sets.pop();
    ex.next = next;
    wo.cur = index;
    loadValues();
    if ($('#wo-log-view').hidden) swapPane($('#wo-log-view'), $('#wo-pick'), 1);
    cancelMorph();
    renderExercise('roll');
    animateSetLabel();
    haptic();
  }

  function onSheetOpened(id) {
    if (id === 'sheet-skip') skipReason = null;
    if (id === 'sheet-profile') syncProfile();
    if (!wo) return;
    if (id === 'sheet-adjust-set') renderValues();
    if (id === 'sheet-plan') {
      const check = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
      const planned = SPLIT.days[(new Date().getDay() + 6) % 7];
      $('#plan-list').innerHTML = SPLIT.types.map((day) => `
        <button class="plan-card ${day === wo.day ? 'is-on' : ''}" type="button" data-plan="${day}" aria-pressed="${day === wo.day}">
          <span>${day}</span>${day === planned ? '<span class="plan-tag">Today</span>' : ''}<span class="plan-check">${check}</span>
        </button>`).join('');
    }
    if (id === 'sheet-finish') {
      const logged = totalLogged();
      $('#finish-copy').innerHTML = logged
        ? `You’ve logged <strong>${logged} of ${totalPlanned()} sets</strong>. Finish now and we’ll save what you’ve done.`
        : 'No sets logged yet. Ending now discards this workout.';
      $('#finish-confirm').textContent = logged ? 'Finish Workout' : 'Discard Workout';
    }
  }

  function requestFinish() {
    if (allDone()) return finishWorkout();
    openSheet('sheet-finish', 'fit');
    onSheetOpened('sheet-finish');
    animateSheet(sheetMetrics().fit);
  }

  function endWorkout() {
    wo.ended = true;
    saveStore();
    clearInterval(clockTimer);
    clearTimeout(advanceTimer);
    clearUndo();
    liveBar.hidden = true;
    $('.today-row').classList.remove('has-sets');
    setDock(false);
  }

  function discardWorkout() {
    endWorkout();
    wo.open = false;
    appContent.inert = false;
    animateCover(screenEl.clientHeight, 0, () => {
      coverEl.hidden = true;
      wo = null;
    });
  }

  // ---------- Live workout: summary ----------
  function finishWorkout() {
    if (sheetDetent !== null) closeSheet();
    if (!totalLogged()) return discardWorkout();
    endWorkout();
    setDone(recoveryPlan(wo.day, totalLogged()));
    const seconds = (Date.now() - wo.startedAt) / 1000;
    const done = wo.exercises.filter((e) => e.sets.length);
    const all = done.flatMap((e) => e.sets);
    const volume = Math.round(all.reduce((n, s) => n + dispW(s.weight) * s.reps, 0));
    const reps = all.reduce((n, s) => n + s.reps, 0);
    const prs = done.filter((e) => {
      const best = Math.max(0, ...HISTORY.flatMap((h) => (h.exercises[e.name] || []).map(([w]) => w)));
      return best > 0 && Math.max(...e.sets.map((s) => s.weight)) > best;
    });
    let running = 0;
    const curve = [0, ...all.map((s) => (running += s.weight * s.reps))];
    const today = new Date();
    const session = {
      date: isoDate(today), day: wo.day,
      exercises: Object.fromEntries(done.map((e) => [e.name, e.sets.map((s) => [Math.round(s.weight * 10) / 10, s.reps])])),
    };
    APP_DATA.saveWorkout({ ...session, seconds: Math.round(seconds) });
    HISTORY.unshift(session);
    saveStore();
    renderStats();

    woDone.innerHTML = `
      <div class="scroller">
        <div class="done-top">
          <svg class="done-check" viewBox="0 0 76 76" fill="none" aria-hidden="true">
            <circle cx="38" cy="38" r="34" stroke="var(--accent)" stroke-width="4"/>
            <path d="m24 39 9.5 9.5L53 29" stroke="var(--accent)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <h2 class="done-title wo-rise" style="animation-delay: 250ms">Workout complete</h2>
          <p class="done-sub wo-rise" style="animation-delay: 320ms">${wo.day} · ${WEEKDAYS[today.getDay()]}, ${shortDate(today)}</p>
        </div>
        <div class="stack">
          <section class="hero-stat wo-rise" style="animation-delay: 400ms">
            <div class="hero-stat-head">
              <h3 class="hero-stat-title">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/></svg>
                Volume
              </h3>
            </div>
            <div class="dot-num" id="done-volume">${volume}</div>
            <p class="hero-stat-caption">${PREFS.units} lifted · ${all.length} set${all.length === 1 ? '' : 's'}</p>
            <svg class="hero-curve" id="done-curve" aria-hidden="true"></svg>
          </section>
          <div class="metric-grid wo-rise" style="animation-delay: 500ms">
            <section class="card metric"><h3 class="metric-label">Duration</h3><div class="metric-value">${fmtTime(seconds)}</div><span class="metric-sub">Start to finish</span></section>
            <section class="card metric"><h3 class="metric-label">Sets</h3><div class="metric-value"><span data-count="${all.length}">0</span><small>of ${totalPlanned()}</small></div><span class="metric-sub">${done.length} exercises</span></section>
            <section class="card metric"><h3 class="metric-label">Reps</h3><div class="metric-value"><span data-count="${reps}">0</span></div><span class="metric-sub">Total</span></section>
            <section class="card metric"><h3 class="metric-label">PRs</h3><div class="metric-value"><span data-count="${prs.length}">0</span></div><span class="metric-sub">${prs.length ? prs.map((e) => e.name).join(', ') : 'Heaviest sets vs history'}</span></section>
          </div>
          <h2 class="section-title wo-rise" style="animation-delay: 580ms">Exercises</h2>
          <section class="card records wo-rise" style="animation-delay: 640ms">
            <div class="line-list" style="padding: 0">
              ${done.map((e) => {
                const best = e.sets.reduce((a, s) => (s.weight * s.reps > a.weight * a.reps ? s : a));
                return `<div class="line-row">
                  <span class="line-label">${e.name}<span class="line-sub">${e.sets.length} set${e.sets.length > 1 ? 's' : ''} · best ${dispW(best.weight, e.lib)} × ${best.reps}</span></span>
                  <span class="line-value">${Math.round(e.sets.reduce((n, s) => n + dispW(s.weight) * s.reps, 0)).toLocaleString()} ${PREFS.units}</span>
                </div>`;
              }).join('')}
            </div>
          </section>
          <button class="block-btn done-btn wo-rise" style="animation-delay: 700ms" type="button" data-action="close-summary">Done</button>
        </div>
      </div>`;

    renderDotNum($('#done-volume'), { reveal: !reduceMotion.matches });
    drawCurve($('#done-curve'), curve);
    woLive.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.96)' }], { duration: 260, easing: 'ease-in' })
      .onfinish = () => { woLive.hidden = true; };
    woDone.hidden = false;
    haptic();
    setTimeout(() => {
      $$('[data-count]', woDone).forEach((el) => {
        const target = Number(el.dataset.count);
        const t0 = performance.now();
        const step = (now) => {
          const t = Math.min(1, (now - t0) / 700);
          el.textContent = Math.round(target * (1 - Math.pow(1 - t, 3)));
          if (t < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
    }, 550);
  }

  function closeSummary() {
    wo.open = false;
    appContent.inert = false;
    if (!reduceMotion.matches) {
      $('.recovery-card').animate([{ opacity: 0, transform: 'scale(0.94)' }, { opacity: 1, transform: 'none' }],
        { duration: 520, delay: 180, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1.1)', fill: 'backwards' });
      $('.workout-step').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 360, delay: 120, fill: 'backwards' });
    }
    animateCover(screenEl.clientHeight, 0, () => {
      coverEl.hidden = true;
      woDone.hidden = true;
      woDone.innerHTML = '';
      woLive.hidden = false;
      wo = null;
    });
  }

  function handleWorkoutClick(e) {
    const reasonBtn = e.target.closest('[data-skip-reason]');
    if (reasonBtn) {
      const on = !reasonBtn.classList.contains('is-on');
      $$('[data-skip-reason]', reasonBtn.parentNode).forEach((b) => b.classList.toggle('is-on', on && b === reasonBtn));
      skipReason = on ? reasonBtn.dataset.skipReason : null;
      haptic();
      return true;
    }
    const planBtn = e.target.closest('[data-plan]');
    if (planBtn) { setDay(planBtn.dataset.plan); return true; }
    const pick = e.target.closest('[data-pick]');
    if (pick && wo) { pickExercise(pick.dataset.pick); return true; }
    const action = e.target.closest('[data-action]')?.dataset.action;
    const handlers = {
      'open-workout': openWorkout,
      'minimize-workout': () => minimizeWorkout(),
      'back-to-picker': backToPicker,
      'finish-workout': requestFinish,
      'confirm-finish': finishWorkout,
      'close-summary': closeSummary,
      'log-set': logSet,
      'undo-set': undoSet,
      'pick-exercise': () => { showPicker(); haptic(); },
      'finish-exercise': finishExercise,
      'confirm-skip': confirmSkip,
      'cancel-workout': () => { haptic(); discardWorkout(); },
      'undo-skip': () => { setSkipped(null); haptic(); },
    };
    if (!handlers[action]) return false;
    handlers[action]();
    return true;
  }

  // ---------- Account ----------
  const PROFILE = APP_DATA.profile();
  const bodyWeight = () => (!PROFILE.weight ? '' : isKg() ? Math.round((PROFILE.weight / LB_PER_KG) * 2) / 2 : Math.round(PROFILE.weight));
  const PROFILE_VALUE = {
    initials: () => `${PROFILE.first[0] || ''}${PROFILE.last[0] || ''}`.toUpperCase(),
    name: () => [PROFILE.first, PROFILE.last].filter(Boolean).join(' '),
    email: () => PROFILE.email,
    weight: () => (PROFILE.weight ? `${bodyWeight()} ${PREFS.units}` : 'Not set'),
    birthday: () => {
      if (!PROFILE.birthday) return 'Not set';
      const [y, m, d] = PROFILE.birthday.split('-').map(Number);
      return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    },
    password: () => 'Change',
  };
  function syncProfile() {
    $$('[data-profile]', sheet).forEach((el) => { el.textContent = PROFILE_VALUE[el.dataset.profile](); });
  }

  const field = (label, key, value, attrs = '') => `<label class="row field-row"><span class="row-label">${label}</span>
    <input class="row-input" data-field="${key}" value="${esc(value)}" ${attrs}></label>`;
  const MIN_AGE = 16;
  function birthdayError(iso) {
    if (!iso) return 'Choose your birthday.';
    const b = parseDay(iso), now = new Date();
    const age = now.getFullYear() - b.getFullYear() - (now < new Date(now.getFullYear(), b.getMonth(), b.getDate()) ? 1 : 0);
    return age >= MIN_AGE && age <= 110 ? '' : `You need to be at least ${MIN_AGE} to use Strongman AI.`;
  }
  const EDITS = {
    name: {
      title: 'Name',
      html: () => `<div class="group">${field('First', 'first', PROFILE.first, 'autocomplete="given-name" placeholder="Required"')}${field('Last', 'last', PROFILE.last, 'autocomplete="family-name" placeholder="Optional"')}</div>
        <p class="group-foot">Shown on your account and on workouts you share.</p>`,
      check: (f) => (f.first.trim() ? '' : 'Enter your first name.'),
      save: (f) => APP_DATA.saveProfile({ firstName: f.first.trim(), lastName: f.last.trim() }),
    },
    email: {
      title: 'Email',
      html: () => `<div class="group"><div class="row"><span class="row-label">Email</span><span class="row-value">${esc(PROFILE.email)}</span></div></div>
        <p class="group-foot">Used to sign in and for account emails. It can’t be changed in the app yet.</p>`,
    },
    weight: {
      title: 'Body weight',
      html: () => `<div class="group"><label class="row field-row"><span class="row-label">Weight</span>
          <input class="row-input" data-field="weight" value="${bodyWeight()}" inputmode="decimal" autocomplete="off"><span class="row-suffix">${PREFS.units}</span></label></div>
        <p class="group-foot">Used for bodyweight exercises, strength-to-weight ratios and protein targets.</p>`,
      check: (f) => {
        const v = parseFloat(f.weight), lb = isKg() ? v * LB_PER_KG : v;
        return lb >= 60 && lb <= 700 ? '' : `Enter a weight between ${isKg() ? '27 and 318 kg' : '60 and 700 lb'}.`;
      },
      save: (f) => APP_DATA.saveWeight(parseFloat(f.weight) * (isKg() ? LB_PER_KG : 1)),
    },
    birthday: {
      title: 'Birthday',
      html: () => `<div class="group">${field('Birthday', 'birthday', PROFILE.birthday, `type="date" max="${isoDate()}"`)}</div>
        <p class="group-foot">Used to tune recovery and weekly volume. Never shown to anyone.</p>`,
      check: (f) => birthdayError(f.birthday),
      save: (f) => APP_DATA.saveProfile({ dateOfBirth: f.birthday }),
    },
    password: {
      title: 'Password',
      html: () => `<p class="sheet-copy">We’ll email a link to <strong>${esc(PROFILE.email)}</strong> where you can choose a new password.</p>`,
      save: () => APP_DATA.requestPasswordReset(),
      sent: 'Check your email for the link.',
      cta: () => 'Email Me a Link',
    },
    delete: {
      title: 'Delete Account',
      html: () => `<p class="sheet-copy">This permanently deletes your account, workouts and records. We’ll email <strong>${esc(PROFILE.email)}</strong> a link to confirm; nothing is deleted until you open it.</p>`,
      save: () => APP_DATA.requestDeletion(),
      sent: 'Check your email to confirm.',
      cta: () => 'Email Confirmation Link',
    },
    signout: {
      title: 'Sign Out',
      html: () => `<p class="sheet-copy">Your workouts stay saved to <strong>${esc(PROFILE.email)}</strong>. Sign back in on any device to pick up where you left off.</p>`,
      save: () => { if (wo) discardWorkout(); APP_DATA.signOut(); },
      cta: () => 'Sign Out',
    },
  };
  function openEdit(key) {
    const ed = EDITS[key];
    const cta = ed.save ? `<p class="field-error" data-field-error></p>
      <button class="block-btn sheet-cta" type="button" data-save-edit="${key}">${ed.cta?.() || 'Save'}</button>` : '';
    pushSheetPage(ed.html() + cta, ed.title, 'Account');
    haptic();
  }
  function saveEdit(key) {
    const ed = EDITS[key];
    const f = Object.fromEntries($$('[data-field]', sheetPage).map((inp) => [inp.dataset.field, inp.value]));
    const err = ed.check?.(f) || '';
    const errEl = $('[data-field-error]', sheetPage);
    errEl.textContent = err;
    if (err) {
      if (!reduceMotion.matches) {
        errEl.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(-3px)' }, { transform: 'none' }], { duration: 320 });
      }
      return;
    }
    document.activeElement?.blur();
    const page = sheetPage, btn = $('[data-save-edit]', page);
    btn.disabled = true;
    Promise.resolve(ed.save(f)).then(() => {
      haptic();
      if (key === 'signout') return;
      if (ed.sent) { btn.textContent = ed.sent; return; }
      Object.assign(PROFILE, APP_DATA.profile());
      syncProfile();
      if (sheetPage === page) popSheetPage();
    }).catch((err2) => {
      btn.disabled = false;
      errEl.textContent = err2.message;
    });
  }

  // ---------- Welcome + onboarding ----------
  const welcomeEl = $('.welcome');
  let welcomeState = stored.welcome || null;
  savers.welcome = () => welcomeState;
  welcomeEl.hidden = !!welcomeState;
  const ROW_CHECK = '<svg class="row-check" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
  const needsAbout = window.needsProfileInit(window.getCurrentUser());
  let aboutDone = !needsAbout;
  const OB_STEPS = [
    ...(needsAbout ? [{ key: 'about', title: 'About you', lead: 'First, who’s training?' }] : []),
    { key: 'goal', title: 'Goal', lead: 'What are you training for?', choice: true },
    { key: 'experience', title: 'Experience', lead: 'How long have you been lifting?', choice: true },
    { key: 'style', title: 'Training style', lead: 'How do you like to train?', choice: true },
    { key: 'schedule', title: 'Schedule', lead: 'When can you train?' },
    { key: 'split', title: 'Split', lead: 'How should your week be divided?', choice: true },
    { key: 'equipment', title: 'Equipment', lead: 'Where do you usually train?' },
    { key: 'done', title: 'Your plan', lead: 'You’re all set' },
  ];
  let obStep = 0;
  const recommendedSplit = () => (PREFS.days.length <= 3 ? 'full' : PREFS.days.length === 4 ? 'ul' : 'ppl');
  const segBtns = (key, items) => `<div class="seg" role="radiogroup">${items.map(([v, label]) =>
    `<button type="button" role="radio" data-seg="${key}" data-val="${v}">${label}</button>`).join('')}</div>`;

  function renderOnboard(dir = 0) {
    const step = OB_STEPS[obStep];
    $('.sheet-title').textContent = step.title;
    $('.sheet-back-label').textContent = 'Back';
    sheetBack.hidden = obStep === 0;
    let body;
    if (step.choice) {
      const rec = step.key === 'split' ? recommendedSplit() : null;
      body = `<div class="group">${PREF_CHOICES[step.key].options.map(([v, label, sub]) => `
        <button class="row choice-row ${PREFS[step.key] === v ? 'is-on' : ''}" type="button" data-ob-choice="${step.key}" data-val="${v}">
          <span class="row-label">${label}${v === rec ? `<span class="ob-tag">Best for ${PREFS.days.length} days</span>` : ''}${sub ? `<span class="row-sub">${sub}</span>` : ''}</span>${ROW_CHECK}
        </button>`).join('')}</div>`;
    } else if (step.key === 'about') {
      body = `<div class="group">${field('First', 'first', window.getCurrentUser().firstName || '', 'autocomplete="given-name" placeholder="Required"')}${field('Last', 'last', PROFILE.last, 'autocomplete="family-name" placeholder="Optional"')}${field('Birthday', 'birthday', PROFILE.birthday, `type="date" max="${isoDate()}"`)}</div>
        <p class="group-foot">Your birthday tunes recovery and weekly volume. Never shown to anyone.</p><p class="field-error" data-field-error></p>`;
    } else if (step.key === 'schedule') {
      body = `<p class="group-label">Training days</p>
        <div class="group"><div class="row row--stack"><div class="days" role="group" aria-label="Training days">${'MTWTFSS'.split('').map((d, i) =>
          `<button type="button" data-day="${i}" aria-label="${MON_FIRST[i]}">${d}</button>`).join('')}</div></div></div>
        <p class="group-label">Session length</p>
        <div class="group"><div class="row row--stack">${segBtns('length', [['30', '30m'], ['45', '45m'], ['60', '60m'], ['90', '90m']])}</div></div>
        <p class="group-foot">Days change week to week? Turn on a flexible schedule later in Training.</p>`;
    } else if (step.key === 'equipment') {
      body = `<div class="group">
          <div class="row row--stack">${segBtns('location', [['gym', 'Gym'], ['home', 'Home'], ['travel', 'Travel'], ['park', 'Park']])}</div>
          <div class="row"><span class="row-label" data-pref-value="locationName"></span><span class="row-value" data-pref-value="equipCount"></span></div>
        </div>
        <p class="group-foot">We start from a typical setup. Check off exactly what you have, or scan it with your camera, in Training › Equipment.</p>`;
    } else {
      const day = guessDay().day;
      const row = (label, value) => `<div class="row"><span class="row-label">${label}</span><span class="row-value">${value}</span></div>`;
      body = `<div class="group">
          ${row('Goal', prefValue.goal())}${row('Experience', prefValue.experience())}${row('Style', prefValue.style())}
          ${row('Schedule', `${PREFS.days.length} days · ${PREFS.length} min`)}${row('Split', prefValue.split())}${row('Equipment', prefValue.locationName())}
        </div>
        <p class="ob-first">First up is <strong>${day}</strong>${recommendedFor(day).length ? `, starting with ${recommendedFor(day)[0]}` : ''}. You can change any of this in Training.</p>`;
    }
    const last = step.key === 'done';
    sheetBody.innerHTML = `<div class="ob-progress" role="progressbar" aria-valuemin="1" aria-valuemax="${OB_STEPS.length}" aria-valuenow="${obStep + 1}">${OB_STEPS.map((_, i) => `<i class="${i <= obStep ? 'on' : ''}"></i>`).join('')}</div>
      <div class="ob-step"><h2 class="ob-lead">${step.lead}</h2>${body}</div>
      <button class="block-btn sheet-cta" type="button" data-ob="${last ? 'finish' : 'next'}">${last ? 'Start Training' : 'Continue'}</button>`;
    renderPrefs();
    sheetBody.scrollTop = 0;
    if (dir && !reduceMotion.matches) {
      $('.ob-step', sheetBody).animate([{ transform: `translateX(${dir * 40}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }],
        { duration: 360, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
    }
  }
  function obGo(dir) {
    obStep = clamp(obStep + dir, 0, OB_STEPS.length - 1);
    renderOnboard(dir);
    haptic();
  }
  function saveAbout(btn) {
    const f = Object.fromEntries($$('[data-field]', sheetBody).map((inp) => [inp.dataset.field, inp.value.trim()]));
    const errEl = $('[data-field-error]', sheetBody);
    errEl.textContent = f.first ? birthdayError(f.birthday) : 'Enter your first name.';
    if (errEl.textContent) return;
    btn.disabled = true;
    APP_DATA.saveProfile({ firstName: f.first, lastName: f.last, dateOfBirth: f.birthday, profileInitialized: true }).then(() => {
      aboutDone = true;
      Object.assign(PROFILE, APP_DATA.profile());
      obGo(1);
    }).catch((err) => { btn.disabled = false; errEl.textContent = err.message; });
  }
  function startOnboarding() {
    obStep = 0;
    openSheet('sheet-onboard', 'large');
    renderOnboard();
  }
  function finishOnboarding() {
    welcomeState = 'done';
    saveStore();
    closeSheet();
    setTimeout(() => dismissCard(welcomeEl), 250);
    haptic();
  }

  function handleAccountClick(e) {
    const edit = e.target.closest('[data-edit]');
    if (edit) { openEdit(edit.dataset.edit); return true; }
    const save = e.target.closest('[data-save-edit]');
    if (save) { saveEdit(save.dataset.saveEdit); return true; }
    const w = e.target.closest('[data-welcome]');
    if (w) {
      if (w.dataset.welcome === 'skip') { welcomeState = 'skipped'; saveStore(); dismissCard(welcomeEl); haptic(); }
      else { startOnboarding(); haptic(); }
      return true;
    }
    if (!$('.ob-progress', sheetBody)) return false;
    const pick = e.target.closest('[data-ob-choice]');
    if (pick) {
      const key = pick.dataset.obChoice, v = pick.dataset.val;
      if (key === 'style') applyStyle(v);
      else PREFS[key] = v;
      $$('[data-ob-choice]', sheetBody).forEach((b) => b.classList.toggle('is-on', b === pick));
      renderPrefs();
      haptic();
      setTimeout(() => { if (OB_STEPS[obStep].key === key) obGo(1); }, 260);
      return true;
    }
    const ob = e.target.closest('[data-ob]');
    if (ob && OB_STEPS[obStep].key === 'about') { saveAbout(ob); return true; }
    if (ob) { ob.dataset.ob === 'finish' ? finishOnboarding() : obGo(1); return true; }
    if (!sheetPage && e.target.closest('[data-action="sheet-back"]')) { obGo(-1); return true; }
    return false;
  }
  screenEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.closest('.row-input')) return;
    const btn = $('[data-save-edit]', sheetPage || sheetBody);
    if (btn) { e.preventDefault(); saveEdit(btn.dataset.saveEdit); }
  });

  // ---------- Start-up: plan from settings, then restore today ----------
  savers.today = () => ({ date: isoDate(), ...todayState });
  APP_DATA.configure({ library: LIBRARY, legacyUnit: APP_DATA.accountUnit() });
  loadHistory();
  prefsChanged = () => { buildSplit(); refreshToday(); renderStats(); };
  prefsChanged();
  function restoreToday() {
    const saved = stored.today?.date === isoDate() ? stored.today : null;
    const logged = HISTORY.find((h) => h.date === isoDate());
    if (saved?.done) setDone(recoveryPlan(saved.done.day, saved.done.sets));
    else if (logged) setDone(recoveryPlan(logged.day, Object.values(logged.exercises).flat().length));
    else if (saved?.skipped) setSkipped(saved.skipped.reason, saved.skipped.note);
  }
  restoreToday();
  restoreWorkout(stored.live);

  // Pull workouts and profile changes made on other devices.
  function refreshFromAccount() {
    loadHistory();
    Object.assign(PROFILE, APP_DATA.profile());
    if (sheetDetent !== null) syncProfile();
    prefsChanged();
    if (!wo && !todayState.done && !todayState.skipped) restoreToday();
  }
  APP_DATA.sync().then(refreshFromAccount, () => {});
  if (needsAbout) startOnboarding();
})();
