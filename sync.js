/* Cloud sync with Supabase (plain REST, no library).
   One row per user in table app_state holds the whole data document.
   Every device keeps a local copy and merges per item using the stamps recorded by Store,
   so offline edits on phone and laptop combine instead of overwriting each other. */
(function (root) {
  'use strict';
  const SESSION_KEY = 'habitTracker.session';
  const META_KEY = 'habitTracker.syncMeta';
  const CONN_KEY = 'habitTracker.connection';

  // ---------- pure merge (unit-tested in tests.html) ----------
  /** Merge two data documents. Newer stamp wins per habit, goal, day entry and settings; deletions win over older edits. */
  function mergeStates(a, b) {
    const sa = a.stamps || { e: {}, h: {}, g: {}, s: 0 }, sb = b.stamps || { e: {}, h: {}, g: {}, s: 0 };
    const da = a.deleted || { h: {}, g: {} }, db = b.deleted || { h: {}, g: {} };
    const out = { version: Math.max(a.version || 0, b.version || 0), habits: [], entries: {}, goals: [], settings: {},
      stamps: { e: {}, h: {}, g: {}, s: 0 }, deleted: { h: {}, g: {} } };
    for (const k of ['h', 'g']) for (const src of [da[k] || {}, db[k] || {}]) for (const id in src) out.deleted[k][id] = Math.max(out.deleted[k][id] || 0, src[id]);

    const pick = (k, listA, listB) => {
      const byId = new Map();
      for (const x of listA) byId.set(x.id, { item: x, t: sa[k][x.id] || 0 });
      for (const x of listB) { const t = sb[k][x.id] || 0, cur = byId.get(x.id); if (!cur || t > cur.t) byId.set(x.id, { item: x, t }); }
      const res = [];
      for (const [id, { item, t }] of byId) {
        if (out.deleted[k][id] !== undefined && out.deleted[k][id] >= t) continue; // deleted after the last edit
        res.push(JSON.parse(JSON.stringify(item)));
        if (t) out.stamps[k][id] = t;
      }
      return res.sort((x, y) => (x.order - y.order) || (x.id < y.id ? -1 : 1));
    };
    out.habits = pick('h', a.habits || [], b.habits || []);
    out.goals = pick('g', a.goals || [], b.goals || []);
    const habitIds = new Set(out.habits.map(h => h.id));
    out.goals.forEach(g => { if (g.habit_id && !habitIds.has(g.habit_id)) g.habit_id = null; });

    const val = (s, k) => { const [hid, d] = k.split('|'); return ((s.entries || {})[hid] || {})[d]; };
    const keys = new Set();
    for (const s of [a, b]) for (const hid in s.entries || {}) for (const d in s.entries[hid]) keys.add(hid + '|' + d);
    for (const st of [sa, sb]) for (const k in st.e) keys.add(k);
    for (const k of keys) {
      const hid = k.split('|')[0];
      if (!habitIds.has(hid)) continue;
      const ta = sa.e[k] || 0, tb = sb.e[k] || 0;
      const v = tb > ta ? val(b, k) : val(a, k) !== undefined || ta ? val(a, k) : val(b, k);
      const t = Math.max(ta, tb);
      if (t) out.stamps.e[k] = t;
      if (v === 'pass' || v === 'fail') { const d = k.split('|')[1]; (out.entries[hid] = out.entries[hid] || {})[d] = v; }
    }

    const useB = (sb.s || 0) > (sa.s || 0);
    out.settings = JSON.parse(JSON.stringify(useB ? b.settings : a.settings));
    out.stamps.s = Math.max(sa.s || 0, sb.s || 0);
    return out;
  }

  /** Deterministic JSON (sorted keys) for comparing documents. */
  function stable(v) {
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
    return JSON.stringify(v);
  }
  /** The part of the state that is synced (drops device-only flags). */
  const syncable = s => ({ version: s.version, habits: s.habits, entries: s.entries, goals: s.goals, settings: s.settings, stamps: s.stamps, deleted: s.deleted });

  // ---------- storage helpers ----------
  const readJSON = k => { try { return JSON.parse(root.localStorage.getItem(k)); } catch (_) { return null; } };
  const writeJSON = (k, v) => { try { if (v === null) root.localStorage.removeItem(k); else root.localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };

  const Sync = {
    /** 'off' (not configured) | 'signed-out' | 'syncing' | 'ok' | 'offline' | 'error' */
    status: 'off',
    error: null,
    lastSync: null,
    running: false,
    again: false,
    timer: null,
    listeners: [],
    /** Async callback the UI provides for the very first sync when both device and cloud have data. Returns 'cloud' | 'device' | 'merge'. */
    chooseFirstSync: null,
    onChange(fn) { this.listeners.push(fn); },
    emit() { this.listeners.forEach(fn => fn(this)); },

    // ----- connection config: config.js (public URL + anon key), overridable in Settings -----
    get conn() {
      const c = readJSON(CONN_KEY) || {}, d = root.APP_CONFIG || {};
      return { url: (c.url || d.supabaseUrl || '').replace(/\/+$/, ''), key: c.key || d.supabaseAnonKey || '' };
    },
    setConn(url, key) { writeJSON(CONN_KEY, url || key ? { url: url.trim(), key: key.trim() } : null); this.refreshStatus(); },
    configured() { const c = this.conn; return !!(c.url && c.key); },
    get session() { return readJSON(SESSION_KEY); },
    set session(s) { writeJSON(SESSION_KEY, s); },
    get meta() { return readJSON(META_KEY) || {}; },
    set meta(m) { writeJSON(META_KEY, m); },
    signedIn() { return !!(this.session && this.session.refresh_token); },
    get email() { const s = this.session; return s && s.user ? s.user.email : null; },
    refreshStatus() {
      this.status = !this.configured() ? 'off' : !this.signedIn() ? 'signed-out' : navigator.onLine === false ? 'offline' : (this.status === 'off' || this.status === 'signed-out' ? 'ok' : this.status);
      this.emit();
    },

    // ----- HTTP -----
    async http(path, { method = 'GET', body, auth = true, headers = {} } = {}) {
      const c = this.conn;
      const h = { apikey: c.key, 'Content-Type': 'application/json', ...headers };
      if (auth) h.Authorization = 'Bearer ' + (await this.accessToken());
      let res;
      try { res = await fetch(c.url + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }); }
      catch (e) { const err = new Error('No connection'); err.offline = true; throw err; }
      const text = await res.text();
      let json = null; try { json = text ? JSON.parse(text) : null; } catch (_) {}
      if (!res.ok) {
        const err = new Error((json && (json.error_description || json.msg || json.message || json.error)) || `HTTP ${res.status}`);
        err.status = res.status; throw err;
      }
      return json;
    },

    // ----- auth (email + password) -----
    saveSession(j) {
      if (!j || !j.access_token) return false;
      this.session = { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in || 3600) * 1000, user: { id: j.user.id, email: j.user.email } };
      return true;
    },
    async signIn(email, password) {
      const j = await this.http('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password }, auth: false });
      this.saveSession(j);
      this.meta = {}; // new login → treat the next sync as a first sync
      this.status = 'ok'; this.emit();
      return this.syncNow();
    },
    async signUp(email, password) {
      const j = await this.http('/auth/v1/signup', { method: 'POST', body: { email, password }, auth: false });
      if (j && j.access_token) { this.saveSession(j); this.meta = {}; this.status = 'ok'; this.emit(); await this.syncNow(); return { confirmed: true }; }
      return { confirmed: false }; // Supabase sent a confirmation email
    },
    async signOut() {
      try { if (this.signedIn()) await this.http('/auth/v1/logout', { method: 'POST' }); } catch (_) {}
      this.session = null; this.meta = {}; this.lastSync = null;
      this.refreshStatus();
    },
    async accessToken() {
      const s = this.session;
      if (!s) throw Object.assign(new Error('Not signed in'), { status: 401 });
      if (s.expires_at - 60000 > Date.now()) return s.access_token;
      const c = this.conn;
      let res;
      try { res = await fetch(c.url + '/auth/v1/token?grant_type=refresh_token', { method: 'POST', headers: { apikey: c.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: s.refresh_token }) }); }
      catch (e) { throw Object.assign(new Error('No connection'), { offline: true }); }
      const j = await res.json().catch(() => null);
      if (!res.ok || !this.saveSession(j)) { this.session = null; throw Object.assign(new Error('Your login expired — please sign in again.'), { status: 401 }); }
      return this.session.access_token;
    },

    // ----- data -----
    async pull() {
      const rows = await this.http(`/rest/v1/app_state?select=data,rev&user_id=eq.${this.session.user.id}`);
      return rows && rows[0] ? rows[0] : null;
    },
    async insert(data) {
      const rows = await this.http('/rest/v1/app_state', { method: 'POST', headers: { Prefer: 'return=representation' }, body: { user_id: this.session.user.id, data, rev: 1 } });
      return rows[0].rev;
    },
    /** Optimistic update: only succeeds if nobody else wrote since `rev`. Returns new rev or null on conflict. */
    async update(data, rev) {
      const rows = await this.http(`/rest/v1/app_state?user_id=eq.${this.session.user.id}&rev=eq.${rev}`, {
        method: 'PATCH', headers: { Prefer: 'return=representation' }, body: { data, rev: rev + 1, updated_at: new Date().toISOString() } });
      return rows && rows.length ? rows[0].rev : null;
    },

    schedule(delay = 1500) {
      if (!this.signedIn()) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.syncNow(), delay);
    },

    async syncNow() {
      if (!this.configured() || !this.signedIn()) return this.refreshStatus();
      if (this.running) { this.again = true; return; }
      this.running = true; clearTimeout(this.timer);
      this.status = 'syncing'; this.emit();
      const S = root.Store;
      try {
        for (let attempt = 0; attempt < 4; attempt++) {
          const local = syncable(S.state);
          const remote = await this.pull();
          const firstSync = !this.meta.synced;
          if (!remote) {
            // Cloud is empty: upload this device's data.
            const rev = await this.insert(local).catch(e => { if (e.status === 409) return null; throw e; });
            if (rev === null) continue;
            this.meta = { synced: true, rev };
            break;
          }
          let merged;
          if (firstSync && S.state.pristine) merged = remote.data;                     // fresh device → take the cloud
          else if (firstSync && this.chooseFirstSync) {
            const choice = await this.chooseFirstSync(remote.data);
            if (choice === 'cloud') merged = remote.data;
            else if (choice === 'device') merged = this.deviceWins(local, remote.data);
            else if (choice === 'merge') merged = mergeStates(local, remote.data);
            else { this.status = 'ok'; this.error = null; this.running = false; this.emit(); return; } // cancelled: try again later
          } else merged = mergeStates(local, remote.data);

          if (stable(merged) !== stable(local)) S.applySynced(merged);
          if (stable(merged) !== stable(remote.data)) {
            const rev = await this.update(syncable(S.state), remote.rev);
            if (rev === null) continue; // someone else wrote in between → pull again and re-merge
            this.meta = { synced: true, rev };
          } else this.meta = { synced: true, rev: remote.rev };
          break;
        }
        this.status = 'ok'; this.error = null; this.lastSync = new Date();
      } catch (e) {
        this.error = e;
        this.status = e.offline ? 'offline' : e.status === 401 ? 'signed-out' : 'error';
        if (e.status === 401) this.session = null;
      }
      this.running = false;
      this.emit();
      if (this.again) { this.again = false; this.schedule(300); }
    },

    /** "Use this device's data": everything only in the cloud is marked deleted so other devices drop it too. */
    deviceWins(local, remote) {
      const now = Date.now(), out = JSON.parse(JSON.stringify(local));
      const have = { h: new Set(out.habits.map(x => x.id)), g: new Set(out.goals.map(x => x.id)) };
      for (const [k, list] of [['h', remote.habits || []], ['g', remote.goals || []]]) for (const x of list) if (!have[k].has(x.id)) out.deleted[k][x.id] = now;
      // Make every local item newer than anything in the cloud.
      for (const h of out.habits) out.stamps.h[h.id] = now;
      for (const g of out.goals) out.stamps.g[g.id] = now;
      for (const hid in out.entries) for (const d in out.entries[hid]) out.stamps.e[hid + '|' + d] = now;
      for (const k in (remote.stamps || {}).e || {}) if (!(k in out.stamps.e)) out.stamps.e[k] = now;
      out.stamps.s = now;
      return out;
    },

    init() {
      this.refreshStatus();
      if (this.signedIn()) this.syncNow();
    },
  };

  root.Sync = Sync;
  root.SyncInternals = { mergeStates, stable, syncable };
})(window);
