/* State + persistence (phone/web version). localStorage is the working copy; sync.js mirrors it to the cloud.
   Every commit records per-item change times (stamps) and deletions, which the sync merge uses. */
(function (root) {
  'use strict';
  const C = root.Calc;
  const KEY = 'habitTracker.v1';
  const SNAPSHOT_KEY = 'habitTracker.preImportSnapshot';
  const VERSION = 3;
  const TEST_UNTIL = '2026-12-31'; // 2026 is a test period; the app offers a fresh start on the first open in 2027.

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  const nowISO = () => new Date().toISOString();

  const HABITS = [
    ['Multivitamin', '💊'], ['6,000 steps', '👟'], ['Read / listen 10 min', '📖'],
    ['Exercise at least 15 min', '🏋️'], ['Drink only water', '💧'], ['Healthy kcal intake', '🥗'],
  ];
  // Goals counted automatically from a habit's Pass days: [goal name, habit name, target days].
  const LINKED = [
    ['Walk more – 6k steps', '6,000 steps', 265],
    ['Exercise more', 'Exercise at least 15 min', 135],
    ['Drink less soft drink', 'Drink only water', 235],
    ['Read / listen', 'Read / listen 10 min', 250],
  ];
  // The user's 2026 results from their previous app (habit-style results are stored as 2026 goals of 365 days).
  const HISTORY_2026 = [
    { name: 'Walk more – 6k steps', target: 265, value: 271, unit: 'days', match: (g, h) => /step|walk/i.test(h || g.name) },
    { name: 'Exercise more', target: 122, value: 122, unit: 'days', match: (g, h) => /exercis/i.test(h || g.name) },
    { name: 'Drink less soft drink', target: 222, value: 237, unit: 'days', match: (g, h) => /water|soft|drink/i.test(h || g.name) },
    { name: 'Read / listen', target: 250, value: 194, unit: 'days', match: (g, h) => !!g.habit_id && /read|listen/i.test(h) },
    { name: 'Run 300 km', target: 300, value: 306, unit: 'km', match: g => !g.habit_id && /run|\bkm\b/i.test(g.name + ' ' + g.unit) },
    { name: 'Earn 500k', target: 500000, value: 90000, unit: '', currency: true, step: 1000, match: g => !g.habit_id && (g.currency || /earn/i.test(g.name)) },
    { name: 'Multivitamin', target: 365, value: 353, unit: 'days', habit: /vitamin/i },
    { name: 'Healthy kcal intake', target: 365, value: 220, unit: 'days', habit: /kcal/i },
  ];
  const linkedGoals = (habits, year, startOrder) => LINKED
    .map(([name, habitName, target]) => [name, habits.find(h => h.name === habitName), target])
    .filter(([, h]) => h)
    .map(([name, h, target], i) => ({ id: uid() + 'l' + i, name, target_value: target, current_value: 0, unit: 'days', currency: false, step: 1,
      habit_id: h.id, year, description: '', created_at: nowISO(), archived_at: null, order: startOrder + i }));

  /** start = date the habits start counting (also decides the goals' year). */
  function seed(today = C.todayISO(), start = today) {
    const year = Number(start.slice(0, 4));
    const habits = HABITS.map(([name, icon], i) => ({ id: uid() + i, name, icon, created_at: start, archived_at: null, order: i }));
    const goals = [
      { name: 'Read / listen to 6 books', target_value: 6, unit: 'books', currency: false, step: 1 },
      { name: 'Run 350 km', target_value: 350, unit: 'km', currency: false, step: 1 },
      { name: 'Earn 500k', target_value: 500000, unit: '', currency: true, step: 1000 },
    ].map((g, i) => ({ id: uid() + 'g' + i, current_value: 0, habit_id: null, year, description: '', created_at: nowISO(), archived_at: null, order: i, ...g }));
    goals.push(...linkedGoals(habits, year, goals.length));
    return {
      version: VERSION, habits, entries: {}, goals,
      settings: { theme: 'system', currency: '', name: '', csvSeparator: ',', lastBackupAt: null,
        testUntil: today <= TEST_UNTIL ? TEST_UNTIL : null, freshStartDone: today > TEST_UNTIL },
      stamps: { e: {}, h: {}, g: {}, s: 0 }, deleted: { h: {}, g: {} },
      pristine: true, // untouched default data: on first sync the cloud copy simply wins
    };
  }

  // ---------- Validation (used for import and for loading) ----------
  function validate(data) {
    const errors = [];
    if (!data || typeof data !== 'object') return { ok: false, errors: ['File is not a JSON object.'] };
    if (!Array.isArray(data.habits)) errors.push('Missing "habits" list.');
    if (!Array.isArray(data.goals)) errors.push('Missing "goals" list.');
    if (errors.length) return { ok: false, errors };

    const habits = [], ids = new Set();
    data.habits.forEach((h, i) => {
      if (!h || typeof h.id !== 'string' || !h.id) return errors.push(`Habit #${i + 1} has no id.`);
      if (ids.has(h.id)) return errors.push(`Duplicate habit id "${h.id}".`);
      if (typeof h.name !== 'string' || !h.name.trim()) return errors.push(`Habit #${i + 1} has no name.`);
      if (!C.isISODate(h.created_at)) return errors.push(`Habit "${h.name}" has an invalid created_at date.`);
      if (h.archived_at != null && !C.isISODate(h.archived_at)) return errors.push(`Habit "${h.name}" has an invalid archived_at date.`);
      ids.add(h.id);
      habits.push({ id: h.id, name: h.name.trim(), icon: typeof h.icon === 'string' ? h.icon : '✅', created_at: h.created_at, archived_at: h.archived_at || null, order: Number.isFinite(h.order) ? h.order : i });
    });

    // Entries: accept internal map form {habitId: {date: status}} or array form [{habit_id, date, status}].
    const entries = {};
    let raw = data.entries || {};
    if (Array.isArray(raw)) { const m = {}; raw.forEach(e => { if (e) (m[e.habit_id] = m[e.habit_id] || {})[e.date] = e.status; }); raw = m; }
    let badEntries = 0;
    for (const hid in raw) {
      if (!ids.has(hid)) { badEntries += Object.keys(raw[hid] || {}).length; continue; }
      for (const d in raw[hid]) {
        const s = raw[hid][d];
        if (C.isISODate(d) && (s === 'pass' || s === 'fail')) (entries[hid] = entries[hid] || {})[d] = s; else badEntries++;
      }
    }
    if (badEntries) errors.push(`${badEntries} habit entr${badEntries === 1 ? 'y is' : 'ies are'} invalid or point to unknown habits.`);

    const goals = [], gids = new Set();
    data.goals.forEach((g, i) => {
      if (!g || typeof g.id !== 'string' || !g.id) return errors.push(`Goal #${i + 1} has no id.`);
      if (gids.has(g.id)) return errors.push(`Duplicate goal id "${g.id}".`);
      if (typeof g.name !== 'string' || !g.name.trim()) return errors.push(`Goal #${i + 1} has no name.`);
      const t = Number(g.target_value), c = Number(g.current_value), y = Number(g.year);
      if (!Number.isFinite(t) || t < 0) return errors.push(`Goal "${g.name}" has an invalid target.`);
      if (!Number.isFinite(c)) return errors.push(`Goal "${g.name}" has an invalid current value.`);
      if (!Number.isInteger(y) || y < 1900 || y > 3000) return errors.push(`Goal "${g.name}" has an invalid year.`);
      gids.add(g.id);
      goals.push({ id: g.id, name: g.name.trim(), target_value: t, current_value: c, unit: typeof g.unit === 'string' ? g.unit : '', currency: !!g.currency,
        step: Number(g.step) > 0 ? Number(g.step) : 1, year: y, description: typeof g.description === 'string' ? g.description : '',
        habit_id: typeof g.habit_id === 'string' && ids.has(g.habit_id) ? g.habit_id : null,
        icon: typeof g.icon === 'string' && g.icon.length <= 16 ? g.icon : '',
        series: typeof g.series === 'string' && g.series.length <= 80 ? g.series : '', // same goal across years (for comparison)
        created_at: g.created_at || nowISO(), archived_at: g.archived_at || null, order: Number.isFinite(g.order) ? g.order : i });
    });

    const s = data.settings || {};
    const settings = {
      theme: ['system', 'light', 'dark'].includes(s.theme) ? s.theme : 'system',
      currency: typeof s.currency === 'string' ? s.currency : '',
      name: typeof s.name === 'string' ? s.name : '',
      csvSeparator: s.csvSeparator === ';' ? ';' : ',',
      lastBackupAt: s.lastBackupAt || null,
      testUntil: C.isISODate(s.testUntil) ? s.testUntil : null,
      freshStartDone: !!s.freshStartDone,
      history2026: !!s.history2026,
      tidy2027: !!s.tidy2027,
    };
    // Sync bookkeeping: when each item last changed, and which items were deleted (so deletions sync too).
    const num = o => { const out = {}; for (const k in (o && typeof o === 'object' ? o : {})) if (Number.isFinite(o[k])) out[k] = o[k]; return out; };
    const st = data.stamps || {}, del = data.deleted || {};
    const stamps = { e: num(st.e), h: num(st.h), g: num(st.g), s: Number.isFinite(st.s) ? st.s : 0 };
    const deleted = { h: num(del.h), g: num(del.g) };
    return { ok: errors.length === 0, errors, data: { version: VERSION, habits, entries, goals, settings, stamps, deleted, pristine: !!data.pristine } };
  }

  /** Flat view of a state, used to detect what changed since the last save. */
  function indexState(state) {
    const h = {}, g = {}, e = {};
    state.habits.forEach(x => (h[x.id] = JSON.stringify(x)));
    state.goals.forEach(x => (g[x.id] = JSON.stringify(x)));
    for (const hid in state.entries) for (const d in state.entries[hid]) e[hid + '|' + d] = state.entries[hid][d];
    return { h, g, e, s: JSON.stringify(state.settings) };
  }

  // ---------- Store ----------
  const listeners = [];
  const Store = {
    state: null,
    lastError: null,
    onChange(fn) { listeners.push(fn); },
    emit(meta) { listeners.forEach(fn => fn(meta)); },

    load() {
      let raw = null;
      try { raw = root.localStorage.getItem(KEY); } catch (e) { this.lastError = e; }
      if (raw) {
        try {
          const parsed = JSON.parse(raw), v = validate(parsed);
          if (v.data) {
            this.state = v.data;
            if (this.migrate(parsed.version || 1)) this.persist();
            this.prevIndex = indexState(this.state);
            return { fresh: false, warnings: v.errors };
          }
        } catch (e) { this.lastError = e; }
        // Never silently overwrite unreadable data: keep a copy.
        try { root.localStorage.setItem(KEY + '.corrupt.' + Date.now(), raw); } catch (_) {}
      }
      this.state = seed();
      this.prevIndex = indexState(this.state);
      this.persist();
      return { fresh: true, warnings: [] };
    },

    /** Record what changed since the last save (per habit, goal, entry, settings), incl. deletions. */
    stampChanges() {
      const now = Date.now(), cur = indexState(this.state), prev = this.prevIndex || cur, st = this.state.stamps, del = this.state.deleted;
      let changed = false;
      for (const k of ['h', 'g']) {
        for (const id in cur[k]) if (cur[k][id] !== prev[k][id]) { st[k][id] = now; changed = true; }
        for (const id in prev[k]) if (!(id in cur[k])) { del[k][id] = now; delete st[k][id]; changed = true; }
      }
      const gone = new Set(Object.keys(prev.h).filter(id => !(id in cur.h)));
      for (const key of new Set([...Object.keys(cur.e), ...Object.keys(prev.e)])) {
        if (gone.has(key.split('|')[0])) { delete st.e[key]; continue; }
        if (cur.e[key] !== prev.e[key]) { st.e[key] = now; changed = true; }
      }
      if (cur.s !== prev.s) { st.s = now; changed = true; }
      if (changed) this.state.pristine = false;
      this.prevIndex = cur;
    },

    /** Replace local data with the result of a sync. Not stamped: these changes came from the cloud. */
    applySynced(data) {
      const v = validate(data);
      if (!v.data) return false;
      this.state = v.data;
      this.state.pristine = false;
      this.prevIndex = indexState(this.state);
      return this.commit({ type: 'sync', fromSync: true });
    },

    /** Upgrade data saved by older versions. Returns true if anything changed. */
    migrate(fromVersion) {
      if (fromVersion >= VERSION) return false;
      const s = this.state, today = C.todayISO();
      if (fromVersion < 3) {
        // v3 renames reading to "Read / listen" (only if the user hasn't renamed them already).
        s.habits.forEach(h => { if (h.name === 'Read 10 min') h.name = 'Read / listen 10 min'; });
        s.goals.forEach(g => { if (g.name === 'Read 6 books') g.name = 'Read / listen to 6 books'; });
      }
      if (fromVersion < 2) {
        // v2 adds habit-linked goals and the 2026 test period.
        const year = Number(today.slice(0, 4));
        const have = new Set(s.goals.filter(g => g.year === year && g.habit_id).map(g => g.habit_id));
        const add = linkedGoals(s.habits.filter(h => !h.archived_at), year, Math.max(-1, ...s.goals.map(g => g.order)) + 1).filter(g => !have.has(g.habit_id));
        s.goals.push(...add);
        if (!s.settings.testUntil && !s.settings.freshStartDone && today <= TEST_UNTIL) s.settings.testUntil = TEST_UNTIL;
      }
      s.version = VERSION;
      return true;
    },

    // ----- test period / fresh start -----
    inTestPeriod() { const s = this.state.settings; return !!s.testUntil && !s.freshStartDone; },
    /** First open after the test period ends → the UI offers a fresh start. */
    freshStartDue() { const s = this.state.settings; return !!s.testUntil && !s.freshStartDone && C.todayISO() > s.testUntil; },
    /** Wipe habits/entries/goals and start again. Personal settings are kept; a snapshot allows undo. */
    resetAll(start) {
      this.snapshot();
      const keep = this.state.settings;
      const fresh = seed(C.todayISO(), start);
      fresh.deleted = this.state.deleted; // keep earlier deletions so other devices can't bring those items back
      fresh.settings = { ...fresh.settings, theme: keep.theme, currency: keep.currency, name: keep.name, csvSeparator: keep.csvSeparator,
        lastBackupAt: keep.lastBackupAt, testUntil: null, freshStartDone: true };
      this.state = fresh;
      return this.commit({ type: 'import' });
    },
    /** One-time setup for the real start: ends the test period (start 1 Jan 2027) and adds the 2026 results
        from the user's previous app as 2026 goals. Each is linked (series) to its 2027 goal or its habit for comparison. */
    prepare2027() {
      if (this.state.settings.history2026) return false;
      if (this.inTestPeriod()) { this.startForReal('2027-01-01'); }
      const s = this.state, pool = s.goals.filter(g => g.year === 2027 && !g.archived_at);
      const hName = g => { const h = g.habit_id && this.habit(g.habit_id); return h ? h.name : ''; };
      let order = Math.max(-1, ...s.goals.map(g => g.order)) + 1;
      for (const x of HISTORY_2026) {
        let series = '', icon = '';
        if (x.habit) {
          const h = s.habits.find(h => !h.archived_at && x.habit.test(h.name));
          if (h) { series = 'h:' + h.id; icon = h.icon; }
        } else {
          const m = pool.find(g => x.match(g, hName(g)));
          if (m) { pool.splice(pool.indexOf(m), 1); m.series = m.series || m.id; series = m.series; icon = m.icon || (this.habit(m.habit_id) || {}).icon || ''; }
        }
        const id = uid() + 'p' + order;
        s.goals.push({ id, name: x.name, target_value: x.target, current_value: x.value, unit: x.unit, currency: !!x.currency, step: x.step || 1,
          year: 2026, habit_id: null, description: 'From your previous app', icon, series: series || id,
          created_at: '2026-01-01T12:00:00.000Z', archived_at: null, order: order++ });
      }
      s.settings.history2026 = true;
      return this.commit({ type: 'import' });
    },
    /** One-time tidy-up of the 2027 goals (the user's wishes): "Read 6 books" (reading only), running in 0.5 km steps. */
    tidy2027() {
      if (this.state.settings.tidy2027) return false;
      this.state.goals.filter(g => g.year >= 2027).forEach(g => {
        if (g.name === 'Read / listen to 6 books') g.name = 'Read 6 books';
        if (/^Run\b/i.test(g.name) && g.unit === 'km' && g.step === 1) g.step = 0.5;
      });
      this.state.settings.tidy2027 = true;
      return this.commit({ type: 'goal' });
    },
    keepTestData() { this.state.settings.freshStartDone = true; return this.commit({ type: 'settings' }); },
    /** End the test period but keep the setup: active habits and goals stay (names, icons, order, targets, links),
        all records and archived items are removed, habits start on `start`, goals move to that year at 0. Snapshot allows undo. */
    startForReal(start) {
      this.snapshot();
      const s = this.state, year = Number(start.slice(0, 4));
      s.habits = s.habits.filter(h => !h.archived_at);
      s.habits.forEach(h => { h.created_at = start; });
      s.entries = {};
      const ids = new Set(s.habits.map(h => h.id));
      const live = s.goals.filter(g => !g.archived_at);
      const years = [...new Set(live.map(g => g.year))].filter(y => y <= year).sort();
      const src = years.length ? years[years.length - 1] : year; // the newest set of goals up to that year (normally the test year)
      s.goals = live.filter(g => g.year === src);
      s.goals.forEach(g => { g.year = year; g.current_value = 0; if (g.habit_id && !ids.has(g.habit_id)) g.habit_id = null; });
      s.settings.testUntil = null; s.settings.freshStartDone = true;
      s.pristine = false;
      return this.commit({ type: 'import' });
    },
    /** Test period only: fill the year so far with random history so statistics can be explored. */
    fillSampleData() {
      this.snapshot();
      const s = this.state, today = C.todayISO(), from = today.slice(0, 4) + '-01-01';
      const rates = [0.9, 0.75, 0.62, 0.45, 0.7, 0.65];
      this.activeHabits().forEach((h, i) => {
        h.created_at = from;
        const e = (s.entries[h.id] = {});
        const rate = rates[i % rates.length];
        for (let d = from; d < today; d = C.addDays(d, 1)) { if (Math.random() < 0.06) continue; e[d] = Math.random() < rate ? 'pass' : 'fail'; }
      });
      return this.commit({ type: 'import' });
    },

    /** Returns true on success. On failure the change stays in memory and the UI warns. */
    persist() {
      try {
        root.localStorage.setItem(KEY, JSON.stringify(this.state));
        this.lastError = null;
        return true;
      } catch (e) {
        this.lastError = e;
        this.emit({ saveError: e });
        return false;
      }
    },

    commit(meta = {}) { if (!meta.fromSync) this.stampChanges(); const ok = this.persist(); this.emit({ ...meta, saved: ok }); return ok; },

    // ----- habits -----
    activeHabits() { return this.state.habits.filter(h => !h.archived_at).sort((a, b) => a.order - b.order); },
    archivedHabits() { return this.state.habits.filter(h => h.archived_at).sort((a, b) => a.order - b.order); },
    allHabits() { return [...this.state.habits].sort((a, b) => a.order - b.order); },
    habit(id) { return this.state.habits.find(h => h.id === id); },
    habitsOn(date) { return this.allHabits().filter(h => C.isActiveOn(h, date)); },

    status(hid, date) { return (this.state.entries[hid] || {})[date] || null; },
    setStatus(hid, date, status) {
      const e = (this.state.entries[hid] = this.state.entries[hid] || {});
      if (status === 'pass' || status === 'fail') e[date] = status; else delete e[date];
      return this.commit({ type: 'entry' });
    },
    /** Tap a status: selects it, or resets to unrecorded if it was already selected. */
    toggleStatus(hid, date, status) { return this.setStatus(hid, date, this.status(hid, date) === status ? null : status); },

    addHabit({ name, icon, created_at }) {
      const order = Math.max(-1, ...this.state.habits.map(h => h.order)) + 1;
      const h = { id: uid(), name: name.trim(), icon: icon || '✅', created_at: created_at || C.todayISO(), archived_at: null, order };
      this.state.habits.push(h); this.commit({ type: 'habit' }); return h;
    },
    updateHabit(id, patch) { Object.assign(this.habit(id), patch); return this.commit({ type: 'habit' }); },
    archiveHabit(id) { return this.updateHabit(id, { archived_at: C.todayISO() }); },
    restoreHabit(id) { return this.updateHabit(id, { archived_at: null }); },
    deleteHabit(id) {
      // Goals counted from this habit keep their final count as a normal (manual) value.
      this.state.goals.filter(g => g.habit_id === id).forEach(g => { g.current_value = this.resolve(g).current_value; g.habit_id = null; });
      this.state.habits = this.state.habits.filter(h => h.id !== id);
      delete this.state.entries[id];
      return this.commit({ type: 'habit' });
    },
    moveHabit(id, dir) {
      const list = this.activeHabits();
      const i = list.findIndex(h => h.id === id), j = i + dir;
      if (i < 0 || j < 0 || j >= list.length) return;
      const a = list[i].order; list[i].order = list[j].order; list[j].order = a;
      if (list[i].order === list[j].order) list.forEach((h, k) => (h.order = k));
      return this.commit({ type: 'habit' });
    },

    // ----- goals -----
    goalsFor(year, archived = false) { return this.state.goals.filter(g => g.year === year && !!g.archived_at === archived).sort((a, b) => a.order - b.order); },
    goal(id) { return this.state.goals.find(g => g.id === id); },
    goalYears() { return [...new Set(this.state.goals.map(g => g.year))].sort(); },
    /** Display copy of a goal. Habit-linked goals get current_value = Pass days of that habit in the goal's year. */
    resolve(g) {
      if (!g.habit_id) return { ...g, linked: false };
      const habit = this.habit(g.habit_id);
      const info = C.linkedGoalInfo(g, habit, this.state.entries, C.todayISO());
      return { ...g, current_value: info.value, linked: true, habit, info };
    },
    resolvedGoals() { return this.state.goals.map(g => this.resolve(g)); },
    addGoal(g) {
      const order = Math.max(-1, ...this.state.goals.map(x => x.order)) + 1;
      const goal = { id: uid(), name: g.name.trim(), target_value: Number(g.target_value) || 0, current_value: Number(g.current_value) || 0,
        unit: g.unit || '', currency: !!g.currency, step: Number(g.step) > 0 ? Number(g.step) : 1, year: g.year, habit_id: g.habit_id || null,
        description: g.description || '', icon: g.icon || '', created_at: nowISO(), archived_at: null, order };
      this.state.goals.push(goal); this.commit({ type: 'goal' }); return goal;
    },
    updateGoal(id, patch) { Object.assign(this.goal(id), patch); return this.commit({ type: 'goal' }); },
    adjustGoal(id, delta) { const g = this.goal(id); if (g.habit_id) return false; return this.updateGoal(id, { current_value: C.round6(Number(g.current_value) + delta) }); },
    deleteGoal(id) { this.state.goals = this.state.goals.filter(g => g.id !== id); return this.commit({ type: 'goal' }); },
    copyGoals(fromYear, toYear) {
      const src = this.goalsFor(fromYear);
      src.forEach(g => this.state.goals.push({ ...g, id: uid(), year: toYear, current_value: 0, created_at: nowISO(), archived_at: null }));
      return this.commit({ type: 'goal' });
    },

    // ----- settings -----
    setSetting(key, value) { this.state.settings[key] = value; return this.commit({ type: 'settings' }); },

    // ----- backup -----
    exportData() {
      return { app: 'habit-tracker', version: VERSION, exported_at: nowISO(), ...JSON.parse(JSON.stringify(this.state)) };
    },
    snapshot() { try { root.localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(this.state)); } catch (_) {} },
    replaceAll(data) {
      this.snapshot();
      const old = this.state.deleted;
      for (const k of ['h', 'g']) data.deleted[k] = { ...old[k], ...data.deleted[k] };
      this.state = data;
      return this.commit({ type: 'import' });
    },
    /** Merge by id. Same habit + same date keeps exactly one record (the backup's value). */
    merge(data) {
      this.snapshot();
      const s = this.state;
      for (const h of data.habits) { const i = s.habits.findIndex(x => x.id === h.id); if (i >= 0) s.habits[i] = h; else s.habits.push(h); }
      for (const hid in data.entries) s.entries[hid] = { ...(s.entries[hid] || {}), ...data.entries[hid] };
      for (const g of data.goals) { const i = s.goals.findIndex(x => x.id === g.id); if (i >= 0) s.goals[i] = g; else s.goals.push(g); }
      return this.commit({ type: 'import' });
    },
    reloadFromStorage() { this.load(); this.emit({ type: 'external' }); },
  };

  root.Store = Store;
  root.StoreInternals = { seed, validate, indexState, KEY, SNAPSHOT_KEY, TEST_UNTIL, LINKED, HISTORY_2026 };
})(window);
