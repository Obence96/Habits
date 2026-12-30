/* UI layer. Renders views from Store state; every change saves immediately. */
(function () {
  'use strict';
  const C = window.Calc, S = window.Store;
  const $ = s => document.querySelector(s);
  const app = $('#app'), dlg = $('#dialog'), tipEl = $('#tooltip');
  const LOC = 'en-GB';

  // ---------- helpers ----------
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtN = (v, max = 2) => new Intl.NumberFormat(LOC, { maximumFractionDigits: max }).format(Number(v) || 0);
  const fmtP = p => (p === null || p === undefined ? '—' : Math.round(p) + '%');
  const fmtD = (iso, o = { day: 'numeric', month: 'short', year: 'numeric' }) => C.parseISO(iso).toLocaleDateString(LOC, o);
  const monthName = (m, style = 'long') => new Date(2000, m - 1, 1).toLocaleDateString(LOC, { month: style });
  const unitOf = g => (g.currency ? S.state.settings.currency || 'currency units' : g.unit);
  const plural = (n, w) => `${fmtN(n)} ${w}${n === 1 ? '' : 's'}`;
  const today = () => C.todayISO();
  const thisYear = () => Number(today().slice(0, 4));
  const EMOJI = '💊 👟 📖 🏋️ 💧 🥗 🧘 🏃 🚴 🏊 😴 🛏️ 🧠 ✍️ 📵 🍎 🥦 🚭 🍷 ☕ 🦷 🧴 🌞 🚶 🎸 🎨 💻 📚 🙏 ❤️ 💪 🧹 💰 📝 🌱 🐕 🧊 🍵 ⏰ ✅'.split(' ');

  const ui = { date: today(), lastToday: today(), flash: null, showArchivedGoals: false, backupDismissed: false, calYear: {} };

  function toast(msg, err = false) {
    const t = document.createElement('div');
    t.className = 'toast' + (err ? ' err' : '');
    t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), err ? 6000 : 2600);
  }

  // ---------- dialogs ----------
  function openDialog(inner, { submit, init } = {}) {
    dlg.innerHTML = `<form method="dialog" novalidate>${inner}</form>`;
    const form = dlg.querySelector('form');
    form.addEventListener('submit', e => {
      e.preventDefault();
      const action = e.submitter ? e.submitter.value : 'ok';
      if (action === 'cancel') return dlg.close();
      if (submit && submit(new FormData(form), action, form) === false) return;
      dlg.close();
    });
    // Enter always means the primary action (never "Archive"/"Cancel" just because it comes first).
    form.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'BUTTON') return;
      e.preventDefault();
      const primary = form.querySelector('.actions .primary');
      if (primary) form.requestSubmit(primary);
    });
    form.addEventListener('click', e => { const b = e.target.closest('[data-emoji]'); if (!b) return; form.querySelectorAll('[data-emoji]').forEach(x => x.classList.toggle('on', x === b)); form.elements.icon.value = b.dataset.emoji; });
    dlg.showModal();
    if (init) init(form);
    const first = form.querySelector('input:not([type=hidden]), select, textarea');
    if (first) { first.focus(); if (first.select) first.select(); }
  }
  function confirmDialog(title, body, ok = 'Confirm', danger = false) {
    return new Promise(resolve => {
      let result = false;
      openDialog(`<h2>${esc(title)}</h2><div class="muted">${body}</div>
        <div class="actions"><button class="btn" value="cancel">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" value="ok">${esc(ok)}</button></div>`,
        { submit: () => { result = true; } });
      dlg.addEventListener('close', () => resolve(result), { once: true });
    });
  }
  const formErr = (form, msg) => { let e = form.querySelector('.form-err'); if (!e) { e = document.createElement('div'); e.className = 'form-err badge fail'; form.querySelector('.actions').before(e); } e.textContent = msg; return false; };

  // ---------- routing ----------
  function route() {
    const h = location.hash.replace(/^#\/?/, '') || 'today';
    const [path, q] = h.split('?');
    const [name, arg] = path.split('/');
    return { name, arg, params: Object.fromEntries(new URLSearchParams(q || '')) };
  }
  const go = path => { location.hash = '#/' + path; };

  function render() {
    const r = route();
    const view = VIEWS[r.name] || VIEWS.today;
    const focusKey = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.fk : null;
    document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('active', a.dataset.route === ({ habit: 'stats', habits: 'settings' }[r.name] || r.name)));
    app.innerHTML = view(r);
    if (focusKey) { const el = app.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`); if (el) el.focus(); }
    ui.flash = null;
    renderSaveState();
  }
  const Y = window.Sync;
  const hhmm = d => d.toLocaleTimeString(LOC, { hour: '2-digit', minute: '2-digit' });
  function syncPill() {
    const map = {
      ok: ['ok', `☁️ ${Y.lastSync ? 'Synced ' + hhmm(Y.lastSync) : 'Synced'}`],
      syncing: ['busy', '☁️ Syncing…'],
      offline: ['warn', '☁️ Offline — saved on phone'],
      error: ['err', '☁️ Sync problem'],
      'signed-out': ['warn', '☁️ Not signed in'],
      off: ['', '📱 This device only'],
    };
    const [cls, text] = map[Y.status] || map.off;
    return `<a class="sync-pill ${cls}" href="#/settings" title="${esc(Y.error ? Y.error.message : '')}">${text}</a>`;
  }
  function renderSaveState() {
    const el = $('#saveState');
    if (!el) return;
    el.innerHTML = S.lastError ? '<span class="err">⚠ Not saved on this device (storage error)</span>' : '';
    const pill = document.querySelector('.today-head .sync-pill');
    if (pill) pill.outerHTML = syncPill();
  }

  // ---------- small components ----------
  const tile = (label, value, hint = '') => `<div class="tile"><div class="label">${label}</div><div class="value">${value}</div>${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
  /** One tile for both counts: green passes / red fails. */
  const pfTile = x => tile('Passes / Fails', `<span class="pf-pass">${fmtN(x.passes)}</span> <span class="pf-sep">/</span> <span class="pf-fail">${fmtN(x.fails)}</span>`, `${fmtN(x.passes + x.fails)} entries`);
  const minibar = p => `<div class="minibar"><i style="width:${p === null ? 0 : Math.min(100, p)}%"></i></div>`;
  function streakBadge(cs) {
    if (cs.state === 'active') return `<span class="badge pass">● ${plural(cs.length, 'day')} · active</span>`;
    if (cs.state === 'pending') return `<span class="badge info">● ${plural(cs.length, 'day')} · record today to continue</span>`;
    if (cs.state === 'broken') return `<span class="badge">${cs.length ? `Broken · last run ${plural(cs.length, 'day')}` : 'Broken · last record was a fail'}</span>`;
    return `<span class="badge">No records yet</span>`;
  }
  const runText = r => (r && r.length ? `${plural(r.length, 'day')}` : '—');
  const runHint = (r, h) => (r && r.length ? `${h ? esc(h.icon + ' ' + h.name) + '<br>' : ''}${fmtD(r.start, { day: 'numeric', month: 'short' })} – ${fmtD(r.end)}` : 'No streak yet');

  function roundTop(x, y, w, h, r) { r = Math.min(r, h, w / 2); return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`; }
  /** Single-series percentage bar chart (0–100% axis; values above 100 are clipped visually only). */
  function barChart(items, label) {
    // Size the drawing to the real card width so text stays readable on a phone.
    const avail = Math.max(260, Math.min(760, (app.clientWidth || 360) - 56));
    const n = items.length || 1, left = 34, slot = Math.max(18, Math.min(64, (avail - left) / n)), top = 10, bottom = 26, H = 170, W = left + n * slot, ph = H - top - bottom;
    let s = `<svg viewBox="0 0 ${W} ${H}" style="max-width:${W * 1.2}px" role="img" aria-label="${esc(label)}">`;
    for (const g of [0, 50, 100]) { const y = top + ph * (1 - g / 100); s += `<line class="gridline" x1="${left}" x2="${W}" y1="${y}" y2="${y}"/><text class="axis-text" x="${left - 8}" y="${y + 4}" text-anchor="end">${g}%</text>`; }
    const short = l => { l = String(l); if (slot < 40) l = l.split(' ')[0]; return slot < 20 ? l.slice(0, 1) : l; };
    items.forEach((it, i) => {
      const x = left + i * slot, bw = Math.min(26, slot * 0.6), bx = x + (slot - bw) / 2;
      s += `<g class="col" data-tip="${esc(it.tip)}"><rect class="colbg" x="${x + 2}" y="${top}" width="${slot - 4}" height="${ph}" rx="6"/>`;
      if (it.value === null) s += `<text class="nodata" x="${x + slot / 2}" y="${top + ph - 6}" text-anchor="middle">–</text>`;
      else { const h = Math.max(2, (ph * Math.min(it.value, 100)) / 100); s += `<path class="bar lv-${C.barLevel(it.value)}" d="${roundTop(bx, top + ph - h, bw, h, 4)}"/>`; }
      s += `<text class="axis-text" x="${x + slot / 2}" y="${H - 8}" text-anchor="middle">${esc(short(it.label))}</text></g>`;
    });
    return `<div class="chart">${s}</svg></div>`;
  }
  const countsTip = (title, c) => `${title}\n${c.pct === null ? 'No records' : `${fmtP(c.pct)} success\n${c.passes} passed · ${c.fails} failed`}`;

  function monthHeatmap(y, m) {
    const r = C.monthRange(y, m), t = today(), all = S.allHabits(), entries = S.state.entries;
    const offset = (C.parseISO(r.from).getDay() + 6) % 7;
    let h = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="hd">${d}</div>`).join('');
    h += '<div class="blank"></div>'.repeat(offset);
    C.eachDay(r.from, r.to, d => {
      const day = Number(d.slice(8));
      if (d > t) { h += `<div class="cell future" data-tip="${esc(fmtD(d, { weekday: 'short', day: 'numeric', month: 'short' }) + '\nFuture')}">${day}</div>`; return; }
      const st = C.dayStats(all, entries, d);
      const tip = `${fmtD(d, { weekday: 'short', day: 'numeric', month: 'short' })}\n${st.pct === null ? 'No records' : `${st.passed} passed · ${st.failed} failed\n${fmtP(st.pct)} success`}`;
      h += `<div class="cell lv-${C.heatLevel(st.pct)} ${d === t ? 'today' : ''}" data-act="goto-day" data-date="${d}" data-tip="${esc(tip)}">${day}</div>`;
    });
    return `<div class="heat">${h}</div>
      <div class="legend"><span><i class="lv-high"></i>High ≥ 80%</span><span><i class="lv-mid"></i>Partial 60–79%</span><span><i class="lv-low"></i>Low &lt; 60%</span><span><i class="lv-none"></i>No records</span></div>`;
  }

  // =====================================================================
  // TODAY
  // =====================================================================
  function greeting() {
    const h = new Date().getHours();
    const g = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
    return S.state.settings.name ? `${g}, ${esc(S.state.settings.name)}` : g;
  }
  /** Habits shown for a date: active that day. A habit archived on that very day is shown only if it has a record. */
  function habitsForDay(d) {
    return S.habitsOn(d).filter(h => !h.archived_at || d < h.archived_at || S.status(h.id, d));
  }

  function relDay(d, t) {
    const n = C.daysBetween(d, t);
    if (n === 0) return 'Today';
    if (n === 1) return 'Yesterday';
    if (n === -1) return 'Tomorrow';
    return fmtD(d, { weekday: 'short', day: 'numeric', month: 'short' });
  }

  function viewToday() {
    const d = ui.date, t = today(), future = d > t, entries = S.state.entries;
    const habits = habitsForDay(d);
    let passed = 0, failed = 0;
    habits.forEach(h => { const s = S.status(h.id, d); if (s === 'pass') passed++; else if (s === 'fail') failed++; });
    const total = habits.length, pending = total - passed - failed, p = C.pct(passed, failed);

    let banner = '';
    if (Y.status === 'signed-out' && !ui.syncDismissed) {
      banner = `<div class="banner no-print">☁️ <span>Sign in to sync with your other devices.</span><span class="spacer"></span><a class="btn sm primary" href="#/settings">Sign in</a><button class="btn sm ghost" data-act="dismiss-sync">Later</button></div>`;
    } else if (Y.status === 'off' && !ui.syncDismissed) {
      banner = `<div class="banner no-print">📱 <span>Data is only on this device. Set up cloud sync in Settings.</span><span class="spacer"></span><button class="btn sm ghost" data-act="dismiss-sync">OK</button></div>`;
    }
    if (future) banner += `<div class="banner">🔭 Future date — you can look, but not record yet.</div>`;
    const firstStart = S.activeHabits().map(h => h.created_at).sort()[0];
    const emptyMsg = !habits.length && firstStart && d < firstStart
      ? `Tracking starts on <b>${fmtD(firstStart, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</b>.<br><a href="#" data-act="goto-day" data-date="${firstStart}">Go to that day</a>`
      : `No habits were active on this date.<br><a href="#/habits">Add a habit</a>`;
    // Before tracking has begun at all (e.g. waiting for 1 January): a countdown instead of the tracking screen.
    if (firstStart && t < firstStart) {
      const n = C.daysBetween(t, firstStart);
      return `
      <div class="today-head"><div class="row" style="align-items:flex-start"><div><div class="sub">${fmtD(t, { weekday: 'long', day: 'numeric', month: 'long' })}</div><h1>${greeting()}</h1></div><span class="spacer"></span>${syncPill()}</div></div>
      ${banner.replace(/<div class="banner">🔭.*$/, '')}
      <div class="card countdown">
        <div class="cd-emoji">🚀</div>
        <div class="cd-num num">${n}</div><div class="muted">${n === 1 ? 'day' : 'days'} to go</div>
        <h2>Tracking starts on ${fmtD(firstStart, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</h2>
        <div class="cd-habits">${S.activeHabits().map(h => `<span>${esc(h.icon)} ${esc(h.name)}</span>`).join('')}</div>
        <div class="row" style="justify-content:center"><a class="btn" href="#/goals">🎯 See your goals</a><a class="btn ghost" href="#/habits">Manage habits</a></div>
      </div>`;
    }

    const rows = habits.map(h => {
      const s = S.status(h.id, d), cs = C.currentStreak(h, entries, t);
      const fl = k => (ui.flash === h.id + k ? ' pop' : '');
      const streak = cs.state === 'active' || cs.state === 'pending' ? `🔥 ${cs.length}-day streak` : cs.state === 'broken' ? 'Streak broken' : 'No records yet';
      return `<div class="habit-row ${s ? 'is-' + s : ''}">
        <a class="habit-icon" href="#/habit/${h.id}" aria-label="Statistics for ${esc(h.name)}">${esc(h.icon)}</a>
        <div class="habit-main"><div class="habit-name">${esc(h.name)} ${h.archived_at ? '<span class="badge">archived</span>' : ''}</div>
          <div class="habit-meta">${streak}</div></div>
        <div class="pf">
          <button class="pass ${s === 'pass' ? 'on' : ''}${fl('pass')}" data-act="mark" data-h="${h.id}" data-s="pass" data-fk="p-${h.id}" ${future ? 'disabled' : ''} aria-pressed="${s === 'pass'}" aria-label="Pass">✓</button>
          <button class="fail ${s === 'fail' ? 'on' : ''}${fl('fail')}" data-act="mark" data-h="${h.id}" data-s="fail" data-fk="f-${h.id}" ${future ? 'disabled' : ''} aria-pressed="${s === 'fail'}" aria-label="Fail">✕</button>
        </div></div>`;
    }).join('');

    // The ring shows how far the day is: green = passed, red = failed, grey = still open.
    const R = 34, CIRC = 2 * Math.PI * R;
    const arc = (n, before, color) => (n && total ? `<circle cx="42" cy="42" r="${R}" fill="none" stroke="${color}" stroke-width="9" stroke-dasharray="${(CIRC * n) / total} ${CIRC}" stroke-dashoffset="${(-CIRC * before) / total}" style="transition:stroke-dasharray .4s ease"/>` : '');
    const ring = `<div class="ring"><svg width="84" height="84" viewBox="0 0 84 84">
        <circle cx="42" cy="42" r="${R}" fill="none" stroke="var(--surface-2)" stroke-width="9"/>
        ${arc(passed, 0, 'var(--pass)')}${arc(failed, passed, 'var(--fail)')}
      </svg><div class="ring-label"><div><b class="num">${total ? `${passed}/${total}` : '—'}</b><span>passed</span></div></div></div>`;

    const end = t; // always the 7 days up to today; tapping a day only selects it
    const week = [];
    for (let i = 6; i >= 0; i--) week.push(C.addDays(end, -i));
    const weekHtml = week.map(wd => {
      const st = C.dayStats(S.allHabits(), entries, wd);
      // Today, while habits are still open, the bar shows progress so far (passed of all), in a neutral colour.
      const open = wd === t && st.unrecorded > 0, v = open ? (st.total ? (st.passed / st.total) * 100 : null) : st.pct;
      const lv = open ? 'prog' : C.heatLevel(v);
      return `<div class="week-day ${wd === d ? 'sel' : ''}" data-act="goto-day" data-date="${wd}">
        <div class="wd">${fmtD(wd, { weekday: 'narrow' })}</div><div class="dn">${Number(wd.slice(8))}</div>
        <div class="bar"><i class="lv-${lv}" style="height:${v === null ? 0 : Math.max(8, v)}%"></i></div>
        <div class="pc">${v === null ? '–' : Math.round(v)}</div></div>`;
    }).join('');
    const wk = C.totals(S.allHabits(), entries, week[0], week[6], t);

    return `
      <div class="today-head">
        <div class="row" style="align-items:flex-start"><div><div class="sub">${fmtD(d, { weekday: 'long', day: 'numeric', month: 'long' })}</div><h1>${greeting()}</h1></div><span class="spacer"></span>${syncPill()}</div>
        <div class="date-strip no-print">
          <button class="btn icon" data-act="day" data-n="-1" aria-label="Previous day">‹</button>
          <label class="date-btn ${d === t ? 'is-today' : ''}">${relDay(d, t)} <span class="faint">▾</span><input type="date" value="${d}" data-change="pick-date" aria-label="Pick a date"></label>
          <button class="btn icon" data-act="day" data-n="1" aria-label="Next day">›</button>
          ${d !== t ? `<button class="btn sm" data-act="goto-day" data-date="${t}">Today</button>` : ''}
        </div>
      </div>
      ${banner}
      <div class="card summary-card">
        ${ring}
        <div style="flex:1;min-width:0">
          <div class="counts">
            <div><i class="dot pass"></i><b class="num">${passed}</b> passed</div>
            <div><i class="dot fail"></i><b class="num">${failed}</b> failed</div>
            <div><i class="dot none"></i><b class="num">${pending}</b> pending</div>
          </div>
          <div class="segbar">${passed ? `<span class="pass" style="flex-grow:${passed}"></span>` : ''}${failed ? `<span class="fail" style="flex-grow:${failed}"></span>` : ''}${pending ? `<span class="none" style="flex-grow:${pending}"></span>` : ''}</div>
        </div>
      </div>
      <div class="card list-card">
        ${rows ? `<div class="habit-list">${rows}</div>` : `<div class="empty">${emptyMsg}</div>`}
        <a class="manage-link" href="#/habits">＋ Add or manage habits</a>
      </div>
      <div class="card">
        <div class="card-head"><h2>Last 7 days</h2><span class="muted num" style="font-size:.85rem">${wk.pct === null ? 'No records' : `${fmtP(wk.pct)} · ${wk.passes} passes`}</span></div>
        <div class="week">${weekHtml}</div>
      </div>
`;
  }

  // =====================================================================
  // STATISTICS
  // =====================================================================
  function statsTabs(active) {
    const t = (k, l) => `<a href="#/stats/${k}" class="${active === k ? 'on' : ''}">${l}</a>`;
    return `<div class="seg">${t('year', 'Yearly')}${t('month', 'Monthly')}${t('overview', 'Overall')}</div>`;
  }
  function viewStats(r) {
    const tab = r.arg || 'year';
    const body = tab === 'month' ? statsMonth(r.params) : tab === 'year' ? statsYear(r.params) : statsOverview();
    return `<div class="page-head"><div><h1>Statistics</h1></div>${statsTabs(tab)}</div>${body}`;
  }

  function statsOverview() {
    const t = today(), habits = S.allHabits(), e = S.state.entries;
    const tot = C.totals(habits, e, '0000-01-01', t, t);
    const per = habits.map(h => ({ h, c: C.habitCounts(h, e, '0000-01-01', t, t), s: C.streakInfo(h, e, '0000-01-01', t, t), cs: C.currentStreak(h, e, t) }));
    const rows = per.map(({ h, c, s, cs }) => `<tr class="link" data-act="open-habit" data-h="${h.id}">
        <td>${esc(h.icon)} ${esc(h.name)} ${h.archived_at ? '<span class="badge">archived</span>' : ''}</td>
        <td class="r"><b>${fmtP(c.pct)}</b></td><td style="width:18%">${minibar(c.pct)}</td>
        <td class="r">${c.passes}</td><td class="r">${c.fails}</td>
        <td>${streakBadge(cs)}</td><td class="r">${runText(s.longestPass)}</td><td class="r">${runText(s.longestFail)}</td></tr>`).join('');
    return `
      <div class="tiles one">
        ${tile('Overall success', fmtP(tot.pct), `${fmtN(tot.passes + tot.fails)} recorded entries`)}
      </div>
      <div class="card" style="margin-top:14px"><div class="card-head"><h2>Habit comparison</h2><span class="muted" style="font-size:.85rem">Tap a habit for details</span></div>
        ${habits.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Habit</th><th class="r">Success</th><th></th><th class="r">Pass</th><th class="r">Fail</th><th>Current streak</th><th class="r">Longest ✓</th><th class="r">Longest ✕</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<div class="empty">No habits yet.</div>'}
      </div>`;
  }

  function statsMonth(p) {
    const t = today();
    const y = Number(p.y) || Number(t.slice(0, 4)), m = Number(p.m) || Number(t.slice(5, 7));
    const r = C.monthRange(y, m), habits = S.allHabits(), e = S.state.entries;
    const ps = C.periodStats(habits, e, r.from, r.to, t);
    const prev = m === 1 ? [y - 1, 12] : [y, m - 1], next = m === 12 ? [y + 1, 1] : [y, m + 1];
    const inMonth = habits.filter(h => h.created_at <= r.to && (!h.archived_at || h.archived_at >= r.from));
    const rows = inMonth.map(h => { const c = C.habitCounts(h, e, r.from, r.to, t); return `<tr class="link" data-act="open-habit" data-h="${h.id}"><td>${esc(h.icon)} ${esc(h.name)}</td><td class="r"><b>${fmtP(c.pct)}</b></td><td style="width:30%">${minibar(c.pct)}</td><td class="r">${c.passes}</td><td class="r">${c.fails}</td></tr>`; }).join('');
    return `
      <div class="row" style="margin-bottom:16px">
        <a class="btn icon" href="#/stats/month?y=${prev[0]}&m=${prev[1]}">‹</a>
        <input class="input" type="month" value="${y}-${C.pad(m)}" data-change="pick-month">
        <a class="btn icon" href="#/stats/month?y=${next[0]}&m=${next[1]}">›</a>
        <h2 style="margin-left:8px">${monthName(m)} ${y}</h2>
      </div>
      <div class="tiles">
        ${tile('Monthly success', fmtP(ps.pct), 'from all entries')}
        ${pfTile(ps)}
      </div>
      <div class="grid grid-2e" style="margin-top:16px">
        <div class="card"><div class="card-head"><h2>Calendar</h2><span class="muted" style="font-size:.85rem">Tap a day to open it</span></div>${monthHeatmap(y, m)}</div>
        <div class="card"><div class="card-head"><h2>Habit breakdown</h2></div>
          ${rows ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Habit</th><th class="r">Success</th><th></th><th class="r">Pass</th><th class="r">Fail</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<div class="empty">No habits were active this month.</div>'}
        </div>
      </div>`;
  }

  function statsYear(p) {
    const t = today(), y = Number(p.y) || Number(t.slice(0, 4));
    const r = C.yearRange(y), habits = S.allHabits(), e = S.state.entries;
    const ps = C.periodStats(habits, e, r.from, r.to, t);
    const months = C.monthlyBreakdown(habits, e, y, t);
    const inYear = habits.filter(h => h.created_at <= r.to && (!h.archived_at || h.archived_at >= r.from));
    const chart = barChart(months.map(x => ({ label: monthName(x.month, 'short'), value: x.pct, tip: countsTip(`${monthName(x.month)} ${y}`, x) })), `Monthly success ${y}`);
    const mrows = months.map(x => `<tr class="link" data-act="open-month" data-y="${y}" data-m="${x.month}"><td>${monthName(x.month)}</td><td class="r"><b>${fmtP(x.pct)}</b></td><td class="r">${x.passes}</td><td class="r">${x.fails}</td></tr>`).join('');
    const hrows = inYear.map(h => { const c = C.habitCounts(h, e, r.from, r.to, t); return `<tr class="link" data-act="open-habit" data-h="${h.id}"><td>${esc(h.icon)} ${esc(h.name)}</td><td class="r"><b>${fmtP(c.pct)}</b></td><td style="width:30%">${minibar(c.pct)}</td><td class="r">${c.passes}</td><td class="r">${c.fails}</td></tr>`; }).join('');
    return `
      <div class="row" style="margin-bottom:16px">
        <a class="btn icon" href="#/stats/year?y=${y - 1}">‹</a><h2 style="min-width:60px;text-align:center" class="num">${y}</h2><a class="btn icon" href="#/stats/year?y=${y + 1}">›</a>
      </div>
      <div class="tiles">
        ${tile('Yearly success', fmtP(ps.pct))}
        ${pfTile(ps)}
      </div>
      <div class="card" style="margin-top:16px"><div class="card-head"><h2>Monthly success</h2><span class="muted" style="font-size:.85rem">“–” = no records</span></div>${chart}</div>
      <div class="grid grid-2e" style="margin-top:16px">
        <div class="card"><div class="card-head"><h2>Months</h2></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Month</th><th class="r">Success</th><th class="r">Pass</th><th class="r">Fail</th></tr></thead><tbody>${mrows}</tbody></table></div></div>
        <div class="card"><div class="card-head"><h2>Habits in ${y}</h2></div>${hrows ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Habit</th><th class="r">Success</th><th></th><th class="r">Pass</th><th class="r">Fail</th></tr></thead><tbody>${hrows}</tbody></table></div>` : '<div class="empty">No habits this year.</div>'}</div>
      </div>`;
  }

  /** Results from before tracking started here (e.g. 2026 from the previous app): goals of this habit's series, or of a goal linked to it. */
  function earlierLine(h) {
    const start = Number(h.created_at.slice(0, 4)), gs = S.state.goals;
    const keys = new Set(['h:' + h.id, ...gs.filter(g => g.habit_id === h.id && g.series).map(g => g.series)]);
    const list = gs.filter(g => !g.habit_id && g.series && keys.has(g.series) && g.year < start && !g.archived_at).sort((a, b) => a.year - b.year);
    return list.length ? `<div class="sub">${list.map(g => `${g.year}: <b class="num">${fmtN(g.current_value)}</b> ${esc(unitOf(g))}`).join(' · ')}</div>` : '';
  }
  function viewHabit(r) {
    const h = S.habit(r.arg);
    if (!h) return `<div class="empty">Habit not found. <a href="#/stats">Back to statistics</a></div>`;
    const t = today(), e = S.state.entries, p = r.params;
    const preset = p.preset || (p.from || p.to ? 'custom' : 'all');
    let from = h.created_at, to = t;
    if (preset === 'year') from = C.maxDate(h.created_at, `${thisYear()}-01-01`);
    if (preset === '90') from = C.maxDate(h.created_at, C.addDays(t, -89));
    if (preset === '30') from = C.maxDate(h.created_at, C.addDays(t, -29));
    if (preset === 'custom') { from = C.isISODate(p.from) ? p.from : h.created_at; to = C.isISODate(p.to) ? p.to : t; }
    if (from > to) [from, to] = [to, from];
    const c = C.habitCounts(h, e, from, to, t), s = C.streakInfo(h, e, from, to, t), cs = C.currentStreak(h, e, t);
    let months = C.habitMonthlyBreakdown(h, e, from, C.minDate(to, t) < from ? from : C.minDate(to, t), t);
    const clipped = months.length > 24; if (clipped) months = months.slice(-24);
    const years = C.habitYearlyBreakdown(h, e, Number(from.slice(0, 4)), Number(C.minDate(to, t).slice(0, 4)) || Number(from.slice(0, 4)), t);
    const pre = (k, l) => `<a href="#/habit/${h.id}?preset=${k}" class="${preset === k ? 'on' : ''}">${l}</a>`;
    const opts = S.allHabits().map(x => `<option value="${x.id}" ${x.id === h.id ? 'selected' : ''}>${esc(x.icon + ' ' + x.name)}${x.archived_at ? ' (archived)' : ''}</option>`).join('');
    return `
      <div class="page-head">
        <div class="row" style="gap:14px"><div class="habit-icon" style="width:52px;height:52px;font-size:26px">${esc(h.icon)}</div>
          <div><h1>${esc(h.name)}</h1><div class="sub">Tracking since ${fmtD(h.created_at)}${h.archived_at ? ` · archived ${fmtD(h.archived_at)}` : ''}</div>${earlierLine(h)}</div></div>
        <div class="row"><select class="input" data-change="switch-habit" aria-label="Switch habit">${opts}</select><button class="btn" data-act="edit-habit" data-h="${h.id}">Edit</button><a class="btn ghost" href="#/stats">← Statistics</a></div>
      </div>
      <div class="row" style="margin-bottom:16px">
        <div class="seg">${pre('all', 'All time')}${pre('year', 'This year')}${pre('90', '90 days')}${pre('30', '30 days')}</div>
        <span class="spacer"></span>
        <label class="row muted" style="font-size:.85rem">From <input class="input" type="date" value="${from}" data-change="habit-range" data-k="from" data-h="${h.id}" data-other="${to}"></label>
        <label class="row muted" style="font-size:.85rem">To <input class="input" type="date" value="${to}" data-change="habit-range" data-k="to" data-h="${h.id}" data-other="${from}"></label>
      </div>
      <div class="tiles">
        ${tile('Success', fmtP(c.pct), `${fmtD(from)} – ${fmtD(to)}`)}
        ${pfTile(c)}
        ${tile('Current streak', cs.state === 'active' || cs.state === 'pending' ? plural(cs.length, 'day') : '0 days', streakBadge(cs))}
        ${tile('Longest success streak', runText(s.longestPass), runHint(s.longestPass))}
        ${tile('Longest failure streak', runText(s.longestFail), runHint(s.longestFail))}
      </div>
      ${habitYearCal(h)}
      <div class="card" style="margin-top:16px"><div class="card-head"><h2>Monthly success</h2>${clipped ? '<span class="muted" style="font-size:.85rem">Last 24 months of the range</span>' : ''}</div>
        ${barChart(months.map(x => ({ label: monthName(x.month, 'short') + (months.length > 12 || x.month === 1 ? " '" + String(x.year).slice(2) : ''), value: x.pct, tip: countsTip(`${monthName(x.month)} ${x.year}`, x) })), 'Monthly success')}</div>
      <div class="grid grid-2e" style="margin-top:16px">
        <div class="card"><div class="card-head"><h2>Yearly success</h2></div>${barChart(years.map(x => ({ label: String(x.year), value: x.pct, tip: countsTip(String(x.year), x) })), 'Yearly success')}</div>
        <div class="card"><div class="card-head"><h2>By month</h2></div><div style="max-height:320px;overflow:auto"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Month</th><th class="r">Success</th><th class="r">Pass</th><th class="r">Fail</th></tr></thead><tbody>
          ${months.slice().reverse().map(x => `<tr><td>${monthName(x.month)} ${x.year}</td><td class="r"><b>${fmtP(x.pct)}</b></td><td class="r">${x.passes}</td><td class="r">${x.fails}</td></tr>`).join('')}</tbody></table></div></div></div>
      </div>`;
  }

  /** One habit's whole year at a glance: 12 small month grids, every day Pass / Fail / not recorded. */
  function habitYearCal(h) {
    const t = today(), e = S.state.entries[h.id] || {};
    const minY = Number(h.created_at.slice(0, 4));
    const maxY = Math.max(minY, Number((h.archived_at && h.archived_at < t ? h.archived_at : t).slice(0, 4)));
    const y = Math.min(maxY, Math.max(minY, ui.calYear[h.id] || maxY));
    const day = d => fmtD(d, { weekday: 'short', day: 'numeric', month: 'short' });
    let months = '';
    for (let m = 1; m <= 12; m++) {
      const r = C.monthRange(y, m);
      let cells = '<b></b>'.repeat((C.parseISO(r.from).getDay() + 6) % 7);
      C.eachDay(r.from, r.to, d => {
        const s = e[d], off = d > t || !C.isActiveOn(h, d);
        const cls = off ? 'x' : s === 'pass' ? 'p' : s === 'fail' ? 'f' : 'n';
        const what = d > t ? 'Future' : off ? 'Not tracked' : s === 'pass' ? '✓ Pass' : s === 'fail' ? '✕ Fail' : 'Not recorded';
        cells += `<i class="${cls}${d === t ? ' t' : ''}" data-tip="${esc(day(d) + '\n' + what)}"></i>`;
      });
      months += `<div class="ycal-m"><div class="mn">${monthName(m, 'short')}</div><div class="ycal-g">${cells}</div></div>`;
    }
    const c = C.habitCounts(h, S.state.entries, `${y}-01-01`, `${y}-12-31`, t);
    const nav = (n, l) => `<button class="btn icon sm" data-act="cal-year" data-h="${h.id}" data-y="${y + n}" ${y + n < minY || y + n > maxY ? 'disabled' : ''} aria-label="${l}">${n < 0 ? '‹' : '›'}</button>`;
    return `<div class="card" style="margin-top:16px">
      <div class="card-head"><h2>Calendar</h2><div class="row" style="gap:6px">${nav(-1, 'Previous year')}<b class="num">${y}</b>${nav(1, 'Next year')}</div></div>
      <div class="ycal">${months}</div>
      <div class="ycal-legend"><span><i class="p"></i>Pass ${c.passes}</span><span><i class="f"></i>Fail ${c.fails}</span><span><i></i>Not recorded</span></div>
    </div>`;
  }

  // =====================================================================
  // YEARLY GOALS (independent system)
  // =====================================================================
  // Each goal gets its own colour (by position on the page) and an icon: chosen one → linked habit's icon → a guess from the name.
  const GOAL_COLORS = ['#257de0', '#7950f2', '#f08c00', '#1098ad', '#e64980', '#74b816'];
  const GOAL_EMOJI = '🎯 📚 🏃 💰 🚶 💪 🥤 ✈️ 🏆 🎓 🏠 🏔️ 🚴 🏊 🧘 🎸 🎨 💻 ✍️ 🌱 ❤️ 🩸 🍎 😴 💧 👟 📖 🏋️ 🥗 💊 🧠 🙏 🐕 🌞 📵 🚭 🍷 ☕ 💶 🎁 ⭐'.split(' ');
  function goalIcon(g) {
    if (g.icon) return g.icon;
    const h = g.habit_id && S.habit(g.habit_id);
    if (h) return h.icon;
    const n = g.name.toLowerCase();
    const guess = [[/plasma|blood|donat/, '🩸'], [/book|read|listen/, '📚'], [/run|marathon|km\b/, '🏃'], [/earn|save|money|invest|salary/, '💰'], [/walk|step/, '🚶'],
      [/exercise|gym|workout|train/, '💪'], [/drink|soda|soft/, '🥤'], [/travel|trip|visit/, '✈️'], [/bike|cycl/, '🚴'], [/swim/, '🏊']];
    const hit = guess.find(([re]) => re.test(n));
    return hit ? hit[1] : (g.currency ? '💰' : '🎯');
  }
  /** Pace for a goal card: linked goals start with their habit; manual goals with the goal's creation day. */
  function paceOf(g) {
    const t = today();
    if (g.linked) return g.habit ? C.goalPace(g, Number(g.current_value), t, { start: g.habit.created_at, todayDone: !!S.status(g.habit.id, t) }) : null;
    const c = String(g.created_at || '').slice(0, 10);
    return C.goalPace(g, Number(g.current_value), t, { start: C.isISODate(c) ? c : null });
  }
  function paceText(g, pace, u) {
    const dec = g.linked || Number(g.target_value) >= 100 ? 0 : 1, f = 10 ** dec;
    const d = Math.round(pace.diff * f) / f;
    const amt = v => (g.linked ? plural(Math.abs(v), 'day') : `${fmtN(Math.abs(v), dec)}${u ? ' ' + esc(u) : ''}`);
    if (d === 0) return '<span class="pace on">● On pace</span>';
    if (d > 0) return `<span class="pace ahead">▲ ${amt(d)} ahead of pace</span>`;
    // Small targets (less than 1 a week needed) read better as "1 every N weeks".
    const w = pace.perWeek, n = C.everyNWeeks(w);
    const need = w === null || w <= 0 ? '' : n ? ` · need 1 every ${n === 1 ? 'week' : n + ' weeks'}`
      : ` · need ${fmtN(w, w < 10 ? 1 : 0)}${g.linked ? ' days' : u ? ' ' + esc(u) : ''} / week`;
    return `<span class="pace behind">▼ ${amt(d)} behind${need}</span>`;
  }
  /** The same goal one year earlier (linked by series), resolved. */
  function prevGoal(g) {
    if (!g.series) return null;
    const p = S.state.goals.find(x => x.series === g.series && x.year === g.year - 1 && !x.archived_at);
    return p ? S.resolve(p) : null;
  }
  function prevLine(g) {
    const p = prevGoal(g);
    if (!p) return '';
    const pp = C.goalPct(p);
    return `<div class="goal-prev">${p.year}: <b class="num">${fmtN(p.current_value)}</b> / ${fmtN(p.target_value)} ${esc(unitOf(p))}${pp === null ? '' : ` · ${fmtP(pp)}`}${C.goalDone(p) ? ' ✓' : ''}</div>`;
  }
  function goalCard(g, i = 0) {
    const p = C.goalPct(g), done = C.goalDone(g), u = unitOf(g);
    const pace = !g.archived_at && !done && p !== null && (!g.linked || g.info.reachable) ? paceOf(g) : null;
    const fl = ui.flash === g.id ? ' pop' : '';
    const sub = g.linked ? `Counted from ${g.habit ? `<a href="#/habit/${g.habit.id}">${esc(g.habit.icon + ' ' + g.habit.name)}</a>` : 'a deleted habit'}` : esc(g.description || '');
    const foot = g.archived_at ? 'Archived'
      : p === null ? 'No target set'
      : done ? '✓ Completed'
      : g.linked ? (g.info.reachable ? `${fmtN(Number(g.target_value) - Number(g.current_value))} to go · ${plural(g.info.daysLeft, 'day')} left` : `Not reachable anymore: only ${plural(g.info.daysLeft, 'day')} left`)
      : `${fmtN(Number(g.target_value) - Number(g.current_value))} to go`;
    const stepLbl = s => (g.step === 1 ? '' : fmtN(g.step));
    return `<div class="card goal ${done ? 'done' : ''} ${g.archived_at ? 'archived' : ''}" style="--gc:${GOAL_COLORS[i % GOAL_COLORS.length]}">
      <div class="goal-top">
        <div class="goal-icon">${esc(goalIcon(g))}</div>
        <div class="goal-title"><div class="goal-name">${esc(g.name)}</div>${sub ? `<div class="goal-sub">${sub}</div>` : ''}</div>
        <button class="btn sm ghost" data-act="edit-goal" data-g="${g.id}">Edit</button>
      </div>
      <div class="goal-nums${fl}"><div class="goal-val num">${fmtN(g.current_value)} <small>/ ${fmtN(g.target_value)} ${esc(u)}</small></div>
        <div class="goal-pct num">${p === null ? '—' : fmtP(p)}</div></div>
      <div class="progress" data-tip="${esc(p === null ? 'No target' : fmtN(p, 1) + '%')}"><i style="width:${p === null ? 0 : Math.min(100, p)}%"></i></div>
      <div class="goal-foot ${done ? 'is-done' : ''}">${foot}</div>
      ${pace ? `<div class="goal-pace">${paceText(g, pace, u)}</div>` : ''}
      ${prevLine(g)}
      ${g.archived_at ? `<div class="goal-actions"><button class="btn sm" data-act="restore-goal" data-g="${g.id}">Restore</button><button class="btn sm danger" data-act="delete-goal" data-g="${g.id}">Delete</button></div>` : g.linked ? '' : `
      <div class="goal-actions">${g.currency ? '' : `
        <button class="btn step" data-act="goal-step" data-g="${g.id}" data-d="-1" data-fk="gm-${g.id}" aria-label="Decrease by ${fmtN(g.step)}">−${stepLbl()}</button>
        <button class="btn step" data-act="goal-step" data-g="${g.id}" data-d="1" data-fk="gp-${g.id}" aria-label="Increase by ${fmtN(g.step)}">+${stepLbl()}</button>`}
        <span class="spacer"></span>
        <button class="btn" data-act="goal-value" data-g="${g.id}">✎ Update</button>
      </div>`}
    </div>`;
  }

  function viewGoals(r) {
    // No goals this year yet but some for next year (e.g. late December after "start for real") → show next year.
    const y = Number(r.params.y) || (!S.goalsFor(thisYear()).length && S.goalsFor(thisYear() + 1).length ? thisYear() + 1 : thisYear());
    const goals = S.goalsFor(y).map(g => S.resolve(g)), archived = S.goalsFor(y, true).map(g => S.resolve(g));
    const sum = C.goalSummary(goals);
    const prevGoals = S.goalsFor(y - 1);
    const years = [...new Set([...S.goalYears(), thisYear(), y])].sort();
    const copy = !goals.length && prevGoals.length
      ? `<div class="banner">📋 <span>No goals for ${y} yet. Copy your ${prevGoals.length} goal${prevGoals.length === 1 ? '' : 's'} from ${y - 1}? Targets are kept, progress starts at 0. ${y - 1} stays unchanged.</span><span class="spacer"></span><button class="btn sm primary" data-act="copy-goals" data-y="${y}">Copy goals…</button></div>` : '';
    const manual = goals.filter(g => !g.linked), linked = goals.filter(g => g.linked);
    const hero = goals.length ? `<div class="card goals-hero">
        <div class="row" style="align-items:flex-end"><div><div class="label">Overall progress</div><div class="big num">${fmtP(sum.overall)}</div></div><span class="spacer"></span>
          <div class="done-count"><b class="num">${sum.completed}</b> of ${sum.count} completed</div></div>
        <div class="progress"><i style="width:${Math.min(100, sum.overall || 0)}%"></i></div></div>` : '';
    return `
      <div class="page-head">
        <div><h1>Yearly Goals</h1></div>
        <div class="row">
          <a class="btn icon" href="#/goals?y=${y - 1}" aria-label="Previous year">‹</a>
          <select class="input" data-change="goal-year">${years.map(x => `<option ${x === y ? 'selected' : ''}>${x}</option>`).join('')}</select>
          <a class="btn icon" href="#/goals?y=${y + 1}" aria-label="Next year">›</a>
          <span class="spacer"></span>
          <button class="btn primary" data-act="add-goal" data-y="${y}">＋ Add goal</button>
        </div>
      </div>
      ${copy}
      ${hero}
      <div class="goals-grid">
        ${manual.map((g, i) => goalCard(g, i)).join('')}
        <button class="goal-add" data-act="add-goal" data-y="${y}">＋ Add a goal for ${y}</button>
      </div>
      ${linked.length ? `<div class="section-title"><h2>🔗 Counted from habits</h2><div class="muted" style="font-size:.85rem;margin-top:2px">Go up by 1 every day you mark the habit Pass</div></div>
        <div class="goals-grid">${linked.map((g, i) => goalCard(g, manual.length + i)).join('')}</div>` : ''}
      ${archived.length ? `<div class="section-title row"><button class="btn ghost" data-act="toggle-archived-goals">${ui.showArchivedGoals ? '▾' : '▸'} Archived goals (${archived.length})</button></div>
        ${ui.showArchivedGoals ? `<div class="goals-grid">${archived.map((g, i) => goalCard(g, i)).join('')}</div>` : ''}` : ''}`;
  }

  function goalForm(g, year) {
    const v = g || { name: '', target_value: '', current_value: 0, unit: '', currency: false, step: 1, year, description: '', habit_id: null };
    const linked = !!v.habit_id;
    const icon0 = g ? goalIcon(g) : '🎯';
    const icons = GOAL_EMOJI.includes(icon0) ? GOAL_EMOJI : [icon0, ...GOAL_EMOJI];
    const habitOpts = S.allHabits().filter(h => !h.archived_at || h.id === v.habit_id)
      .map(h => `<option value="${h.id}" ${h.id === v.habit_id ? 'selected' : ''}>${esc(h.icon + ' ' + h.name)}</option>`).join('');
    openDialog(`<h2>${g ? 'Edit goal' : 'New goal'}</h2>
      <label class="field">Name<input class="input" name="name" value="${esc(v.name)}" required placeholder="e.g. Read 6 books"></label>
      <div class="field" style="display:flex;flex-direction:column;gap:6px;font-size:.85rem;color:var(--muted);font-weight:550">Icon
        <input type="hidden" name="icon" value="${esc(icon0)}">
        <div class="emoji-grid">${icons.map(x => `<button type="button" data-emoji="${x}" class="${x === icon0 ? 'on' : ''}">${x}</button>`).join('')}</div></div>
      <label class="field">Progress
        <select class="input" name="habit_id"><option value="">Update manually (+/−, enter values)</option>${habitOpts ? `<optgroup label="Count Pass days of a habit automatically">${habitOpts}</optgroup>` : ''}</select>
        <span class="faint link-hint" style="font-weight:400" ${linked ? '' : 'hidden'}>Every day you mark this habit Pass in the goal's year counts as 1. Habit statistics are not affected.</span></label>
      <div class="grid grid-2e"><label class="field">Target<input class="input" name="target_value" type="number" step="any" min="0" value="${esc(v.target_value)}" required></label>
        <label class="field">Current value<input class="input" name="current_value" type="number" step="any" value="${esc(v.current_value)}" ${linked ? 'disabled' : ''}></label></div>
      <div class="grid grid-2e"><label class="field">Unit<input class="input" name="unit" value="${esc(v.unit)}" placeholder="books, km…" ${v.currency ? 'disabled' : ''}></label>
        <label class="field">+/− step<input class="input" name="step" type="number" step="any" min="0" value="${esc(v.step)}" ${linked ? 'disabled' : ''}></label></div>
      <label class="row money-row" style="font-size:.9rem" ${linked ? 'hidden' : ''}><input type="checkbox" name="currency" ${v.currency ? 'checked' : ''}> Money goal — use the currency from Settings (${esc(S.state.settings.currency || 'not set yet')})</label>
      <div class="grid grid-2e"><label class="field">Year<input class="input" name="year" type="number" step="1" value="${esc(v.year)}"></label><div></div></div>
      <label class="field">Description (optional)<textarea class="input" name="description" rows="2">${esc(v.description)}</textarea></label>
      <div class="actions">${g ? `<button class="btn danger" value="archive" formnovalidate>${g.archived_at ? 'Restore' : 'Archive'}</button><span class="spacer"></span>` : ''}<button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">${g ? 'Save' : 'Add goal'}</button></div>`,
    {
      init: f => {
        const E = f.elements;
        E.currency.addEventListener('change', () => { E.unit.disabled = E.currency.checked; });
        E.habit_id.addEventListener('change', () => {
          const on = !!E.habit_id.value;
          E.current_value.disabled = on; E.step.disabled = on;
          f.querySelector('.link-hint').hidden = !on; f.querySelector('.money-row').hidden = on;
          if (on) { E.currency.checked = false; E.unit.disabled = false; if (!E.unit.value) E.unit.value = 'days'; }
          else if (g && g.habit_id) E.current_value.value = S.resolve(g).current_value; // switching to manual keeps the count so far
        });
      },
      submit: (fd, action, f) => {
        if (action === 'archive') { S.updateGoal(g.id, { archived_at: g.archived_at ? null : new Date().toISOString() }); toast(g.archived_at ? 'Goal restored' : 'Goal archived'); return; }
        const habit_id = String(fd.get('habit_id') || '') || null;
        const name = String(fd.get('name') || '').trim(), target = Number(fd.get('target_value')), cur = habit_id ? 0 : Number(fd.get('current_value') || 0), yr = Number(fd.get('year')), step = Number(fd.get('step') || 1);
        if (!name) return formErr(f, 'Please enter a name.');
        if (fd.get('target_value') === '' || !Number.isFinite(target) || target < 0) return formErr(f, 'Target must be a number ≥ 0.');
        if (!Number.isFinite(cur)) return formErr(f, 'Current value must be a number.');
        if (!Number.isInteger(yr) || yr < 1900 || yr > 3000) return formErr(f, 'Please enter a valid year.');
        if (habit_id && target > C.daysInYear(yr)) return formErr(f, `${yr} has only ${C.daysInYear(yr)} days.`);
        const data = { name, target_value: target, current_value: cur, unit: String(fd.get('unit') || '').trim(), currency: !habit_id && fd.get('currency') === 'on', step: step > 0 ? step : 1, year: yr, habit_id, icon: String(fd.get('icon') || ''), description: String(fd.get('description') || '').trim() };
        if (g && !habit_id && g.habit_id && !fd.has('current_value')) data.current_value = S.resolve(g).current_value; // unlinking keeps the count
        if (g) S.updateGoal(g.id, data); else S.addGoal(data);
        if (yr !== year) go(`goals?y=${yr}`);
      },
    });
  }

  function goalValueForm(g) {
    const u = unitOf(g);
    openDialog(`<h2>${esc(g.name)}</h2><div class="muted">Currently <b class="num">${fmtN(g.current_value)}</b> / ${fmtN(g.target_value)} ${esc(u)}</div>
      <label class="field">Add to current value<input class="input" name="add" type="number" step="any" placeholder="e.g. 5.2"></label>
      <label class="field">…or set the total to<input class="input" name="set" type="number" step="any" placeholder="${esc(g.current_value)}"></label>
      <div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="ok">Save</button></div>`,
    {
      submit: (fd, a, f) => {
        const add = String(fd.get('add') || '').trim(), set = String(fd.get('set') || '').trim();
        if (set !== '') { const v = Number(set); if (!Number.isFinite(v)) return formErr(f, 'Not a valid number.'); S.updateGoal(g.id, { current_value: v }); }
        else if (add !== '') { const v = Number(add); if (!Number.isFinite(v)) return formErr(f, 'Not a valid number.'); S.adjustGoal(g.id, v); }
        else return formErr(f, 'Enter an amount to add or a new total.');
        ui.flash = g.id; render();
      },
    });
  }

  // =====================================================================
  // YEAR-END REVIEW
  // =====================================================================
  function viewReview(r) {
    const t = today(), y = Number(r.params.y) || thisYear();
    const rv = C.yearReview(S.allHabits(), S.state.entries, S.resolvedGoals(), y, t);
    const H = rv.habits, G = rv.goals;
    const entryYears = Object.values(S.state.entries).flatMap(e => Object.keys(e).map(d => Number(d.slice(0, 4))));
    const years = [...new Set([...entryYears, ...S.goalYears(), thisYear(), y])].sort();
    const hb = x => (x ? `${esc(x.habit.icon + ' ' + x.habit.name)}` : '—');
    // Compared with the same goal one year earlier (linked by series).
    const anyPrev = G.list.some(g => prevGoal(g));
    const vsPrev = g => { const q = prevGoal(g); if (!q) return '<span class="faint">—</span>'; const d = C.round6(Number(g.current_value) - Number(q.current_value));
      return `<span class="${d > 0 ? 'pf-pass' : d < 0 ? 'pf-fail' : 'faint'}">${d > 0 ? '+' : d < 0 ? '−' : '±'}${fmtN(Math.abs(d))}</span>`; };
    return `
      <div class="page-head">
        <div><h1>Year in review · ${y}</h1><div class="sub">Habit statistics and yearly goals for the whole year. Goals marked 🔗 are counted from a habit.</div></div>
        <div class="row no-print"><a class="btn icon" href="#/review?y=${y - 1}">‹</a><select class="input" data-change="review-year">${years.map(x => `<option ${x === y ? 'selected' : ''}>${x}</option>`).join('')}</select><a class="btn icon" href="#/review?y=${y + 1}">›</a><button class="btn" data-act="print">🖨 Print / PDF</button></div>
      </div>
      <div class="review-section-title"><span style="font-size:1.4rem">☀️</span><h2>Daily habits</h2></div>
      <div class="tiles">
        ${tile('Habit success rate', fmtP(H.pct), `${fmtN(H.passes + H.fails)} recorded entries`)}
        ${tile('Successful entries', fmtN(H.passes))}
        ${tile('Best habit', H.bestHabit ? fmtP(H.bestHabit.pct) : '—', hb(H.bestHabit))}
        ${tile('Needs attention', H.worstHabit ? fmtP(H.worstHabit.pct) : '—', hb(H.worstHabit))}
        ${tile('Longest success streak', H.longestPass ? runText(H.longestPass.value) : '—', H.longestPass ? runHint(H.longestPass.value, H.longestPass.habit) : '')}
        ${tile('Longest failure streak', H.longestFail ? runText(H.longestFail.value) : '—', H.longestFail ? runHint(H.longestFail.value, H.longestFail.habit) : '')}
        ${tile('Best month', H.bestMonth ? monthName(H.bestMonth.month) : '—', H.bestMonth ? fmtP(H.bestMonth.pct) : '')}
        ${tile('Worst month', H.worstMonth ? monthName(H.worstMonth.month) : '—', H.worstMonth ? fmtP(H.worstMonth.pct) : '')}
      </div>
      <div class="stack" style="margin-top:16px">
        <div class="card"><div class="card-head"><h2>Monthly success</h2></div>${barChart(H.months.map(x => ({ label: monthName(x.month, 'short'), value: x.pct, tip: countsTip(`${monthName(x.month)} ${y}`, x) })), `Monthly success ${y}`)}</div>
        <div class="card"><div class="card-head"><h2>Habits</h2></div>${H.perHabit.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Habit</th><th class="r">Success</th><th></th><th class="r">Pass</th><th class="r">Fail</th></tr></thead><tbody>
          ${H.perHabit.slice().sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1)).map(x => `<tr><td>${esc(x.habit.icon + ' ' + x.habit.name)}</td><td class="r"><b>${fmtP(x.pct)}</b></td><td style="width:28%">${minibar(x.pct)}</td><td class="r">${x.passes}</td><td class="r">${x.fails}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No habits tracked this year.</div>'}</div>
      </div>
      <div class="review-section-title"><span style="font-size:1.4rem">🎯</span><h2>Yearly goals</h2></div>
      <div class="tiles">
        ${tile('Goals achieved', `${G.completed.length} / ${G.list.length}`)}
        ${tile('Incomplete', G.incomplete.length)}
        ${tile('Overall progress', fmtP(G.summary.overall), 'each goal counts up to 100%')}
      </div>
      <div class="card" style="margin-top:16px">${G.list.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Goal</th><th class="r">Result</th>${anyPrev ? `<th class="r">vs ${y - 1}</th>` : ''}<th class="r">Progress</th><th style="width:30%"></th><th>Status</th></tr></thead><tbody>
        ${G.list.map(g => { const p = C.goalPct(g); return `<tr><td><b>${g.linked ? "🔗 " : ""}${esc(g.name)}</b></td><td class="r num">${fmtN(g.current_value)} / ${fmtN(g.target_value)} ${esc(unitOf(g))}</td>${anyPrev ? `<td class="r num">${vsPrev(g)}</td>` : ''}<td class="r"><b>${fmtP(p)}</b></td><td>${minibar(p)}</td><td>${C.goalDone(g) ? '<span class="badge pass">✓ Achieved</span>' : '<span class="badge">Not reached</span>'}</td></tr>`; }).join('')}
        </tbody></table></div>` : `<div class="empty">No goals for ${y}.</div>`}</div>`;
  }

  // =====================================================================
  // HABIT MANAGEMENT
  // =====================================================================
  function viewHabits() {
    const act = S.activeHabits(), arc = S.archivedHabits(), e = S.state.entries;
    const n = h => Object.keys(e[h.id] || {}).length;
    const row = (h, i, list) => `<div class="manage-row">
      <div class="habit-icon">${esc(h.icon)}</div>
      <div class="habit-main"><div class="habit-name">${esc(h.name)}</div><div class="habit-meta">Since ${fmtD(h.created_at)} · ${plural(n(h), 'record')}${h.archived_at ? ` · archived ${fmtD(h.archived_at)}` : ''}</div></div>
      <div class="manage-actions">${h.archived_at ? `<button class="btn sm" data-act="restore-habit" data-h="${h.id}">Reactivate</button><button class="btn sm danger" data-act="delete-habit" data-h="${h.id}">Delete…</button>`
        : `<button class="btn sm" data-act="edit-habit" data-h="${h.id}">Edit</button>
           <button class="btn sm" data-act="archive-habit" data-h="${h.id}">Archive</button>
           <span class="spacer"></span>
           <button class="btn icon sm" data-act="move-habit" data-h="${h.id}" data-d="-1" data-fk="u-${h.id}" ${i === 0 ? 'disabled' : ''} title="Move up" aria-label="Move up">↑</button>
           <button class="btn icon sm" data-act="move-habit" data-h="${h.id}" data-d="1" data-fk="d-${h.id}" ${i === list.length - 1 ? 'disabled' : ''} title="Move down" aria-label="Move down">↓</button>`}</div>
    </div>`;
    return `
      <div class="page-head"><div><h1>Manage habits</h1><div class="sub">Renaming or archiving never changes past records or statistics.</div></div>
        <button class="btn primary" data-act="add-habit">＋ New habit</button></div>
      <div class="card"><div class="card-head"><h2>Active habits</h2><span class="muted">${act.length}</span></div>
        ${act.length ? act.map((h, i) => row(h, i, act)).join('') : '<div class="empty">No active habits.</div>'}</div>
      <div class="card"><div class="card-head"><h2>Archived</h2><span class="muted">${arc.length}</span></div>
        ${arc.length ? arc.map((h, i) => row(h, i, arc)).join('') : '<div class="empty">Archived habits keep all their history and appear here.</div>'}</div>`;
  }

  function habitForm(h) {
    const v = h || { name: '', icon: '✅', created_at: today() };
    openDialog(`<h2>${h ? 'Edit habit' : 'New habit'}</h2>
      <label class="field">Name<input class="input" name="name" value="${esc(v.name)}" required placeholder="e.g. Stretch 5 min"></label>
      <div class="field" style="display:flex;flex-direction:column;gap:6px;font-size:.85rem;color:var(--muted);font-weight:550">Icon
        <input type="hidden" name="icon" value="${esc(v.icon)}">
        <div class="emoji-grid">${EMOJI.map(x => `<button type="button" data-emoji="${x}" class="${x === v.icon ? 'on' : ''}">${x}</button>`).join('')}</div></div>
      <label class="field">Tracking start date<input class="input" name="created_at" type="date" value="${v.created_at}" required>
        <span class="faint" style="font-weight:400">Days before this date are never counted — not even as fails.</span></label>
      <div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="save">${h ? 'Save' : 'Add habit'}</button></div>`,
    {
      submit: (fd, a, f) => {
        const name = String(fd.get('name') || '').trim(), created_at = String(fd.get('created_at') || '');
        if (!name) return formErr(f, 'Please enter a name.');
        if (!C.isISODate(created_at)) return formErr(f, 'Please pick a valid start date.');
        if (h && h.archived_at && created_at > h.archived_at) return formErr(f, 'Start date must be before the archive date.');
        const icon = String(fd.get('icon') || '✅');
        if (h) { S.updateHabit(h.id, { name, icon, created_at }); toast('Habit updated'); }
        else { S.addHabit({ name, icon, created_at }); toast('Habit added'); }
      },
    });
  }

  // =====================================================================
  // SETTINGS & BACKUP
  // =====================================================================
  function viewSettings() {
    const st = S.state.settings;
    const nEntries = Object.values(S.state.entries).reduce((a, e) => a + Object.keys(e).length, 0);
    const hasSnap = !!localStorage.getItem('habitTracker.preImportSnapshot');
    const th = k => `<button class="${st.theme === k ? 'on' : ''}" data-act="theme" data-v="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`;
    const c = Y.conn;
    let cloud;
    if (!Y.configured()) {
      cloud = `<div class="muted" style="font-size:.9rem">Cloud sync isn't connected yet. Paste your Supabase details (see <b>SETUP.md</b>), or put them in <b>config.js</b> before publishing.</div>
        <label class="field">Supabase project URL<input class="input" id="connUrl" value="${esc(c.url)}" placeholder="https://xxxx.supabase.co" autocomplete="off"></label>
        <label class="field">Anon (public) key<input class="input" id="connKey" value="${esc(c.key)}" placeholder="eyJ…" autocomplete="off"></label>
        <div class="row"><button class="btn primary" data-act="conn-save">Save connection</button></div>`;
    } else if (!Y.signedIn()) {
      cloud = `<div class="muted" style="font-size:.9rem">Sign in with the same account on your phone and laptop, and the data is kept in sync.</div>
        <label class="field">Email<input class="input" id="authEmail" type="email" autocomplete="username" inputmode="email"></label>
        <label class="field">Password<input class="input" id="authPw" type="password" autocomplete="current-password"></label>
        <div class="row"><button class="btn primary" data-act="sign-in">Sign in</button><button class="btn" data-act="sign-up">Create account</button></div>
        ${Y.error && Y.status !== 'off' ? `<div class="badge fail">${esc(Y.error.message)}</div>` : ''}
        <button class="btn sm ghost" data-act="conn-reset" style="align-self:flex-start">Change connection…</button>`;
    } else {
      const label = { ok: '<span class="badge pass">● Synced</span>', syncing: '<span class="badge info">Syncing…</span>', offline: '<span class="badge">Offline — will sync later</span>', error: '<span class="badge fail">Problem</span>' }[Y.status] || '';
      cloud = `<div style="font-size:.92rem">Signed in as <b>${esc(Y.email)}</b> ${label}
          <div class="muted" style="margin-top:4px">${Y.lastSync ? `Last synced ${Y.lastSync.toLocaleString(LOC)}` : 'Not synced yet in this session.'}${Y.status === 'error' && Y.error ? `<br>${esc(Y.error.message)}` : ''}</div></div>
        <div class="row"><button class="btn primary" data-act="sync-now">Sync now</button><button class="btn ghost" data-act="sign-out">Sign out</button></div>
        <div class="faint" style="font-size:.8rem">Changes are saved on this device first and synced automatically when online.</div>`;
    }
    const install = ui.installPrompt ? `<div class="card stack"><h2>Install app</h2><div class="muted" style="font-size:.9rem">Add Habits &amp; Goals to your home screen. It opens full-screen and works offline.</div><div class="row"><button class="btn primary" data-act="install">📲 Install</button></div></div>`
      : window.matchMedia('(display-mode: standalone)').matches ? '' : `<div class="card stack"><h2>Install app</h2><div class="muted" style="font-size:.9rem">In Chrome on Android: menu <b>⋮</b> → <b>Add to Home screen</b> / <b>Install app</b>.</div></div>`;
    return `
      <div class="page-head"><div><h1>Settings</h1></div></div>
      <div class="stack">
        <div class="card stack"><h2>☁️ Cloud sync</h2>${cloud}</div>
        ${install}
        <div class="card stack">
          <h2>Preferences</h2>
          <div class="field" style="display:flex;flex-direction:column;gap:6px;font-size:.85rem;color:var(--muted);font-weight:550">Appearance<div class="seg">${th('system')}${th('light')}${th('dark')}</div></div>
          <label class="field">Your name (for the greeting)<input class="input" value="${esc(st.name)}" data-change="setting" data-k="name" placeholder="optional"></label>
          <label class="field">Currency for money goals<input class="input" value="${esc(st.currency)}" data-change="setting" data-k="currency" list="currencies" placeholder="e.g. HUF, EUR, USD, Ft">
            <datalist id="currencies"><option>HUF</option><option>Ft</option><option>EUR</option><option>€</option><option>USD</option><option>$</option><option>GBP</option><option>CHF</option></datalist></label>
          <label class="field">CSV separator<select class="input" data-change="setting" data-k="csvSeparator"><option value="," ${st.csvSeparator === ',' ? 'selected' : ''}>Comma ( , ) — Google Sheets</option><option value=";" ${st.csvSeparator === ';' ? 'selected' : ''}>Semicolon ( ; ) — Hungarian Excel</option></select></label>
          <a class="btn" href="#/habits" style="align-self:flex-start">🧩 Manage habits</a>
        </div>
        <div class="card stack">
          <h2>Backup &amp; export</h2>
          <div class="muted" style="font-size:.9rem">${S.state.habits.length} habits, ${fmtN(nEntries)} habit records, ${S.state.goals.length} goals on this device. Last export: <b>${st.lastBackupAt ? new Date(st.lastBackupAt).toLocaleString(LOC) : 'never'}</b></div>
          <div class="row"><button class="btn" data-act="export-json">⬇ Export JSON</button>
            <label class="btn">⬆ Import JSON…<input type="file" accept=".json,application/json" data-change="import-json" hidden></label></div>
          <div class="row"><button class="btn" data-act="export-csv-entries">CSV: habits</button><button class="btn" data-act="export-csv-goals">CSV: goals</button></div>
          ${hasSnap ? `<div class="row"><button class="btn sm ghost" data-act="undo-import">↶ Undo last import / reset / sample data</button></div>` : ''}
        </div>
        <div class="card stack">
          <h2>${S.inTestPeriod() ? '🧪 Test mode' : 'Start over'}</h2>
          ${S.inTestPeriod() ? `<div class="muted" style="font-size:.9rem">Until ${fmtD(st.testUntil)} everything is for trying things out. When you're happy with your habits and goals, start for real: they stay exactly as they are, only the test records are cleared.</div>
            <button class="btn primary" data-act="start-real" style="align-self:flex-start">🚀 Start for real on ${fmtD(C.addDays(st.testUntil, 1), { day: 'numeric', month: 'short', year: 'numeric' })}…</button>
            <button class="btn" data-act="sample-data" style="align-self:flex-start">Fill this year with sample history</button>` : ''}
          <button class="btn danger" data-act="reset-all" style="align-self:flex-start">Reset all data…</button>
        </div>
        <div class="faint" style="font-size:.78rem;text-align:center">Time zone: ${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)} · version ${esc(window.APP_VERSION || '')}</div>
      </div>`;
  }

  function download(name, text, type) {
    const blob = new Blob([text], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function csv(rows) {
    const sep = S.state.settings.csvSeparator || ',';
    const q = v => { const s = String(v ?? ''); return /["\n\r]/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s; };
    return '\uFEFF' + rows.map(r => r.map(q).join(sep)).join('\r\n');
  }
  function exportCsvEntries() {
    const rows = [['date', 'habit', 'habit_id', 'status', 'habit_archived']];
    const order = new Map(S.allHabits().map((h, i) => [h.id, i]));
    const list = [];
    for (const h of S.allHabits()) for (const d in S.state.entries[h.id] || {}) list.push([d, h, S.state.entries[h.id][d]]);
    list.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : order.get(a[1].id) - order.get(b[1].id)));
    list.forEach(([d, h, s]) => rows.push([d, h.name, h.id, s, h.archived_at ? 'yes' : 'no']));
    download(`habit-entries-${today()}.csv`, csv(rows), 'text/csv;charset=utf-8');
  }
  function exportCsvGoals() {
    const rows = [['year', 'goal', 'current_value', 'target_value', 'unit', 'progress_percent', 'completed', 'archived', 'counted_from_habit', 'description']];
    S.resolvedGoals().sort((a, b) => a.year - b.year || a.order - b.order).forEach(g => {
      const p = C.goalPct(g);
      rows.push([g.year, g.name, g.current_value, g.target_value, unitOf(g), p === null ? '' : Math.round(p * 10) / 10, C.goalDone(g) ? 'yes' : 'no', g.archived_at ? 'yes' : 'no', g.habit ? g.habit.name : '', g.description]);
    });
    download(`yearly-goals-${today()}.csv`, csv(rows), 'text/csv;charset=utf-8');
  }
  function exportJson() {
    const data = S.exportData();
    data.settings.lastBackupAt = data.exported_at;
    download(`habits-goals-backup-${today()}.json`, JSON.stringify(data, null, 2), 'application/json');
    S.setSetting('lastBackupAt', data.exported_at);
    toast('Backup exported');
  }
  function importJson(file) {
    const reader = new FileReader();
    reader.onerror = () => toast('Could not read the file.', true);
    reader.onload = () => {
      let parsed;
      try { parsed = JSON.parse(reader.result); } catch (e) { return toast('This file is not valid JSON.', true); }
      const v = window.StoreInternals.validate(parsed);
      if (!v.ok) {
        return openDialog(`<h2>Backup can't be imported</h2><div class="muted">Nothing was changed. Problems found:</div>
          <ul style="margin:0;max-height:220px;overflow:auto">${v.errors.slice(0, 30).map(e => `<li>${esc(e)}</li>`).join('')}</ul>
          <div class="actions"><button class="btn primary" value="cancel">OK</button></div>`);
      }
      const d = v.data, n = Object.values(d.entries).reduce((a, e) => a + Object.keys(e).length, 0);
      openDialog(`<h2>Import backup</h2>
        <div class="muted">${parsed.exported_at ? `Exported ${esc(new Date(parsed.exported_at).toLocaleString(LOC))}. ` : ''}Contains <b>${d.habits.length}</b> habits, <b>${fmtN(n)}</b> habit records and <b>${d.goals.length}</b> goals.</div>
        <div style="font-size:.9rem"><b>Replace</b> — your current data is swapped for the backup.<br><b>Merge</b> — items are matched by id; for the same habit and date the backup's value is kept, so nothing is duplicated.</div>
        <div class="faint" style="font-size:.82rem">Either way, a copy of your current data is kept so you can undo from Settings.</div>
        <div class="actions"><button class="btn" value="cancel">Cancel</button><button class="btn" value="merge">Merge</button><button class="btn primary" value="replace">Replace all</button></div>`,
      { submit: (fd, action) => { if (action === 'replace') S.replaceAll(d); else S.merge(d); applyTheme(); toast(action === 'replace' ? 'Backup restored' : 'Backup merged'); } });
    };
    reader.readAsText(file);
  }

  function applyTheme() {
    const t = S.state.settings.theme;
    if (t === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  }

  const VIEWS = { today: viewToday, stats: viewStats, habit: viewHabit, goals: viewGoals, review: viewReview, habits: viewHabits, settings: viewSettings };

  // ---------- actions ----------
  const ACTIONS = {
    mark: el => { ui.flash = el.dataset.h + el.dataset.s; S.toggleStatus(el.dataset.h, ui.date, el.dataset.s); },
    day: el => { ui.date = C.addDays(ui.date, Number(el.dataset.n)); render(); },
    'goto-day': el => { ui.date = el.dataset.date; if (route().name !== 'today') go('today'); else render(); },
    'open-habit': el => go('habit/' + el.dataset.h),
    'open-month': el => go(`stats/month?y=${el.dataset.y}&m=${el.dataset.m}`),
    'cal-year': el => { ui.calYear[el.dataset.h] = Number(el.dataset.y); render(); },
    'dismiss-backup': () => { ui.backupDismissed = true; render(); },
    'export-json': exportJson,
    'export-csv-entries': exportCsvEntries,
    'export-csv-goals': exportCsvGoals,
    'undo-import': async () => {
      if (!(await confirmDialog('Restore previous data?', 'This replaces your current data with the copy saved right before your last import.', 'Restore'))) return;
      try { const v = window.StoreInternals.validate(JSON.parse(localStorage.getItem('habitTracker.preImportSnapshot'))); if (!v.data) throw new Error(); S.state = v.data; S.commit({ type: 'import' }); localStorage.removeItem('habitTracker.preImportSnapshot'); applyTheme(); toast('Previous data restored'); }
      catch (e) { toast('Could not restore the snapshot.', true); }
    },
    theme: el => { S.setSetting('theme', el.dataset.v); applyTheme(); },
    print: () => window.print(),
    'add-habit': () => habitForm(null),
    'edit-habit': el => habitForm(S.habit(el.dataset.h)),
    'move-habit': el => S.moveHabit(el.dataset.h, Number(el.dataset.d)),
    'archive-habit': el => { S.archiveHabit(el.dataset.h); toast('Habit archived — history and statistics are kept'); },
    'restore-habit': el => { S.restoreHabit(el.dataset.h); toast('Habit reactivated'); },
    'delete-habit': async el => {
      const h = S.habit(el.dataset.h), n = Object.keys(S.state.entries[h.id] || {}).length;
      if (await confirmDialog(`Delete “${h.name}” permanently?`, `This also deletes its <b>${n}</b> record${n === 1 ? '' : 's'} and removes it from all statistics. Archiving keeps them — deleting cannot be undone.`, 'Delete forever', true)) { S.deleteHabit(h.id); toast('Habit deleted'); }
    },
    'add-goal': el => goalForm(null, Number(el.dataset.y)),
    'edit-goal': el => goalForm(S.goal(el.dataset.g), S.goal(el.dataset.g).year),
    'goal-step': el => { const g = S.goal(el.dataset.g); ui.flash = g.id; S.adjustGoal(g.id, Number(el.dataset.d) * g.step); },
    'goal-value': el => goalValueForm(S.goal(el.dataset.g)),
    'restore-goal': el => { S.updateGoal(el.dataset.g, { archived_at: null }); toast('Goal restored'); },
    'delete-goal': async el => { const g = S.goal(el.dataset.g); if (await confirmDialog(`Delete “${g.name}”?`, 'The goal and its progress will be removed permanently.', 'Delete', true)) S.deleteGoal(g.id); },
    'toggle-archived-goals': () => { ui.showArchivedGoals = !ui.showArchivedGoals; render(); },
    'copy-goals': async el => {
      const y = Number(el.dataset.y), src = S.goalsFor(y - 1);
      if (await confirmDialog(`Copy ${src.length} goals into ${y}?`, `${src.map(g => '• ' + esc(g.name)).join('<br>')}<br><br>Targets are copied and progress starts at 0. Your ${y - 1} goals stay exactly as they are.`, 'Copy goals')) { S.copyGoals(y - 1, y); toast(`Goals copied to ${y}`); }
    },
    // ----- cloud sync -----
    'dismiss-sync': () => { ui.syncDismissed = true; render(); },
    'conn-save': () => {
      const url = $('#connUrl').value.trim(), key = $('#connKey').value.trim();
      if (!/^https:\/\/.+/.test(url) || key.length < 20) return toast('Please paste the project URL (https://…) and the anon key.', true);
      Y.setConn(url, key); toast('Connection saved'); render();
    },
    'conn-reset': async () => { if (await confirmDialog('Change connection?', 'Removes the saved Supabase URL and key on this device (config.js values are used again if present).', 'Change')) { Y.setConn('', ''); render(); } },
    'sign-in': async el => {
      const email = $('#authEmail').value.trim(), pw = $('#authPw').value;
      if (!email || !pw) return toast('Enter email and password.', true);
      el.disabled = true;
      try { await Y.signIn(email, pw); toast('Signed in'); } catch (e) { toast(e.message || 'Sign-in failed', true); }
      render();
    },
    'sign-up': async el => {
      const email = $('#authEmail').value.trim(), pw = $('#authPw').value;
      if (!email || pw.length < 8) return toast('Enter an email and a password of at least 8 characters.', true);
      el.disabled = true;
      try { const r = await Y.signUp(email, pw); toast(r.confirmed ? 'Account created — signed in' : 'Check your email to confirm the account, then sign in.'); }
      catch (e) { toast(e.message || 'Could not create the account', true); }
      render();
    },
    'sign-out': async () => { if (await confirmDialog('Sign out?', 'Your data stays on this device, but stops syncing until you sign in again.', 'Sign out')) { await Y.signOut(); render(); } },
    'sync-now': async () => { await Y.syncNow(); if (Y.status === 'ok') toast('Synced'); else if (Y.error) toast(Y.error.message, true); },
    install: async () => { const p = ui.installPrompt; if (!p) return; p.prompt(); await p.userChoice.catch(() => {}); ui.installPrompt = null; render(); },
    // ----- test period / reset -----
    'sample-data': async () => {
      if (await confirmDialog('Fill with sample history?', `All habits get random Pass/Fail records from 1 January until yesterday, and their start date moves to 1 January. <b>Your current habit records are replaced.</b> You can undo this in Settings.`, 'Fill sample data')) { S.fillSampleData(); toast('Sample history added — have a look at Statistics'); }
    },
    'reset-all': () => resetDialog(),
    'start-real': () => startRealDialog(),
  };

  /** What "start for real" does, in plain words (used by the Settings button and the New Year dialog). */
  const startRealList = start => {
    const y = Number(start.slice(0, 4)), nh = S.activeHabits().length, ng = S.state.goals.filter(g => !g.archived_at).length;
    return `<ul class="muted" style="margin:0;padding-left:20px;line-height:1.6">
        <li>Your <b>${nh} habits</b> stay as they are and start counting on <b>${fmtD(start, { day: 'numeric', month: 'long', year: 'numeric' })}</b>.</li>
        <li>Your goals stay as they are (names, icons, targets, 🔗 links), move to <b>${y}</b> and start at 0.</li>
        <li><b>All test records are deleted</b>, and so are archived habits and goals.</li>
        <li>Name, currency and theme stay. You can undo this in Settings.</li>
      </ul>`;
  };
  function startRealDialog() {
    const def = C.addDays(S.state.settings.testUntil || today(), 1);
    openDialog(`<h2>🚀 Start for real</h2>${startRealList(def)}
      <label class="field">Start date<input class="input" type="date" name="start" value="${def}" required></label>
      <div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" value="ok">Start for real</button></div>`,
    { submit: (fd, a, f) => {
        const s = String(fd.get('start') || ''); if (!C.isISODate(s)) return formErr(f, 'Pick a valid date.');
        S.startForReal(s); ui.date = today(); toast('All set — see you on ' + fmtD(s, { day: 'numeric', month: 'long' })); go('today');
      } });
  }

  function resetDialog() {
    const t = today(), def = S.inTestPeriod() ? C.addDays(S.state.settings.testUntil, 1) : t;
    openDialog(`<h2>Reset all data</h2>
      <div class="muted">Deletes all habits, habit records and goals, then creates the default 6 habits and ${3 + window.StoreInternals.LINKED.length} goals again. Name, currency, theme and backup file are kept. A copy of the current data is kept, so you can undo this in Settings.</div>
      <label class="field">Habits start counting on<input class="input" type="date" name="start" value="${def}" required>
        <span class="faint" style="font-weight:400">Goals are created for this date's year.</span></label>
      <div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn danger primary" value="ok">Reset everything</button></div>`,
    { submit: (fd, a, f) => { const s = String(fd.get('start') || ''); if (!C.isISODate(s)) return formErr(f, 'Pick a valid date.'); S.resetAll(s); ui.date = t; toast('Fresh start — all data reset'); go('today'); } });
  }

  /** First open after the test period: offer a clean start for the new year. */
  function maybeOfferFreshStart() {
    if (!S.state.settings.history2026) { S.prepare2027(); ui.date = today(); } // one-time real start + 2026 results
    if (!S.state.settings.tidy2027) { S.tidy2027(); return; }
    if (!S.freshStartDue() || dlg.open) return;
    const year = Number(today().slice(0, 4)), start = `${year}-01-01`;
    openDialog(`<h2>🎉 Welcome to ${year}!</h2>
      <div>Your test period has ended. Start the year clean?</div>
      ${startRealList(start)}
      <div class="actions"><button class="btn" value="keep">Keep my test data</button><button class="btn primary" value="fresh">Start fresh for ${year}</button></div>`,
    { submit: (fd, action) => {
        if (action === 'fresh') { S.startForReal(start); toast(`Fresh start for ${year}`); go('today'); }
        else if (action === 'keep') { S.keepTestData(); toast('Test data kept. You can still reset anytime in Settings.'); }
      } });
  }
  const CHANGES = {
    'pick-date': el => { if (C.isISODate(el.value)) { ui.date = el.value; render(); } },
    'pick-month': el => { const [y, m] = el.value.split('-'); if (y && m) go(`stats/month?y=${Number(y)}&m=${Number(m)}`); },
    'switch-habit': el => go('habit/' + el.value),
    'habit-range': el => { if (!C.isISODate(el.value)) return; const from = el.dataset.k === 'from' ? el.value : el.dataset.other, to = el.dataset.k === 'to' ? el.value : el.dataset.other; go(`habit/${el.dataset.h}?from=${from}&to=${to}`); },
    'goal-year': el => go('goals?y=' + el.value),
    'review-year': el => go('review?y=' + el.value),
    setting: el => { S.setSetting(el.dataset.k, el.value.trim()); toast('Saved'); },
    'import-json': el => { if (el.files[0]) importJson(el.files[0]); el.value = ''; },
  };

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const fn = ACTIONS[el.dataset.act];
    if (fn) { e.preventDefault(); fn(el, e); }
  });
  document.addEventListener('change', e => { const el = e.target.closest('[data-change]'); if (el && CHANGES[el.dataset.change]) CHANGES[el.dataset.change](el, e); });

  // Keyboard shortcuts on the Today screen.
  document.addEventListener('keydown', e => {
    if (dlg.open || route().name !== 'today' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { ui.date = C.addDays(ui.date, e.key === 'ArrowLeft' ? -1 : 1); render(); e.preventDefault(); return; }
    if (e.key === 't' || e.key === 'T') { ui.date = today(); render(); return; }
    const m = /^Digit([1-9])$/.exec(e.code);
    if (m && ui.date <= today()) {
      const h = habitsForDay(ui.date)[Number(m[1]) - 1];
      if (h) { const s = e.shiftKey ? 'fail' : 'pass'; ui.flash = h.id + s; S.toggleStatus(h.id, ui.date, s); e.preventDefault(); }
    }
  });

  // Tooltips: hover with a mouse, tap on a touch screen.
  let tipTimer = null;
  const showTip = (el, x, y) => {
    tipEl.textContent = el.dataset.tip; tipEl.hidden = false;
    const w = tipEl.offsetWidth, h = tipEl.offsetHeight;
    tipEl.style.left = Math.max(8, Math.min(innerWidth - w - 8, x - w / 2)) + 'px';
    tipEl.style.top = (y - h - 14 < 8 ? y + 18 : y - h - 14) + 'px';
  };
  document.addEventListener('mouseover', e => {
    if (e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents) return;
    const el = e.target.closest('[data-tip]');
    if (!el) { tipEl.hidden = true; return; }
    showTip(el, e.clientX, e.clientY);
  });
  document.addEventListener('mousemove', e => { if (!tipEl.hidden && !tipTimer) { const el = e.target.closest('[data-tip]'); if (el) showTip(el, e.clientX, e.clientY); } });
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-tip]');
    if (!el || el.closest('[data-act]')) return;
    showTip(el, e.clientX, e.clientY);
    clearTimeout(tipTimer); tipTimer = setTimeout(() => { tipEl.hidden = true; tipTimer = null; }, 2500);
  });
  document.addEventListener('scroll', () => { tipEl.hidden = true; }, { passive: true });

  // Swipe left/right on the Today screen to change the day.
  let touch = null;
  app.addEventListener('touchstart', e => { if (route().name === 'today' && e.touches.length === 1) touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() }; }, { passive: true });
  app.addEventListener('touchend', e => {
    if (!touch) return;
    const dx = e.changedTouches[0].clientX - touch.x, dy = e.changedTouches[0].clientY - touch.y, dt = Date.now() - touch.t;
    touch = null;
    if (Math.abs(dx) > 70 && Math.abs(dy) < 50 && dt < 600) { ui.date = C.addDays(ui.date, dx < 0 ? 1 : -1); ui.slide = dx < 0 ? 'left' : 'right'; render(); }
  }, { passive: true });

  // First sync when both this device and the cloud already have data: let the user decide.
  Y.chooseFirstSync = remote => new Promise(resolve => {
    const n = d => Object.values(d.entries || {}).reduce((a, e) => a + Object.keys(e).length, 0);
    let choice = null;
    openDialog(`<h2>Data found in the cloud</h2>
      <div class="muted">This device and your account both have data. Which should be kept?</div>
      <div class="kv"><dt>☁️ Cloud</dt><dd>${(remote.habits || []).length} habits · ${fmtN(n(remote))} records · ${(remote.goals || []).length} goals</dd>
        <dt>📱 This device</dt><dd>${S.state.habits.length} habits · ${fmtN(n(S.state))} records · ${S.state.goals.length} goals</dd></div>
      <div style="font-size:.88rem"><b>Use cloud</b> replaces this device's data. <b>Use this device</b> replaces the cloud data (other devices follow). <b>Combine</b> keeps both (may show duplicate habits).</div>
      <div class="actions stack-actions"><button class="btn" value="merge">Combine</button><button class="btn" value="device">Use this device</button><button class="btn primary" value="cloud">Use cloud</button></div>`,
    { submit: (fd, action) => { choice = action; } });
    dlg.addEventListener('close', () => resolve(choice), { once: true });
  });

  // ---------- lifecycle ----------
  S.onChange(meta => {
    if (meta.saveError) toast('Could not save on this device — storage is full or blocked.', true);
    if (meta.saveError === undefined) render();
    if (meta.saved && !meta.fromSync) Y.schedule(); // push local changes to the cloud shortly after
  });
  let lastSyncStatus = Y.status;
  Y.onChange(() => {
    const r = route().name;
    if (Y.status !== lastSyncStatus && (r === 'settings' || (r === 'today' && ['off', 'signed-out'].includes(Y.status) !== ['off', 'signed-out'].includes(lastSyncStatus)))) render();
    else renderSaveState();
    lastSyncStatus = Y.status;
    if (Y.status === 'ok') maybeOfferFreshStart();
  });
  window.addEventListener('hashchange', () => { window.scrollTo(0, 0); tipEl.hidden = true; render(); });
  window.addEventListener('storage', e => { if (e.key === window.StoreInternals.KEY && e.newValue) { S.reloadFromStorage(); applyTheme(); } });
  window.addEventListener('online', () => Y.syncNow());
  window.addEventListener('offline', () => Y.refreshStatus());
  function checkDay() { const t = today(); if (t !== ui.lastToday) { if (ui.date === ui.lastToday) ui.date = t; ui.lastToday = t; render(); maybeOfferFreshStart(); } }
  setInterval(checkDay, 30000);
  // Pick up changes made on the other device: when the app comes back to the foreground, and every 2 minutes while open.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { checkDay(); Y.syncNow(); } });
  setInterval(() => { if (!document.hidden) Y.syncNow(); }, 120000);
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); ui.installPrompt = e; if (route().name === 'settings') render(); });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW', e));

  const res = S.load();
  if (res.warnings && res.warnings.length) console.warn('Data warnings:', res.warnings);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  applyTheme();
  render();
  Y.init();
  if (!Y.signedIn()) maybeOfferFreshStart(); // when signed in, wait for the first sync (another device may have done it)
  window.__app = { ui, render };
})();
