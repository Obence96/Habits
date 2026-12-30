/* Pure calculations — no DOM, no storage. Habit statistics never read goals.
   The only bridge is opt-in: a goal may be linked to a habit and count its passes (linkedGoalInfo). */
(function (root) {
  'use strict';

  // ---------- Dates (local calendar days as 'YYYY-MM-DD') ----------
  const pad = n => String(n).padStart(2, '0');
  const toISO = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parseISO = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
  const todayISO = (now = new Date()) => toISO(now);
  const addDays = (s, n) => { const d = parseISO(s); d.setDate(d.getDate() + n); return toISO(d); };
  const daysBetween = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 864e5);
  const isISODate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && toISO(parseISO(s)) === s;
  const monthRange = (y, m) => ({ from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(new Date(y, m, 0).getDate())}` });
  const yearRange = y => ({ from: `${y}-01-01`, to: `${y}-12-31` });
  const minDate = (a, b) => (a < b ? a : b);
  const maxDate = (a, b) => (a > b ? a : b);
  function eachDay(from, to, fn) { for (let d = from; d <= to; d = addDays(d, 1)) fn(d); }

  // ---------- Habits ----------
  // A habit is active from created_at through archived_at (inclusive), or forever if not archived.
  const isActiveOn = (h, date) => date >= h.created_at && (!h.archived_at || date <= h.archived_at);
  const pct = (p, f) => (p + f > 0 ? (p / (p + f)) * 100 : null);

  /** Recorded entries for one habit that count for statistics: in range, active, not in the future. */
  function countedEntries(h, entries, from, to, today) {
    const e = entries[h.id] || {};
    const out = [];
    for (const d in e) {
      if (d < from || d > to || d > today || !isActiveOn(h, d)) continue;
      if (e[d] === 'pass' || e[d] === 'fail') out.push([d, e[d]]);
    }
    return out.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  }

  function habitCounts(h, entries, from, to, today) {
    let passes = 0, fails = 0;
    for (const [, s] of countedEntries(h, entries, from, to, today)) s === 'pass' ? passes++ : fails++;
    return { passes, fails, pct: pct(passes, fails) };
  }

  /** Totals across habits — computed from individual entries, not averaged daily percentages. */
  function totals(habits, entries, from, to, today) {
    let passes = 0, fails = 0;
    for (const h of habits) { const c = habitCounts(h, entries, from, to, today); passes += c.passes; fails += c.fails; }
    return { passes, fails, pct: pct(passes, fails) };
  }

  function dayStats(habits, entries, date) {
    let total = 0, passed = 0, failed = 0;
    for (const h of habits) {
      if (!isActiveOn(h, date)) continue;
      total++;
      const s = (entries[h.id] || {})[date];
      if (s === 'pass') passed++; else if (s === 'fail') failed++;
    }
    return { date, total, passed, failed, unrecorded: total - passed - failed, pct: pct(passed, failed) };
  }

  /** One dayStats per day in [from, min(to, today)]. */
  function dailySeries(habits, entries, from, to, today) {
    const out = [];
    const end = minDate(to, today);
    if (from > end) return out;
    eachDay(from, end, d => out.push(dayStats(habits, entries, d)));
    return out;
  }

  function avgDailyPct(series) {
    const v = series.filter(s => s.pct !== null).map(s => s.pct);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  }

  function periodStats(habits, entries, from, to, today) {
    const t = totals(habits, entries, from, to, today);
    const series = dailySeries(habits, entries, from, to, today);
    return { ...t, avgDaily: avgDailyPct(series), recordedDays: series.filter(s => s.pct !== null).length, series };
  }

  function monthlyBreakdown(habits, entries, year, today) {
    const out = [];
    for (let m = 1; m <= 12; m++) {
      const r = monthRange(year, m);
      const t = totals(habits, entries, r.from, r.to, today);
      out.push({ year, month: m, ...t, avgDaily: avgDailyPct(dailySeries(habits, entries, r.from, r.to, today)) });
    }
    return out;
  }

  function bestWorst(list, key = 'pct') {
    const withData = list.filter(x => x[key] !== null && x[key] !== undefined);
    if (!withData.length) return { best: null, worst: null };
    let best = withData[0], worst = withData[0];
    for (const x of withData) { if (x[key] > best[key]) best = x; if (x[key] < worst[key]) worst = x; }
    return { best, worst: withData.length > 1 ? worst : null };
  }

  /** Runs of consecutive calendar days with the same status. Unrecorded days break runs. */
  function streakInfo(h, entries, from, to, today) {
    const list = countedEntries(h, entries, from, to, today);
    let cur = null;
    const runs = [];
    for (const [d, s] of list) {
      if (cur && cur.status === s && addDays(cur.end, 1) === d) { cur.end = d; cur.length++; }
      else { cur = { status: s, start: d, end: d, length: 1 }; runs.push(cur); }
    }
    const none = { length: 0, start: null, end: null };
    let longestPass = none, longestFail = none;
    for (const r of runs) {
      if (r.status === 'pass' && r.length > longestPass.length) longestPass = r;
      if (r.status === 'fail' && r.length > longestFail.length) longestFail = r;
    }
    return { longestPass, longestFail, runs };
  }

  /**
   * Current successful streak: consecutive Pass days ending today, or ending at the most
   * recent recorded day if today is not recorded yet.
   * state: 'active'  – includes today
   *        'pending' – ends yesterday, today not recorded yet (still alive)
   *        'broken'  – most recent record is a Fail, or there is an unrecorded gap since
   *        'none'    – no records at all
   */
  function currentStreak(h, entries, today) {
    const list = countedEntries(h, entries, '0000-01-01', today, today);
    if (!list.length) return { length: 0, state: 'none', end: null };
    const [lastDate, lastStatus] = list[list.length - 1];
    if (lastStatus === 'fail') return { length: 0, state: 'broken', end: lastDate };
    let length = 1;
    for (let i = list.length - 2; i >= 0; i--) {
      if (list[i][1] === 'pass' && addDays(list[i][0], 1) === list[i + 1][0]) length++; else break;
    }
    const state = lastDate === today ? 'active' : lastDate === addDays(today, -1) ? 'pending' : 'broken';
    return { length, state, end: lastDate };
  }

  /** Best value of a per-habit metric across habits (returns {habit, value}). */
  function bestAcross(habits, fn) {
    let best = null;
    for (const h of habits) { const v = fn(h); if (v && v.length > 0 && (!best || v.length > best.value.length)) best = { habit: h, value: v }; }
    return best;
  }

  function habitYearlyBreakdown(h, entries, fromYear, toYear, today) {
    const out = [];
    for (let y = fromYear; y <= toYear; y++) { const r = yearRange(y); out.push({ year: y, ...habitCounts(h, entries, r.from, r.to, today) }); }
    return out;
  }

  function habitMonthlyBreakdown(h, entries, from, to, today) {
    const out = [];
    let [y, m] = from.split('-').map(Number);
    const [ty, tm] = to.split('-').map(Number);
    while (y < ty || (y === ty && m <= tm)) {
      const r = monthRange(y, m);
      out.push({ year: y, month: m, ...habitCounts(h, entries, maxDate(r.from, from), minDate(r.to, to), today) });
      m++; if (m > 12) { m = 1; y++; }
    }
    return out;
  }

  /** Colour bucket for a daily success percentage. */
  const heatLevel = p => (p === null || p === undefined ? 'none' : p >= 80 ? 'high' : p >= 60 ? 'mid' : 'low');
  /** Colour bucket for bar charts (months/years are averages, so a little more lenient): green ≥ 75%, yellow 50–74%, red < 50%. */
  const barLevel = p => (p === null || p === undefined ? 'none' : p >= 75 ? 'high' : p >= 50 ? 'mid' : 'low');

  // ---------- Goals (independent of habits) ----------
  const round6 = v => Math.round(v * 1e6) / 1e6;
  const goalPct = g => (Number(g.target_value) > 0 ? (Number(g.current_value) / Number(g.target_value)) * 100 : null);
  const goalDone = g => Number(g.target_value) > 0 && Number(g.current_value) >= Number(g.target_value);

  function goalSummary(goals) {
    const count = goals.length;
    const completed = goals.filter(goalDone).length;
    const inProgress = goals.filter(g => !goalDone(g) && Number(g.current_value) > 0).length;
    const withTarget = goals.filter(g => goalPct(g) !== null);
    // Overall progress: average of goal percentages, each counted up to 100% so one
    // over-achieved goal does not hide the others. Stored values are never capped.
    const overall = withTarget.length ? withTarget.reduce((a, g) => a + Math.min(100, goalPct(g)), 0) / withTarget.length : null;
    return { count, completed, inProgress, notStarted: count - completed - inProgress, overall };
  }

  // ---------- Habit-linked goals (opt-in per goal; one direction only) ----------
  // A goal with habit_id counts the Pass days of that habit within the goal's year.
  // Habit statistics never read goals, so goals cannot influence habits.
  const daysInYear = y => daysBetween(`${y}-01-01`, `${y}-12-31`) + 1;
  function linkedGoalInfo(g, habit, entries, today) {
    const r = yearRange(g.year);
    const value = habit ? habitCounts(habit, entries, r.from, r.to, today).passes : Number(g.current_value) || 0;
    // Days still available to record a pass: today (if not yet recorded) + every later day of the year.
    let daysLeft = 0;
    if (today < r.from) daysLeft = daysInYear(g.year);
    else if (today <= r.to) {
      daysLeft = daysBetween(today, r.to);
      const s = habit ? (entries[habit.id] || {})[today] : null;
      if (!s) daysLeft++;
    }
    const toGo = Math.max(0, Number(g.target_value) - value);
    return { value, daysLeft, toGo, reachable: toGo <= daysLeft, daysInYear: daysInYear(g.year) };
  }

  /**
   * Pace: where a goal would be today if its target were spread evenly from `start` (1 Jan, or a later
   * habit/goal start) to 31 Dec. Days before today count as used; today counts only if todayDone.
   * Returns null outside that window or without a target.
   */
  function goalPace(g, value, today, { start = null, todayDone = false } = {}) {
    const r = yearRange(g.year), target = Number(g.target_value);
    const from = start && start > r.from ? start : r.from;
    if (!(target > 0) || from > r.to || today < from || today > r.to) return null;
    const total = daysBetween(from, r.to) + 1;
    const elapsed = daysBetween(from, today) + (todayDone ? 1 : 0);
    const daysLeft = total - elapsed;
    const expected = (target * elapsed) / total;
    const toGo = Math.max(0, target - value);
    return { expected, diff: value - expected, daysLeft, perWeek: daysLeft > 0 ? (toGo / daysLeft) * 7 : null };
  }

  /** For a needed rate below 1 a week: "1 every N weeks" (N rounded, at least 1). null otherwise. */
  const everyNWeeks = perWeek => (perWeek > 0 && perWeek < 1 ? Math.max(1, Math.round(1 / perWeek)) : null);

  // ---------- Year-End Review (two independent sections) ----------
  function yearReview(habits, entries, goals, year, today) {
    const r = yearRange(year);
    const relevant = habits.filter(h => h.created_at <= r.to && (!h.archived_at || h.archived_at >= r.from));
    const t = totals(relevant, entries, r.from, r.to, today);
    const perHabit = relevant.map(h => ({ habit: h, ...habitCounts(h, entries, r.from, r.to, today), streaks: streakInfo(h, entries, r.from, r.to, today) }));
    const bw = bestWorst(perHabit);
    const months = monthlyBreakdown(relevant, entries, year, today);
    const bwm = bestWorst(months);
    const lp = bestAcross(relevant, h => streakInfo(h, entries, r.from, r.to, today).longestPass);
    const lf = bestAcross(relevant, h => streakInfo(h, entries, r.from, r.to, today).longestFail);
    const yg = goals.filter(g => g.year === year && !g.archived_at);
    return {
      habits: { ...t, perHabit, bestHabit: bw.best, worstHabit: bw.worst, bestMonth: bwm.best, worstMonth: bwm.worst, months, longestPass: lp, longestFail: lf },
      goals: { list: yg, completed: yg.filter(goalDone), incomplete: yg.filter(g => !goalDone(g)), summary: goalSummary(yg) },
    };
  }

  root.Calc = {
    pad, toISO, parseISO, todayISO, addDays, daysBetween, isISODate, monthRange, yearRange, minDate, maxDate, eachDay,
    isActiveOn, pct, habitCounts, totals, dayStats, dailySeries, avgDailyPct, periodStats, monthlyBreakdown, bestWorst,
    streakInfo, currentStreak, bestAcross, habitYearlyBreakdown, habitMonthlyBreakdown, heatLevel, barLevel,
    round6, goalPct, goalDone, goalSummary, yearReview, daysInYear, linkedGoalInfo, goalPace, everyNWeeks,
  };
})(typeof window !== 'undefined' ? window : globalThis);
