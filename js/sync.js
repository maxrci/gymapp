// Gruppen-Server: Anmeldung per Schlüssel, Offline-first-Sync, Gruppendaten.
// Ohne Server (z. B. GitHub Pages) bleibt alles lokal – dieses Modul ist dann inaktiv.

import { state, hooks, applyRemote, saveSettings, onChange, prefsData, applyPrefs, bumpVersion } from './store.js';
import { idx, setCountFrom } from './stats.js';
import { toast } from './ui.js';
import { demoApi, demoGroup, setSummarizer } from './demo.js';
import { cardioKind, MOBILITY_RE } from './compete.js';
import { getDay, applyFoodRemote } from './food.js';

const LS = 'gymlog-srv';
const LS_GROUP = 'gymlog-group';
const empty = () => ({ server: '', token: null, user: null, group: '', cursor: 0, dirty: { workout: {}, routine: {}, food: {} }, tomb: [], profHash: '', profUpdated: 0, prefHash: '', prefsSeen: 0, lastSync: 0 });
let S = load();
setCountFrom(S.user?.countFrom);
let countFromNow = S.user?.countFrom || 0;
let tick = 0;

function load() {
  try { const s = { ...empty(), ...JSON.parse(localStorage.getItem(LS) || '{}') }; s.dirty = { workout: {}, routine: {}, food: {}, ...(s.dirty || {}) }; return s; } catch { return empty(); }
}
const save = () => { try { localStorage.setItem(LS, JSON.stringify(S)); } catch { /* voll */ } };

export const srv = { available: false, info: null, syncing: false, error: '', listeners: new Set() };
const emit = () => srv.listeners.forEach((f) => f());
export const onSync = (f) => srv.listeners.add(f);
export const loggedIn = () => !!S.token;
// DEMO: Arena mit 2 NPCs, solange man nicht bei einem Gruppen-Server angemeldet ist
export const demoOn = () => !S.token && state.settings.arenaDemo !== false;
export const account = () => ({ user: S.user, group: activeGroup()?.name || S.group, lastSync: S.lastSync, pending: pendingCount() });

// ---------- Mehrere Gruppen ----------
const LS_GROUPS = 'gymlog-groups';
let groupsInfo = (() => { try { return JSON.parse(localStorage.getItem(LS_GROUPS) || 'null') || { groups: [], invites: [] }; } catch { return { groups: [], invites: [] }; } })();
export const myGroups = () => groupsInfo;
export const activeGroup = () => {
  const gs = groupsInfo.groups || [];
  return gs.find((g) => g.id === state.settings.activeGroup) || gs[0] || null;
};
export const activeGroupId = () => activeGroup()?.id || '';
export async function fetchGroups() {
  if (!S.token) return groupsInfo;
  const r = await api('GET', '/api/groups');
  groupsInfo = { groups: Array.isArray(r.groups) ? r.groups : [], invites: Array.isArray(r.invites) ? r.invites : [] };
  try { localStorage.setItem(LS_GROUPS, JSON.stringify(groupsInfo)); } catch { /* egal */ }
  emit();
  return groupsInfo;
}
export async function setActiveGroup(id) {
  await saveSettings({ activeGroup: id });
  memGroup = null;
  return fetchGroup().catch(() => null);
}
export const isAdmin = () => S.user?.role === 'admin';
// Garmin schaltet der Admin pro Konto frei
export const garminAllowed = () => !!S.user?.garmin;
export const myId = () => S.user?.id || (demoOn() ? 'me' : undefined);
const pendingCount = () => Object.keys(S.dirty.workout).length + Object.keys(S.dirty.routine).length + Object.keys(S.dirty.food || {}).length + S.tomb.length;

// ---------- Server erkennen ----------
// Die App kann vom Server selbst kommen (gleiche Adresse) oder z. B. von GitHub Pages – dann steht die Server-Adresse in S.server.
export async function detectServer() {
  const base = S.server || window.__GYMLOG_API || '';
  if (location.protocol === 'file:' && !base) return false;
  try {
    const r = await fetch(apiUrl('api/info'), { cache: 'no-store' });
    const j = await r.json();
    if (j.app === 'gymlog') { srv.available = true; srv.info = j; }
  } catch { srv.available = loggedIn(); }
  return srv.available;
}
const apiUrl = (p, base = S.server || window.__GYMLOG_API || '') => (base ? `${base}/${p}` : p);
export const serverUrl = () => S.server || '';

// Server-Adresse aus Eingabe oder Einladungslink lesen
export function parseServerInput(text) {
  const raw = String(text || '').trim();
  if (!raw) return { server: '' };
  const t = (/https?:\/\/[^\s]+/i.exec(raw) || [raw])[0];
  const m = /[#?&]server=([^&\s]+)/.exec(t);
  const user = (/[#?&]user=([^&\s]+)/.exec(t) || [])[1];
  let server = m ? decodeURIComponent(m[1]) : t.split('#')[0].split('?')[0];
  if (!/^https?:\/\//i.test(server)) server = `https://${server}`;
  return { server: server.replace(/\/+$/, ''), user: user ? decodeURIComponent(user) : '' };
}
// Läuft die App auf dem Server selbst? (dann braucht es keine Server-Adresse)
export async function sameOriginServer() {
  if (location.protocol === 'file:') return false;
  try { const j = await (await fetch('api/info', { cache: 'no-store' })).json(); return j.app === 'gymlog' ? j : false; } catch { return false; }
}

export async function api(method, path, body, base = null) {
  if (demoOn() && !/^\/api\/(redeem|login|info)/.test(path)) return demoApi(method, path, body);
  const r = await fetch(apiUrl(path.replace(/^\//, ''), base ?? undefined), {
    method,
    headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: `Bearer ${S.token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && S.token && !/^\/api\/(redeem|login)$/.test(path)) {
    localLogout();
    if (srv.info?.private && !S.server) { location.replace('/login'); return new Promise(() => {}); }
    toast('Dieses Gerät wurde abgemeldet. Bitte einen neuen Schlüssel beim Admin anfragen.', 5000);
  }
  if (!r.ok) throw Object.assign(new Error(j.error || `Fehler ${r.status}`), { status: r.status });
  return j;
}

// ---------- Profil (Avatar, Körpergewicht, Wochenziel, Sichtbarkeit) ----------
const profileData = () => ({
  avatar: state.settings.avatar || null,
  bwLog: Array.isArray(state.settings.bwLog) ? state.settings.bwLog : (state.settings.bodyweight ? [{ t: 0, kg: state.settings.bodyweight }] : []),
  weekGoal: state.settings.weekGoal,
});
const hash = (o) => JSON.stringify(o);

async function applyProfile(p, updated) {
  const patch = {};
  if (p.avatar) patch.avatar = p.avatar;
  if (Array.isArray(p.bwLog)) { patch.bwLog = p.bwLog; patch.bodyweight = p.bwLog.length ? p.bwLog[p.bwLog.length - 1].kg : state.settings.bodyweight; }
  if (p.weekGoal) patch.weekGoal = p.weekGoal;
  if (Object.keys(patch).length) await saveSettings(patch);
  S.profUpdated = updated;
  S.profHash = hash(profileData());
}

// ---------- Anmeldung ----------
// Benutzername + Passwort (vom Admin festgelegt). server = '' heißt: gleiche Adresse wie die App.
export async function loginPassword(server, username, password, device) {
  if (server) {
    if (/login\.tailscale\.com/i.test(server)) throw new Error('Das ist der Tailscale-Link zum Freischalten von Funnel, nicht die Server-Adresse. Die richtige Adresse endet auf .ts.net (auf dem Pi: tailscale funnel status).');
    try {
      const j = await (await fetch(`${server}/api/info`, { cache: 'no-store' })).json();
      if (j.app !== 'gymlog') throw new Error();
    } catch { throw new Error('Server nicht erreichbar. Stimmt die Adresse (mit https://)?'); }
  }
  const r = await api('POST', '/api/login', { username, password, device }, server);
  return finishLogin(r, server);
}
export async function redeemCode(code, device) {
  const r = await api('POST', '/api/redeem', { code, device });
  return finishLogin(r, '');
}
async function finishLogin(r, server) {
  S = { ...empty(), server, token: r.token, user: r.user, group: r.group };
  setCountFrom(r.user?.countFrom);
  srv.available = true;
  if (r.profileUpdated > 0) await applyProfile(r.profile, r.profileUpdated);
  // Vorhandene lokale Daten hochladen (Duplikate erkennt der Server)
  for (const w of state.workouts) S.dirty.workout[w.id] = 1;
  for (const x of state.routines) S.dirty.routine[x.id] = 1;
  save();
  emit();
  syncNow().catch(() => {});
  return r;
}

function localLogout() {
  S = { ...empty(), server: S.server };
  save();
  try { for (const x of Object.keys(localStorage)) if (x.startsWith(LS_GROUP)) localStorage.removeItem(x); } catch { /* egal */ }
  groupsInfo = { groups: [], invites: [] };
  emit();
}
export async function logout() {
  try { await api('POST', '/api/logout'); } catch { /* offline: trotzdem lokal abmelden */ }
  localLogout();
  // private App vom eigenen Server: zwischengespeicherte App entfernen und zur Anmeldung
  if (srv.info?.private && !S.server) {
    try { for (const k of await caches.keys()) await caches.delete(k); } catch { /* egal */ }
    try { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch { /* egal */ }
    location.replace('/login');
  }
}

// Private App: Geräte, die schon angemeldet sind (Token), holen sich das Anmelde-Cookie für die App-Dateien
export async function ensureSession() {
  if (!S.token || S.server || !srv.info?.private) return;
  try { await api('POST', '/api/session'); } catch { /* offline: beim nächsten Start */ }
}
// Umzug aus der alten App: Code für die neue App auf dem Server (1 Tag gültig, bis zu 3 Geräte, ohne Passwort)
export async function moveCode() {
  const base = (S.server || location.origin).replace(/\/$/, '');
  const r = await api('POST', '/api/transfer', { move: true });
  return { code: r.code, expires: r.expires, login: `${base}/login`, link: `${base}/login#t=${r.code}` };
}
export const pendingChanges = () => pendingCount() + (S.prefHash && hash(prefsData()) !== S.prefHash ? 1 : 0);

// ---------- Änderungen merken ----------
let timer = null;
export function scheduleSync(ms = 2500) {
  if (!S.token) return;
  clearTimeout(timer);
  timer = setTimeout(() => syncNow().catch(() => {}), ms);
}
hooks.change = (kind, ids, deleted) => {
  if (!S.token) return;
  for (const id of ids) {
    if (deleted) { delete S.dirty[kind][id]; if (!S.tomb.some((t) => t.kind === kind && t.id === id)) S.tomb.push({ kind, id }); }
    else { S.dirty[kind][id] = ++tick; S.tomb = S.tomb.filter((t) => !(t.kind === kind && t.id === id)); }
  }
  save();
  scheduleSync();
};
export function markAllDirty() {
  for (const w of state.workouts) S.dirty.workout[w.id] = ++tick;
  for (const x of state.routines) S.dirty.routine[x.id] = ++tick;
  save();
}

// ---------- Zusammenfassung pro Workout (für Liga, Challenges, Ewige Tabelle) ----------
export function summarizer() {
  const { wStats, ex } = idx();
  const byW = new Map();
  for (const x of ex.values()) {
    for (const s of x.sessions) {
      let l = byW.get(s.wid);
      if (!l) byW.set(s.wid, (l = []));
      l.push({ x, s });
    }
  }
  return (w) => {
    const ws = wStats.get(w.id) || {};
    let km = 0, csec = 0;
    const exl = (byW.get(w.id) || []).map(({ x, s }) => {
      const cardio = !!cardioKind(x.name, x.type);
      if (cardio) { km += x.type === 'cardio' ? s.distance : 0; csec += s.duration; }
      return { n: x.name, t: x.type, v: Math.round(s.volume), s: s.workSets, r: s.reps, mr: s.maxReps, e: +s.bestE1rm.toFixed(2), w: s.maxWeight, d: +s.distance.toFixed(3), sec: Math.round(s.duration) };
    });
    return {
      start: w.start, end: w.end, title: w.title, vol: Math.round(ws.volume || 0), sets: ws.sets || 0, reps: ws.reps || 0,
      dur: Math.round(ws.duration || 0), km: +km.toFixed(3), cmin: Math.round(csec / 60), mob: w.exercises.some((e) => MOBILITY_RE.test(e.name)) ? 1 : 0, ex: exl,
      ...(w.source === 'import' || w.hist ? { h: 1 } : {}),
    };
  };
}

// ---------- Sync ----------
let running = null;
export function syncNow() {
  if (!S.token) return Promise.resolve();
  if (running) return running.then(() => (pendingCount() ? syncNow() : undefined));
  running = (async () => {
    srv.syncing = true; srv.error = ''; emit();
    try {
      let rounds = 0;
      let more = true;
      while (more && rounds++ < 50) {
        let again = false;
        const sum = summarizer();
        const batch = [];
        const sent = [];
        for (const kind of ['workout', 'routine', 'food']) {
          for (const [id, v] of Object.entries(S.dirty[kind] || {})) {
            if (batch.length >= 80) break;
            const obj = kind === 'workout' ? state.workouts.find((w) => w.id === id) : kind === 'food' ? getDay(id) : state.routines.find((r) => r.id === id);
            if (!obj) { delete S.dirty[kind][id]; continue; }
            if (kind === 'workout' && obj.source === 'strava') {
              // Strava bleibt auf dem Handy: an den Server geht nur Start + Dauer (für EP), und nur ab der Verbindung
              if (obj.hist) { delete S.dirty[kind][id]; continue; }
              const sm = sum(obj);
              batch.push({ kind: 'ext', id, data: { start: obj.start, dur: Math.max(sm.cmin * 60, Math.round(sm.dur || 0)) } });
              sent.push([kind, id, v]);
              continue;
            }
            batch.push({ kind, id, data: obj, summary: kind === 'workout' ? sum(obj) : null });
            sent.push([kind, id, v]);
          }
        }
        const tombs = S.tomb.slice(0, 200);
        for (const t of tombs) {
          batch.push({ kind: t.kind, id: t.id, deleted: true });
          if (t.kind === 'workout' && /^strava-/.test(t.id)) batch.push({ kind: 'ext', id: t.id, deleted: true });
        }
        const pd = profileData();
        const h = hash(pd);
        const profile = h !== S.profHash ? { updated: Math.max(Date.now(), S.profUpdated + 1), data: pd } : null;
        // Einstellungen: neues Gerät holt zuerst den Stand vom Server (prefHash leer), danach werden Änderungen geschickt
        const ed = prefsData();
        const eh = hash(ed);
        const prefs = S.prefHash && eh !== S.prefHash ? { updated: Math.max(Date.now(), S.prefsSeen + 1), data: ed } : null;

        const r = await api('POST', '/api/sync', { cursor: S.cursor, items: batch, profile, prefs, prefsSeen: S.prefsSeen });
        if (prefs) { S.prefHash = eh; S.prefsSeen = Math.max(S.prefsSeen, prefs.updated); }
        if (r.prefs && r.prefsUpdated > S.prefsSeen) { await applyPrefs(r.prefs); S.prefsSeen = r.prefsUpdated; S.prefHash = hash(prefsData()); }
        // Server hat noch nichts (erstes Gerät/Umzug aus der alten App): eigenen Stand in der nächsten Runde schicken
        else if (!S.prefHash) { S.prefHash = r.prefsUpdated ? hash(prefsData()) : 'init'; if (!r.prefsUpdated) again = true; }

        for (const [kind, id, v] of sent) if (S.dirty[kind][id] === v) delete S.dirty[kind][id];
        S.tomb = S.tomb.filter((t) => !tombs.includes(t));
        if (profile) { S.profHash = h; S.profUpdated = profile.updated; }

        // Eingehende Änderungen (lokal ungespeicherte Änderungen haben Vorrang)
        const inc = { workouts: [], routines: [], delWorkouts: [], delRoutines: [] };
        const foodIn = [];
        for (const it of r.items || []) {
          if (S.dirty[it.kind]?.[it.id]) continue;
          if (it.kind === 'food') { if (it.data) foodIn.push(it.data); continue; }
          const key = it.kind === 'workout' ? 'Workouts' : 'Routines';
          if (it.deleted) inc[`del${key}`].push(it.id);
          else if (it.data) inc[key.toLowerCase()].push(it.data);
        }
        for (const [localId] of r.dupes || []) { inc.delWorkouts.push(localId); delete S.dirty.workout[localId]; }
        await applyRemote(inc);
        if (foodIn.length) await applyFoodRemote(foodIn);
        if (r.profileUpdated > S.profUpdated) await applyProfile(r.profile, r.profileUpdated);
        S.cursor = r.cursor;
        S.user = r.user || S.user;
        if ((S.user?.countFrom || 0) !== countFromNow) { countFromNow = S.user?.countFrom || 0; setCountFrom(countFromNow); bumpVersion(); }
        save();
        more = again || r.more || pendingCount() > 0;
      }
      S.lastSync = Date.now();
      save();
    } catch (e) {
      srv.error = e.message;
      throw e;
    } finally {
      srv.syncing = false;
      running = null;
      emit();
    }
  })();
  return running;
}

// Nach lokalem Löschen aller Daten: alles neu vom Server holen
export function resetCursor() { S.cursor = 0; S.dirty = { workout: {}, routine: {}, food: {} }; S.tomb = []; save(); }

// ---------- Gruppendaten ----------
// vollständige Gruppendaten? (alte oder kaputte Zwischenspeicher nicht verwenden)
export const validGroup = (g) => !!(g && Array.isArray(g.members) && g.season && Array.isArray(g.season.rows) && g.alltime && g.kings);
const groupKey = () => `${LS_GROUP}:${activeGroupId() || 'none'}`;
export function cachedGroup() {
  if (demoOn()) return demoGroup();
  try {
    const g = JSON.parse(localStorage.getItem(groupKey()) || 'null') || memGroup;
    if (g && !validGroup(g)) { localStorage.removeItem(groupKey()); return null; }
    return g;
  } catch { return null; }
}
let groupReq = null;
let memGroup = null;
export function fetchGroup() {
  if (demoOn()) return Promise.resolve(demoGroup());
  if (!S.token) return Promise.resolve(null);
  groupReq ??= (groupsInfo.groups.length ? Promise.resolve() : fetchGroups().catch(() => {})).then(() => api('GET', `/api/group${activeGroupId() ? `?g=${encodeURIComponent(activeGroupId())}` : ''}`)).then((g) => {
    if (!validGroup(g)) throw new Error(`Unvollständige Gruppendaten vom Server (enthalten: ${Object.keys(g || {}).slice(0, 12).join(', ') || 'nichts'})`);
    const json = JSON.stringify(g);
    const k = groupKey();
    try { localStorage.setItem(k, json); } catch {
      // Speicher voll: alten Stand entfernen und erneut versuchen, sonst nur im Speicher halten
      try { for (const x of Object.keys(localStorage)) if (x.startsWith(LS_GROUP)) localStorage.removeItem(x); localStorage.setItem(k, json); } catch { memGroup = g; }
    }
    return g;
  }).finally(() => { groupReq = null; });
  return groupReq;
}

// Beim Start + wenn die App wieder sichtbar wird
let inited = false;
export function initSync() {
  if (!S.token || inited) return;
  inited = true;
  syncNow().catch(() => {});
  fetchGroups().catch(() => {});
  onChange(() => { if (S.token && (hash(profileData()) !== S.profHash || (S.prefHash && hash(prefsData()) !== S.prefHash))) scheduleSync(3000); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scheduleSync(500); });
  window.addEventListener('online', () => scheduleSync(500));
  setInterval(() => { if (document.visibilityState === 'visible') syncNow().catch(() => {}); }, 5 * 60000);
}

setSummarizer(summarizer);
