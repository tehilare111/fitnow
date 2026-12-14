'use strict';

const $ = (id) => document.getElementById(id);
const store = {
  get: (k, d) => {
    try {
      return JSON.parse(localStorage.getItem(k)) ?? d;
    } catch {
      return d;
    }
  },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};

const TIME_OPTIONS = [
  { id: 'hour', label: 'Next hour' },
  { id: '3h', label: 'Next 3 hours' },
  { id: 'today', label: 'Today' },
  { id: 'evening', label: 'This evening' },
  { id: 'tomorrow', label: 'Tomorrow' },
  { id: 'week', label: 'This week' },
];
const DIST_OPTIONS = [1, 2, 3, 5, 10];
const TYPES = [
  { id: 'all', label: 'All' },
  { id: 'gym', label: 'Gyms' },
  { id: 'yoga', label: 'Yoga', words: ['yoga', 'יוגה', 'ויניאסה', 'vinyasa', 'ביקראם', 'bikram', 'hatha', 'האטה', 'אשטנגה', 'ashtanga', 'יין', 'yin'] },
  { id: 'pilates', label: 'Pilates', words: ['pilates', 'פילאטיס', 'reformer', 'רפורמר', 'barre', 'בר '] },
  { id: 'strength', label: 'Strength & HIIT', words: ['hiit', 'power', 'strength', 'כוח', 'פונקציונל', 'functional', 'trx', 'crossfit', 'קרוספיט', 'boost', 'booty', 'core', 'gym', 'עיצוב', 'אימון', 'tabata', 'טבטה', 'circuit', 'סיבולת', 'kettlebell', 'barbell', 'ברבל'] },
  { id: 'spin', label: 'Spinning', words: ['spin', 'ספינינג', 'cycle', 'cycling', 'rpm', 'אופני'] },
  { id: 'dance', label: 'Dance', words: ['dance', 'ריקוד', 'רקוד', 'זומבה', 'zumba', 'היפ הופ', 'hip hop', 'hiphop', 'בלט', 'ballet', 'salsa', 'סלסה', 'jazz', "ג'אז", 'מחול', 'heels', 'פול דאנס', 'pole'] },
  { id: 'martial', label: 'Martial arts', words: ['box', 'אגרוף', 'קרב מגע', 'krav', 'jiu', "ג'יו", 'ג׳יו', 'mma', 'kick', 'קיק', 'muay', 'תאילנדי', 'judo', "ג'ודו", 'karate', 'קרטה', 'לחימה'] },
  { id: 'wellness', label: 'Wellness', words: ['עיסוי', 'massage', 'טיפול', 'spa', 'סאונה', 'sauna', 'מדיטציה', 'meditation', 'stretch', 'מתיחות', 'לימפטי', 'גמישות', 'flex'] },
  { id: 'other', label: 'Other' },
];

const TYPE_ICON = { all: '✨', gym: '💪', yoga: '🧘', pilates: '🤸', strength: '🏋️', spin: '🚴', dance: '💃', martial: '🥊', wellness: '💆', other: '🎯' };

const state = {
  place: store.get('place', null),
  recent: store.get('recentPlaces', []),
  time: store.get('time', '3h'),
  dist: store.get('dist', 3),
  type: 'all',
  scope: 'all',
  sort: store.get('sort', 'time'),
  q: '',
  onlyOpen: store.get('onlyOpen', true),
  favorites: new Set(store.get('favorites', [])),
  readMessages: new Set(store.get('readMessages', [])),
  visits: new Map(),
  history: [],
  clubs: new Map(),
  gyms: new Map(),
  lessons: [],
  searching: false,
  progress: { done: 0, total: 0 },
  quota: null,
  noBooking: 0,
  error: null,
  lastSearchAt: 0,
  orders: [],
  inbox: null,
  tab: 'classes',
};
let searchAbort = null;
let renderQueued = false;

// ---------- helpers ----------

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'html') node.innerHTML = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) node.append(c instanceof Node ? c : String(c));
  return node;
}

const icon = (path) => el('span', { html: `<svg viewBox="0 0 24 24" class="ic">${path}</svg>` }).firstChild;
const ICONS = {
  pin: '<path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z"/><circle cx="12" cy="10" r="2.5"/>',
  gps: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7"/>',
  nav: '<path d="m3 11 18-8-8 18-2-8-8-2Z"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z"/>',
  cal: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4M16 3v4M4 10h16M12 13v4M10 15h4"/>',
};

const pad = (n) => String(n).padStart(2, '0');
const fmtTime = (ts) => {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
function startOfDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
function dayLabel(ts) {
  const diff = Math.round((startOfDay(ts) - startOfDay(Date.now())) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return new Date(ts).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
}
const shortDate = (ts) => new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
function relStart(ts) {
  const m = Math.round((ts - Date.now()) / 60_000);
  if (m <= 0) return 'starting now';
  if (m < 60) return `in ${m} min`;
  if (m < 180) return `in ${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim();
  return null;
}

function timeWindow(id) {
  const now = Date.now();
  const sod = startOfDay(now);
  switch (id) {
    case 'hour':
      return [now, now + 3_600_000];
    case 'today':
      return [now, sod + 86_400_000 - 1];
    case 'evening':
      return [Math.max(now, sod + 17 * 3_600_000), sod + 86_400_000 - 1];
    case 'tomorrow':
      return [sod + 86_400_000, sod + 2 * 86_400_000 - 1];
    case 'week':
      return [now, sod + 7 * 86_400_000];
    default:
      return [now, now + 3 * 3_600_000];
  }
}

function classify(lesson, clubName = '') {
  const hay = `${lesson.name} ${clubName}`.toLowerCase();
  for (const t of TYPES) if (t.words?.some((w) => hay.includes(w))) return t.id;
  return 'other';
}

async function api(path, body) {
  try {
    return await backend.request(path, body);
  } catch (err) {
    if (err.status === 401) showLogin();
    throw err;
  }
}

function toast(text, ms = 3200) {
  const t = $('toast');
  t.textContent = text;
  t.setAttribute('dir', 'auto');
  t.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), ms);
}

const directionsUrl = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
const visitsOf = (clubId) => state.visits.get(String(clubId))?.count ?? 0;

// ---------- sheet ----------

function openSheet(...children) {
  $('filterSheet').classList.add('hidden');
  $('sheetBody').replaceChildren(...children);
  $('sheet').classList.remove('hidden');
  $('scrim').classList.remove('hidden');
  $('sheet').scrollTop = 0;
}
function closeSheet() {
  $('filterSheet').classList.add('hidden');
  $('sheet').classList.add('hidden');
  $('scrim').classList.add('hidden');
}
$('scrim').onclick = closeSheet;
$('filterBtn').onclick = () => {
  $('sheet').classList.add('hidden');
  $('filterSheet').classList.remove('hidden');
  $('scrim').classList.remove('hidden');
};
$('filterDone').onclick = closeSheet;
$('avatarBtn').onclick = () => setTab('me');
document.addEventListener('keydown', (e) => e.key === 'Escape' && closeSheet());

// ---------- favorites ----------

function saveFavorites() {
  store.set('favorites', [...state.favorites]);
}

function starButton(clubId) {
  const btn = el('button', { class: 'star-btn', 'aria-label': 'Favorite' }, icon(ICONS.star));
  const paint = () => {
    const on = state.favorites.has(String(clubId));
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
  };
  paint();
  btn.onclick = async () => {
    const id = String(clubId);
    const on = !state.favorites.has(id);
    on ? state.favorites.add(id) : state.favorites.delete(id);
    saveFavorites();
    paint();
    queueRender();
    try {
      await api('/api/favorite', { clubId: id, on });
      toast(on ? 'Added to favorites (also in the Freefit app)' : 'Removed from favorites');
    } catch (err) {
      on ? state.favorites.delete(id) : state.favorites.add(id);
      saveFavorites();
      paint();
      queueRender();
      toast(`Could not update favorite: ${err.message}`, 4500);
    }
  };
  btn.repaint = paint;
  return btn;
}

// ---------- location ----------

function setPlace(place) {
  state.place = place;
  store.set('place', place);
  if (!place.gps) {
    state.recent = [place, ...state.recent.filter((p) => p.label !== place.label)].slice(0, 5);
    store.set('recentPlaces', state.recent);
  }
  renderPlace();
  closeSheet();
  runSearch();
}

const shortLabel = (label) => label.split(',').slice(0, 2).join(',').trim();
function renderPlace() {
  $('placeLabel').textContent = state.place ? shortLabel(state.place.label) : 'Choose a location';
}

function useGps(button) {
  if (!navigator.geolocation) return toast('This browser has no location support. Search an address instead.');
  if (button) button.disabled = true;
  navigator.geolocation.getCurrentPosition(
    (pos) => setPlace({ label: 'Current location', lat: pos.coords.latitude, lng: pos.coords.longitude, gps: true }),
    (err) => {
      if (button) button.disabled = false;
      toast(`Could not get your location (${err.message}). Search an address instead.`, 5000);
    },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
  );
}

function openLocationSheet() {
  const input = el('input', { class: 'loc-input', type: 'search', placeholder: 'Street, neighbourhood or city', dir: 'auto', autocomplete: 'off' });
  const results = el('ul', { class: 'loc-list' });
  const gpsBtn = el('button', { class: 'primary', onclick: (e) => useGps(e.currentTarget) }, icon(ICONS.gps), 'Use my current location');
  const placeItem = (p) => el('li', {}, el('button', { onclick: () => setPlace(p), dir: 'auto' }, icon(ICONS.pin), el('span', {}, shortLabel(p.label), p.detail && p.detail !== p.label ? el('small', { class: 'addr-detail' }, p.detail) : null)));
  const showRecent = () => results.replaceChildren(...state.recent.map(placeItem));
  let timer = null;
  let seq = 0;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 3) return showRecent();
    timer = setTimeout(async () => {
      const mine = ++seq;
      try {
        const hits = await api(`/api/geocode?q=${encodeURIComponent(q)}`);
        if (mine !== seq) return;
        results.replaceChildren(...(hits.length ? hits.map(placeItem) : [el('li', { class: 'hint' }, 'No matching address')]));
      } catch (err) {
        if (mine === seq) results.replaceChildren(el('li', { class: 'error' }, err.message));
      }
    }, 450);
  });
  showRecent();
  openSheet(el('h2', {}, 'Where do you want to train?'), el('div', { class: 'actions' }, gpsBtn, input), results);
  setTimeout(() => input.focus(), 250);
}
$('placeBtn').onclick = openLocationSheet;

// ---------- search ----------

async function runSearch() {
  if (!state.place) return openLocationSheet();
  searchAbort?.abort();
  const controller = new AbortController();
  searchAbort = controller;
  Object.assign(state, { lessons: [], clubs: new Map(), gyms: new Map(), searching: true, progress: { done: 0, total: 0 }, quota: null, noBooking: 0, error: null });
  $('refreshBtn').classList.add('spinning');
  render();

  const [from, to] = timeWindow(state.time);
  const q = new URLSearchParams({ lat: state.place.lat, lng: state.place.lng, radiusKm: state.dist, from, to });
  if (!['all', 'other', 'gym'].includes(state.type)) q.set('type', state.type);
  try {
    await backend.search(Object.fromEntries(q), (ev) => controller.signal.aborted || onSearchEvent(ev), () => controller.signal.aborted);
    if (controller.signal.aborted) return;
    state.lastSearchAt = Date.now();
  } catch (err) {
    if (controller.signal.aborted) return;
    if (err.status === 401) return showLogin();
    state.error = err.message;
  } finally {
    if (searchAbort === controller) {
      state.searching = false;
      $('refreshBtn').classList.remove('spinning');
      render();
    }
  }
}

function onSearchEvent(ev) {
  if (ev.type === 'start') {
    state.progress.total = ev.total;
    state.catStudios = ev.categoryStudios ?? 0;
    state.skipped = ev.skipped ?? 0;
  }
  else if (ev.type === 'club') {
    state.progress.done++;
    state.clubs.set(ev.club.id, ev.club);
    // A place with no online schedule is a walk-in place, same as a gym.
    if (ev.error) state.gyms.set(ev.club.id, { ...ev.club, callToBook: true });
    for (const l of ev.lessons) {
      l.type = classify(l, ev.club.name);
      state.lessons.push(l);
    }
  } else if (ev.type === 'gym') {
    state.gyms.set(ev.club.id, ev.club);
    if (!state.clubs.has(ev.club.id)) state.clubs.set(ev.club.id, ev.club);
  } else if (ev.type === 'done') {
    state.quota = ev.quota;
    state.noBooking = ev.noBooking;
  } else if (ev.type === 'error') state.error = ev.error;
  queueRender();
}

function queueRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    render();
  });
}

// ---------- classes view ----------

function matchesScope(l, scope = state.scope) {
  if (scope === 'favorites') return state.favorites.has(l.clubId);
  if (scope === 'visited') return visitsOf(l.clubId) > 0;
  if (scope === 'nonstudio') return l.studioQuota === false;
  return true;
}

function visibleLessons({ ignoreType = false, ignoreScope = false } = {}) {
  const q = state.q.trim().toLowerCase();
  return state.lessons.filter((l) => {
    if (state.onlyOpen && l.status !== 'open' && l.status !== 'booked') return false;
    if (!ignoreType && state.type !== 'all' && l.type !== state.type) return false;
    if (!ignoreScope && !matchesScope(l)) return false;
    if (q) {
      const club = state.clubs.get(l.clubId);
      if (!`${l.name} ${l.coach} ${club?.name ?? ''} ${club?.address ?? ''}`.toLowerCase().includes(q)) return false;
    }
    return true;
  });
}

function visibleGyms() {
  const q = state.q.trim().toLowerCase();
  return [...state.gyms.values()]
    .filter((g) => {
      if (state.scope === 'favorites' && !state.favorites.has(g.id)) return false;
      if (state.scope === 'visited' && !visitsOf(g.id)) return false;
      return !q || `${g.name} ${g.address ?? ''}`.toLowerCase().includes(q);
    })
    .sort((a, b) => Boolean(a.callToBook) - Boolean(b.callToBook) || a.km - b.km);
}

const entryChecks = new Map();
function entryCheck(clubId) {
  if (!entryChecks.has(clubId)) {
    const entry = { at: Date.now(), result: null };
    entryChecks.set(clubId, entry);
    api(`/api/entry?id=${encodeURIComponent(clubId)}`)
      .then((r) => (entry.result = r))
      .catch(() => entryChecks.delete(clubId))
      .finally(queueRender);
  }
  const entry = entryChecks.get(clubId);
  if (entry && Date.now() - entry.at > 10 * 60_000) entryChecks.delete(clubId);
  return entry?.result ?? null;
}

function gymCard(g, check) {
  const entry = g.callToBook ? null : check ? entryCheck(g.id) : entryChecks.get(g.id)?.result;
  const pill = g.callToBook
    ? el('span', { class: 'pill checking' }, 'Call to book')
    : !entry
    ? check ? el('span', { class: 'pill checking' }, 'Checking…') : null
    : entry.allowed
      ? el('span', { class: 'pill open' }, 'Walk in')
      : el('span', { class: 'pill blocked' }, 'Not allowed');
  return el(
    'button',
    { class: `card gym${entry && !entry.allowed ? ' dim' : ''}`, 'data-type': 'gym', onclick: () => openClubSheet(g.id) },
    g.logo ? el('img', { class: 'gym-logo', src: g.logo, alt: '', loading: 'lazy' }) : el('span', { class: 'gym-logo' }, '💪'),
    el('div', { class: 'card-main' }, el('h3', { dir: 'auto' }, g.name), el('div', { class: 'sub', dir: 'auto' }, [g.kind, g.address].filter(Boolean).join(' · ')), clubTags(g.id)),
    el('div', { class: 'card-side' }, pill, el('span', { class: 'km' }, `${g.km} km`)),
  );
}

// Only the nearest places are checked against the plan, so opening the tab does not fire hundreds of requests.
const gymCards = (gyms) => gyms.map((g, i) => gymCard(g, i < 30));

function chip(label, active, onclick, count, extraClass = '') {
  return el('button', { class: `chip ${extraClass}${active ? ' active' : ''}`, onclick }, label, count != null ? el('span', { class: 'count' }, count) : null);
}

function renderFilters() {
  $('timeChips').replaceChildren(
    ...TIME_OPTIONS.map((o) =>
      chip(o.label, state.time === o.id, () => {
        state.time = o.id;
        store.set('time', o.id);
        runSearch();
      }),
    ),
  );
  $('distChips').replaceChildren(
    ...DIST_OPTIONS.map((km) =>
      chip(`${km} km`, state.dist === km, () => {
        state.dist = km;
        store.set('dist', km);
        runSearch();
      }),
    ),
  );

  const scopePool = visibleLessons({ ignoreScope: true });
  const scopes = [
    { id: 'all', label: 'All studios' },
    { id: 'favorites', label: '★ Favorites', count: scopePool.filter((l) => matchesScope(l, 'favorites')).length },
    { id: 'visited', label: 'Been there', count: scopePool.filter((l) => matchesScope(l, 'visited')).length },
    { id: 'nonstudio', label: 'Not a studio entry', count: scopePool.filter((l) => matchesScope(l, 'nonstudio')).length },
  ];
  $('scopeChips').replaceChildren(
    ...scopes.map((s) =>
      chip(s.label, state.scope === s.id, () => {
        state.scope = state.scope === s.id ? 'all' : s.id;
        render();
      }, state.lessons.length && s.id !== 'all' ? s.count : null, 'scope'),
    ),
  );

  const pool = visibleLessons({ ignoreType: true });
  const counts = Object.fromEntries(TYPES.map((t) => [t.id, t.id === 'all' ? pool.length : pool.filter((l) => l.type === t.id).length]));
  counts.gym = visibleGyms().length;
  $('typeChips').replaceChildren(
    ...TYPES.filter((t) => t.id === 'all' || counts[t.id] > 0 || state.type === t.id).map((t) =>
      el('button', { class: `cat${state.type === t.id ? ' active' : ''}`, onclick: () => {
        const before = state.type;
        state.type = state.type === t.id ? 'all' : t.id;
        // Gyms come with every search, so switching to them or back to All needs no new search.
        if ([before, state.type].every((x) => x === 'gym' || x === 'all') && state.progress.total) render();
        else runSearch();
      } },
        el('span', { class: 'tile' }, TYPE_ICON[t.id]),
        el('span', { class: 'label' }, t.id === 'strength' ? 'Strength' : t.id === 'martial' ? 'Martial' : t.label),
        (state.lessons.length || t.id === 'gym') && t.id !== 'all' ? el('span', { class: 'n' }, counts[t.id]) : null),
    ),
  );
  $('sortBtn').textContent = state.sort === 'time' ? 'By time' : 'By studio';
  $('filterDot').classList.toggle('hidden', state.dist === 3 && state.scope === 'all' && state.onlyOpen && state.sort === 'time');
}

function statusPill(l) {
  if (l.status === 'open') {
    const slots = Number(l.slots);
    if (Number.isFinite(slots) && slots > 0) return el('span', { class: `pill ${slots <= 3 ? 'low' : 'open'}` }, slots === 1 ? '1 spot left' : `${slots} spots`);
    return el('span', { class: 'pill open' }, 'Open');
  }
  const label = { booked: 'Booked', full: 'Full', blocked: 'Not allowed', closed: 'Closed' }[l.status] ?? l.status;
  return el('span', { class: `pill ${l.status}` }, label);
}

function clubTags(clubId, lesson) {
  const tags = [];
  if (lesson?.studioQuota === false) tags.push(el('span', { class: 'tag free' }, 'Not a studio entry'));
  if (state.favorites.has(String(clubId))) tags.push(el('span', { class: 'tag fav' }, '★ Favorite'));
  const n = visitsOf(clubId);
  if (n) tags.push(el('span', { class: 'tag been' }, n === 1 ? 'Been here once' : `Been here ${n}×`));
  return tags.length ? el('div', { class: 'tags' }, ...tags) : null;
}

function lessonCard(l, { showClub = true } = {}) {
  const club = state.clubs.get(l.clubId);
  const dur = l.start && l.end ? Math.round((l.end - l.start) / 60_000) : null;
  const soon = l.start ? relStart(l.start) : null;
  return el(
    'button',
    { class: `card${l.status === 'open' || l.status === 'booked' ? '' : ' dim'}`, 'data-type': l.type ?? 'other', onclick: () => openLesson(l) },
    el('div', { class: 'time-col' }, el('b', {}, l.start ? fmtTime(l.start) : '–'), el('small', {}, dur ? `${dur} min` : '')),
    el(
      'div',
      { class: 'card-main' },
      el('h3', { dir: 'auto' }, l.name),
      showClub ? el('div', { class: 'sub', dir: 'auto' }, club?.name ?? '') : null,
      l.coach ? el('div', { class: 'sub', dir: 'auto' }, l.coach) : null,
      showClub ? clubTags(l.clubId, l) : l.studioQuota === false ? clubTags(null, l) : null,
    ),
    el(
      'div',
      { class: 'card-side' },
      statusPill(l),
      soon && l.status === 'open' ? el('span', { class: 'soon' }, soon) : null,
      showClub ? el('span', { class: 'km' }, club?.km != null ? `${club.km} km` : '') : null,
    ),
  );
}

function renderBanner() {
  const b = $('banner');
  if (state.error) {
    b.className = 'banner error';
    b.replaceChildren(state.error);
    return;
  }
  const finished = !state.searching && state.progress.total;
  if (!state.quota && !finished) {
    b.className = 'banner hidden';
    return;
  }
  const typeLabel = TYPES.find((t) => t.id === state.type)?.label.toLowerCase();
  const first = state.catStudios ? ` · ${state.catStudios} ${typeLabel} studios first` : '';
  const more = state.skipped ? ` · ${state.skipped} farther studios not checked` : '';
  const studios = finished ? `${state.progress.total} studios checked${first}${more}` : 'Checking nearby studios…';
  b.className = 'banner';
  if (state.quota) {
    const left = state.quota.leftAfter + 1;
    const total = state.quota.total;
    b.replaceChildren(
      el('div', { class: 'quota-num' }, el('b', {}, left), el('small', {}, `of ${total}`)),
      el('div', { class: 'quota-text' }, el('b', {}, 'studio bookings left this month'), el('small', {}, studios),
        el('div', { class: 'meter-bar' }, el('div', { style: `width:${Math.min(100, ((total - left) / total) * 100)}%` }))),
    );
  } else {
    b.replaceChildren(el('div', { class: 'quota-text' }, el('b', {}, 'Search complete'), el('small', {}, studios)));
  }
}

const addrCache = { q: '', hits: null, timer: null };

function addressSuggest(q) {
  if (addrCache.q !== q) {
    Object.assign(addrCache, { q, hits: null });
    clearTimeout(addrCache.timer);
    addrCache.timer = setTimeout(async () => {
      let hits = [];
      try {
        hits = await api(`/api/geocode?q=${encodeURIComponent(q)}`);
      } catch {
        hits = [];
      }
      if (addrCache.q === q) {
        addrCache.hits = hits;
        queueRender();
      }
    }, 500);
  }
  if (addrCache.hits == null) return el('p', { class: 'hint' }, 'Looking up this address…');
  if (!addrCache.hits.length) return null;
  return el('div', { class: 'addr-suggest' },
    el('b', {}, 'Search classes near this address'),
    el('ul', { class: 'loc-list' }, ...addrCache.hits.map((h) =>
      el('li', {}, el('button', { dir: 'auto', onclick: () => {
        state.q = '';
        $('q').value = '';
        setPlace(h);
      } }, icon(ICONS.pin), el('span', {}, h.label, h.detail && h.detail !== h.label ? el('small', { class: 'addr-detail' }, h.detail) : null))))));
}

function emptyState() {
  const q = state.q.trim();
  if (q.length >= 3) {
    return el('div', { class: 'empty' }, el('b', { dir: 'auto' }, `No class, studio or coach matches “${q}”`), addressSuggest(q));
  }
  if (state.type === 'gym') {
    return el('div', { class: 'empty' }, el('b', {}, 'No gyms found here'), 'Try a wider distance in the filters.');
  }
  const scopeHint =
    state.scope === 'favorites'
      ? 'None of your favorite studios have classes here. Star studios from a class or the map.'
      : state.scope === 'visited'
        ? 'No classes at studios you have visited. Try a longer time window.'
        : state.scope === 'nonstudio'
        ? 'No bookable classes here at places that are not studios. Try a wider distance or the Martial category.'
        : 'Try a wider distance, another time, or turn off "Bookable only".';
  return el(
    'div',
    { class: 'empty' },
    el('b', {}, 'No classes found'),
    scopeHint,
    el(
      'div',
      {},
      el('button', {
        class: 'secondary',
        onclick: () => {
          state.dist = DIST_OPTIONS.find((d) => d > state.dist) ?? 10;
          store.set('dist', state.dist);
          runSearch();
        },
      }, 'Search farther'),
    ),
  );
}

function renderList() {
  const list = $('list');
  if (!state.place) {
    list.replaceChildren(
      el('div', { class: 'empty' }, el('b', {}, 'Find a class near you'), 'Pick your location or an address to see classes you can book.',
        el('div', {}, el('button', { class: 'primary', onclick: openLocationSheet }, icon(ICONS.pin), 'Choose location'))),
    );
    return;
  }
  if (state.type === 'gym') {
    const gyms = visibleGyms();
    if (gyms.length) {
      list.replaceChildren(el('p', { class: 'hint gym-hint' }, 'No booking needed: go there and check in with the Freefit app at the entrance.'), ...gymCards(gyms), ...(state.searching ? [el('div', { class: 'skeleton' })] : []));
    } else {
      list.replaceChildren(...(state.searching ? Array.from({ length: 6 }, () => el('div', { class: 'skeleton' })) : [emptyState()]));
    }
    return;
  }
  const lessons = visibleLessons();
  const matchedGyms = state.q.trim().length >= 2 ? visibleGyms() : [];
  if (!lessons.length && matchedGyms.length) {
    list.replaceChildren(el('div', { class: 'group-title' }, 'Gyms & walk-in places'), ...gymCards(matchedGyms));
    return;
  }
  if (!lessons.length) {
    list.replaceChildren(...(state.searching ? Array.from({ length: 6 }, () => el('div', { class: 'skeleton' })) : [emptyState()]));
    return;
  }
  const nodes = state.sort === 'studio' ? byStudio(lessons) : byTime(lessons);
  if (matchedGyms.length) nodes.push(el('div', { class: 'group-title' }, 'Gyms & walk-in places'), ...gymCards(matchedGyms));
  if (state.searching) nodes.push(el('div', { class: 'skeleton' }));
  list.replaceChildren(...nodes);
}

function byTime(lessons) {
  const sorted = [...lessons].sort((a, b) => (a.start ?? 0) - (b.start ?? 0) || (state.clubs.get(a.clubId)?.km ?? 0) - (state.clubs.get(b.clubId)?.km ?? 0));
  const nodes = [];
  let lastGroup = null;
  for (const l of sorted) {
    const group = l.start ? `${dayLabel(l.start)} · ${pad(new Date(l.start).getHours())}:00` : 'Time unknown';
    if (group !== lastGroup) {
      nodes.push(el('div', { class: 'group-title' }, group));
      lastGroup = group;
    }
    nodes.push(lessonCard(l));
  }
  return nodes;
}

function byStudio(lessons) {
  const groups = new Map();
  for (const l of lessons) {
    if (!groups.has(l.clubId)) groups.set(l.clubId, []);
    groups.get(l.clubId).push(l);
  }
  const rank = (id) => (state.favorites.has(id) ? 0 : visitsOf(id) ? 1 : 2);
  const ordered = [...groups].sort(([a], [b]) => rank(a) - rank(b) || (state.clubs.get(a)?.km ?? 0) - (state.clubs.get(b)?.km ?? 0));
  const nodes = [];
  for (const [clubId, ls] of ordered) {
    const club = state.clubs.get(clubId);
    nodes.push(
      el('button', { class: 'studio-head', onclick: () => openClubSheet(clubId) },
        club?.logo ? el('img', { src: club.logo, alt: '', loading: 'lazy' }) : el('span', { class: 'logo' }),
        el('div', {}, el('b', { dir: 'auto' }, club?.name ?? ''), el('small', { dir: 'auto' }, [`${club?.km ?? '?'} km`, club?.address].filter(Boolean).join(' · ')), clubTags(clubId))),
    );
    for (const l of ls.sort((a, b) => (a.start ?? 0) - (b.start ?? 0))) nodes.push(lessonCard(l, { showClub: false }));
  }
  return nodes;
}

function renderProgress() {
  const bar = $('progress').firstElementChild;
  const { done, total } = state.progress;
  if (state.searching) {
    bar.style.opacity = '1';
    bar.style.width = `${total ? Math.max(6, (done / total) * 100) : 6}%`;
  } else {
    bar.style.width = '100%';
    bar.style.opacity = '0';
    setTimeout(() => !state.searching && (bar.style.width = '0'), 450);
  }
}

function render() {
  renderPlace();
  renderProgress();
  renderFilters();
  renderBanner();
  renderList();
  if (state.tab === 'map') renderMap();
}

$('q').addEventListener('input', (e) => {
  state.q = e.target.value;
  queueRender();
});
$('onlyOpen').checked = state.onlyOpen;
$('onlyOpen').addEventListener('change', (e) => {
  state.onlyOpen = e.target.checked;
  store.set('onlyOpen', state.onlyOpen);
  render();
});
$('sortBtn').onclick = () => {
  state.sort = state.sort === 'time' ? 'studio' : 'time';
  store.set('sort', state.sort);
  render();
};
$('refreshBtn').onclick = () => {
  if (state.tab === 'bookings') loadBookings();
  else if (state.tab === 'me') loadMe();
  else runSearch();
};

// ---------- lesson sheet & booking ----------

function openLesson(l) {
  const club = state.clubs.get(l.clubId) ?? {};
  const dur = l.start && l.end ? Math.round((l.end - l.start) / 60_000) : null;
  const facts = el('dl', { class: 'facts' });
  const fact = (k, ...v) => facts.append(el('dt', {}, k), el('dd', { dir: 'auto' }, ...v));
  if (l.start) fact('When', `${dayLabel(l.start)}, ${fmtTime(l.start)}${l.end ? `–${fmtTime(l.end)}` : ''}${dur ? ` (${dur} min)` : ''}`);
  if (l.coach) fact('Coach', l.coach);
  if (l.slots != null) fact('Spots', `${l.slots} left`);
  fact('Studio', club.name ?? '', club.km != null ? ` · ${club.km} km` : '');
  if (club.address) fact('Address', club.address);
  if (l.cancelHours) fact('Cancel', `Free cancellation up to ${l.cancelHours} h before start`);
  if (l.studioQuota === false) fact('Quota', 'Does not use one of your 16 studio entries');
  else if (l.studioQuota === true) fact('Quota', 'Uses 1 studio entry');
  const visits = visitsOf(l.clubId);
  if (visits) fact('History', `You've been here ${visits === 1 ? 'once' : `${visits} times`}`);

  const notice = el('div');
  if (l.status !== 'open' && l.reason) notice.append(el('div', { class: `notice ${l.status === 'booked' ? 'ok' : 'bad'}`, dir: 'auto' }, l.reason));
  if (l.note) notice.append(el('div', { class: 'notice warn', dir: 'auto' }, l.note));

  const actions = el('div', { class: 'actions' });
  if (l.status === 'open') actions.append(el('button', { class: 'primary', onclick: (e) => startBooking(l, e.currentTarget, notice) }, 'Book this class'));
  if (l.status === 'booked' && l.orderNum) actions.append(el('button', { class: 'danger', onclick: () => confirmCancel(l.orderNum, `${l.name} at ${club.name}`) }, 'Cancel booking'));
  actions.append(
    el('div', { class: 'row-actions' },
      club.lat != null ? el('a', { class: 'secondary', href: directionsUrl(club.lat, club.lng), target: '_blank', rel: 'noopener' }, icon(ICONS.nav), 'Directions') : null,
      club.phone ? el('a', { class: 'secondary', href: `tel:${club.phone}` }, icon(ICONS.phone), 'Call') : null),
    el('button', { class: 'secondary', onclick: () => openClubSheet(l.clubId) }, 'All classes at this studio'),
  );

  const star = starButton(l.clubId);
  const info = el('div', { class: 'club-info' }, el('div', { class: 'skeleton', style: 'height:60px' }));
  openSheet(
    el('div', { class: 'sheet-head' }, el('div', {}, el('h2', { dir: 'auto' }, l.name), el('div', { class: 'sub', dir: 'auto' }, club.name ?? '')), star),
    facts,
    notice,
    actions,
    info,
  );
  loadClubInfo(l.clubId, info, star);
}

async function loadClubInfo(clubId, target, star) {
  try {
    const c = await api(`/api/club?id=${encodeURIComponent(clubId)}`);
    if (c.favorite && !state.favorites.has(String(clubId))) {
      state.favorites.add(String(clubId));
      saveFavorites();
      star?.repaint();
      queueRender();
    }
    const parts = [el('h3', { dir: 'auto' }, `About ${c.name ?? 'the studio'}`)];
    if (c.images?.length) parts.push(el('div', { class: 'gallery' }, ...c.images.slice(0, 8).map((src) => el('img', { src, loading: 'lazy', alt: '' }))));
    if (c.hours?.length) parts.push(el('p', {}, el('b', {}, 'Opening hours'), '\n', c.hours.map(([d, h]) => `${d}: ${h}`).join('\n')));
    if (c.parking) parts.push(el('p', { dir: 'auto' }, el('b', {}, 'Parking: '), c.parking));
    for (const n of c.notes ?? []) parts.push(el('p', { class: 'notice warn', dir: 'auto' }, n));
    if (c.about) parts.push(el('p', { dir: 'auto' }, c.about));
    if (c.site) parts.push(el('p', {}, el('a', { href: /^https?:/.test(c.site) ? c.site : `https://${c.site}`, target: '_blank', rel: 'noopener' }, 'Studio website')));
    target.replaceChildren(...parts);
  } catch {
    target.replaceChildren();
  }
}

async function startBooking(l, button, notice) {
  button.disabled = true;
  button.textContent = 'Checking your plan…';
  try {
    const check = await api('/api/book/check', { clubId: l.clubId, lessonId: l.id });
    if (!check.allowed) {
      notice.replaceChildren(el('div', { class: 'notice bad', dir: 'auto' }, check.message || 'Your plan does not allow this booking.'));
      button.remove();
      return;
    }
    const confirmBtn = el('button', { class: 'primary' }, 'Confirm booking');
    const backBtn = el('button', { class: 'secondary', onclick: () => openLesson(l) }, 'Not now');
    notice.replaceChildren(el('div', { class: 'notice ok', dir: 'auto' }, check.message || 'You can book this class.'));
    button.replaceWith(confirmBtn);
    confirmBtn.after(backBtn);
    confirmBtn.onclick = async () => {
      confirmBtn.disabled = backBtn.disabled = true;
      confirmBtn.textContent = 'Booking…';
      try {
        const result = await api('/api/book', { clubId: l.clubId, lessonId: l.id });
        Object.assign(l, { status: 'booked', reason: 'You are booked' });
        render();
        const club = state.clubs.get(l.clubId) ?? {};
        openSheet(
          el('h2', {}, 'You’re booked!'),
          el('p', { class: 'sub', dir: 'auto' }, `${l.name} · ${club.name ?? ''}`),
          result.message ? el('div', { class: 'notice ok', dir: 'auto' }, result.message) : null,
          el('div', { class: 'actions' },
            l.start ? el('button', { class: 'primary', onclick: () => downloadIcs({ id: `${l.clubId}-${l.id}`, title: l.name, start: l.start, end: l.end, place: [club.name, club.address].filter(Boolean).join(', '), coach: l.coach }) }, icon(ICONS.cal), 'Add to calendar') : null,
            el('button', { class: 'secondary', onclick: () => { closeSheet(); setTab('bookings'); } }, 'See my bookings')),
          el('p', { class: 'hint' }, 'Remember to check in from the Freefit app when you arrive.'),
        );
        loadBookings();
      } catch (err) {
        notice.replaceChildren(el('div', { class: 'notice bad', dir: 'auto' }, err.message));
        confirmBtn.remove();
        backBtn.disabled = false;
      }
    };
  } catch (err) {
    notice.replaceChildren(el('div', { class: 'notice bad', dir: 'auto' }, err.message));
    button.disabled = false;
    button.textContent = 'Try again';
  }
}

function confirmCancel(orderNum, what) {
  const yes = el('button', { class: 'danger' }, 'Yes, cancel it');
  const no = el('button', { class: 'secondary', onclick: closeSheet }, 'Keep booking');
  const msg = el('div');
  yes.onclick = async () => {
    yes.disabled = no.disabled = true;
    yes.textContent = 'Cancelling…';
    try {
      const result = await api('/api/cancel', { orderNum });
      closeSheet();
      toast(result.message || 'Booking cancelled', 4000);
      for (const l of state.lessons) if (l.orderNum === orderNum) Object.assign(l, { status: 'open', reason: null, orderNum: null });
      render();
      loadBookings();
    } catch (err) {
      msg.replaceChildren(el('div', { class: 'notice bad', dir: 'auto' }, err.message));
      yes.disabled = no.disabled = false;
      yes.textContent = 'Yes, cancel it';
    }
  };
  openSheet(el('h2', {}, 'Cancel this booking?'), el('p', { class: 'sub', dir: 'auto' }, what), msg, el('div', { class: 'actions' }, yes, no));
}

function downloadIcs({ id, title, start, end, place, coach }) {
  const fmt = (d) => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const esc = (s) => String(s ?? '').replace(/[\\;,]/g, (m) => `\\${m}`).replace(/\n/g, '\\n');
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//FitNow//EN', 'BEGIN:VEVENT',
    `UID:fitnow-${id}@local`, `DTSTAMP:${fmt(Date.now())}`, `DTSTART:${fmt(start)}`, `DTEND:${fmt(end ?? start + 3_600_000)}`,
    `SUMMARY:${esc(title)}`, `LOCATION:${esc(place)}`, `DESCRIPTION:${esc([coach ? `Coach: ${coach}` : '', 'Check in from the Freefit app when you arrive.'].filter(Boolean).join('\n'))}`,
    'BEGIN:VALARM', 'TRIGGER:-PT60M', 'ACTION:DISPLAY', 'DESCRIPTION:Class in 1 hour', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  const a = el('a', { href: URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })), download: 'class.ics' });
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

// ---------- studio sheet ----------

async function openClubSheet(clubId) {
  const known = state.clubs.get(String(clubId));
  const star = starButton(clubId);
  const body = el('div', {}, el('div', { class: 'skeleton' }), el('div', { class: 'skeleton' }));
  const info = el('div', { class: 'club-info' });
  const head = el('div', { class: 'sheet-head' }, el('div', {}, el('h2', { dir: 'auto' }, known?.name ?? 'Studio'), el('div', { class: 'sub', dir: 'auto' }, known ? `${known.address ?? ''} · ${known.km} km` : '')), star);
  openSheet(head, body, info);
  loadClubInfo(clubId, info, star);
  try {
    const q = new URLSearchParams({ id: clubId, ...(state.place ? { lat: state.place.lat, lng: state.place.lng } : {}) });
    const { club, lessons, error } = await api(`/api/club/lessons?${q}`);
    if (!state.clubs.has(club.id)) state.clubs.set(club.id, club);
    head.replaceWith(
      el('div', { class: 'sheet-head' }, el('div', {}, el('h2', { dir: 'auto' }, club.name), el('div', { class: 'sub', dir: 'auto' }, [club.address, club.km != null ? `${club.km} km` : null].filter(Boolean).join(' · '))), star),
    );
    for (const l of lessons) l.type = classify(l, club.name);
    const nodes = [];
    if (error) nodes.push(el('div', { class: 'notice warn', dir: 'auto' }, 'Classes here cannot be booked online through Freefit. Call the place to reserve a spot.'));
    else if (state.gyms.has(club.id)) {
      const entry = await api(`/api/entry?id=${encodeURIComponent(club.id)}`).catch(() => null);
      nodes.push(
        entry && !entry.allowed
          ? el('div', { class: 'notice bad', dir: 'auto' }, entry.message || 'Your plan does not allow entry here right now.')
          : el('div', { class: 'notice ok', dir: 'auto' }, el('b', {}, entry ? 'Your plan allows entry here. ' : ''), 'No booking needed: go there and check in with the Freefit app at the entrance.', entry?.message ? el('div', { dir: 'auto' }, entry.message) : null),
      );
    }
    else if (!lessons.length) nodes.push(el('p', { class: 'hint' }, 'No classes on the schedule for the next week.'));
    let day = null;
    for (const l of lessons) {
      const d = l.start ? dayLabel(l.start) : 'Time unknown';
      if (d !== day) {
        nodes.push(el('div', { class: 'day-title' }, d));
        day = d;
      }
      nodes.push(lessonCard(l, { showClub: false }));
    }
    nodes.push(
      el('div', { class: 'row-actions', style: 'margin-top:10px' },
        club.lat != null ? el('a', { class: 'secondary', href: directionsUrl(club.lat, club.lng), target: '_blank', rel: 'noopener' }, icon(ICONS.nav), 'Directions') : null,
        club.phone ? el('a', { class: 'secondary', href: `tel:${club.phone}` }, icon(ICONS.phone), 'Call') : null),
    );
    body.replaceChildren(...nodes);
  } catch (err) {
    body.replaceChildren(el('div', { class: 'notice bad' }, err.message));
  }
}

// ---------- map ----------

let map = null;
let mapLayer = null;
let mapKey = '';

function renderMap() {
  if (!window.L) return;
  if (!map) {
    map = L.map('map', { zoomControl: false });
    L.control.zoom({ position: 'topright' }).addTo(map);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    mapLayer = L.layerGroup().addTo(map);
  }
  setTimeout(() => map.invalidateSize(), 0);
  if (!state.place) return map.setView([32.08, 34.78], 12);

  const byClub = new Map();
  for (const l of visibleLessons()) {
    if (!byClub.has(l.clubId)) byClub.set(l.clubId, []);
    byClub.get(l.clubId).push(l);
  }
  const prefix = `${state.place.lat},${state.place.lng},${state.dist}|`;
  const key = `${prefix}${[...byClub].map(([id, ls]) => `${id}:${ls.length}:${state.favorites.has(id) ? 1 : 0}`).join(',')}`;
  if (key === mapKey) return;
  const placeChanged = !mapKey.startsWith(prefix);
  mapKey = key;

  mapLayer.clearLayers();
  const center = [state.place.lat, state.place.lng];
  L.circle(center, { radius: state.dist * 1000, color: '#4f46e5', weight: 1.5, fillOpacity: 0.06 }).addTo(mapLayer);
  L.marker(center, { icon: L.divIcon({ className: '', html: '<div class="me-marker"></div>', iconSize: [16, 16] }) }).addTo(mapLayer);
  for (const [clubId, ls] of byClub) {
    const club = state.clubs.get(clubId);
    if (!club) continue;
    const bookable = ls.filter((l) => l.status === 'open').length;
    const fav = state.favorites.has(clubId);
    const size = bookable > 9 ? 32 : 28;
    L.marker([club.lat, club.lng], {
      icon: L.divIcon({
        className: '',
        html: `<div class="club-marker${bookable ? '' : ' none'}" style="width:${size}px;height:${size}px;${fav ? 'border-color:#f6c344' : ''}">${fav ? '★' : bookable || ls.length}</div>`,
        iconSize: [size, size],
      }),
      title: club.name,
      zIndexOffset: fav ? 1000 : 0,
    })
      .on('click', () => openClubSheet(clubId))
      .addTo(mapLayer);
  }
  if (placeChanged) map.fitBounds(L.latLng(center).toBounds(state.dist * 2000), { padding: [10, 10] });
}

// ---------- bookings & history ----------

async function loadBookings() {
  try {
    const orders = await api('/api/orders');
    state.orders = orders.filter((o) => !o.start || o.start > Date.now() - 2 * 3_600_000).sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
    renderOrders();
  } catch (err) {
    $('orders').replaceChildren(el('div', { class: 'notice bad' }, err.message));
  }
  renderHistory();
}

function renderOrders() {
  const badge = $('ordersBadge');
  badge.textContent = state.orders.length;
  badge.classList.toggle('hidden', !state.orders.length);
  if (!state.orders.length) {
    $('orders').replaceChildren(el('div', { class: 'empty' }, el('b', {}, 'No upcoming bookings'), 'Book a class from the Explore tab.'));
    return;
  }
  $('orders').replaceChildren(
    ...state.orders.map((o) =>
      el('div', { class: 'order' },
        el('div', { class: 'time-col' }, el('b', {}, o.start ? fmtTime(o.start) : '–'), el('small', {}, o.start ? dayLabel(o.start) : o.rawDate ?? '')),
        el('div', { class: 'card-main' },
          el('h3', { dir: 'auto' }, o.lesson || o.clubName),
          el('div', { class: 'sub', dir: 'auto' }, o.lesson ? o.clubName : o.address ?? ''),
          o.coach ? el('div', { class: 'sub', dir: 'auto' }, o.coach) : null),
        el('div', { class: 'order-actions' },
          o.start ? el('button', { class: 'pill booked', onclick: () => downloadIcs({ id: o.orderNum, title: o.lesson || o.clubName, start: o.start, place: [o.clubName, o.address].filter(Boolean).join(', '), coach: o.coach }) }, 'Calendar') : null,
          o.lat != null ? el('a', { class: 'pill open', href: directionsUrl(o.lat, o.lng), target: '_blank', rel: 'noopener' }, 'Directions') : null,
          o.cancelAllowed ? el('button', { class: 'pill full', onclick: () => confirmCancel(o.orderNum, `${o.lesson || ''} ${o.clubName}`.trim()) }, 'Cancel') : null)),
    ),
  );
}

async function loadHistory() {
  try {
    state.history = await api('/api/history');
  } catch {
    state.history = [];
  }
  state.visits = new Map();
  for (const h of state.history) {
    if (h.cancelled) continue;
    const v = state.visits.get(h.clubId) ?? { count: 0, last: 0 };
    v.count++;
    v.last = Math.max(v.last, h.start ?? 0);
    state.visits.set(h.clubId, v);
  }
  queueRender();
  renderHistory();
}

function historyStatus(h) {
  if (h.cancelled) return el('span', { class: 'pill closed' }, 'Cancelled');
  if (h.isOrder && !h.checkedIn && h.start && h.start < Date.now()) return el('span', { class: 'pill low' }, 'No check-in');
  if (h.isOrder && h.checkedIn) return el('span', { class: 'pill open' }, 'Checked in');
  return el('span', { class: 'pill booked' }, 'Visited');
}

function renderHistory() {
  const target = $('history');
  if (!target) return;
  if (!state.history.length) {
    target.replaceChildren(el('p', { class: 'hint' }, 'No visits yet.'));
    return;
  }
  const items = state.history.slice(0, 15).map((h) =>
    el('div', { class: 'order' },
      el('div', { class: 'time-col' }, el('b', {}, h.start ? fmtTime(h.start) : '–'), el('small', {}, h.start ? shortDate(h.start) : '')),
      el('div', { class: 'card-main' },
        el('h3', { dir: 'auto' }, h.lesson || h.clubName),
        el('div', { class: 'sub', dir: 'auto' }, [h.lesson ? h.clubName : null, h.city].filter(Boolean).join(' · ')),
        h.coach ? el('div', { class: 'sub', dir: 'auto' }, h.coach) : null),
      el('div', { class: 'order-actions' }, historyStatus(h), el('button', { class: 'pill open', onclick: () => openClubSheet(h.clubId) }, 'Book again'))),
  );
  target.replaceChildren(...items);
}

// ---------- me ----------

async function loadMe() {
  try {
    const [me, inbox] = await Promise.all([api('/api/me'), api('/api/inbox')]);
    state.inbox = inbox;
    renderAccount(me);
    renderInbox();
  } catch (err) {
    $('account').replaceChildren(el('div', { class: 'notice bad' }, err.message));
  }
}

function renderAccount(me) {
  const meters = me.limits
    .filter((l) => Number(l.limit) > 0)
    .map((l) =>
      el('div', { class: 'meter' },
        el('div', { class: 'meter-row', dir: 'auto' }, el('span', {}, l.text || 'Monthly limit'), el('b', { dir: 'ltr' }, `${l.used} / ${l.limit} used`)),
        el('div', { class: 'meter-bar' }, el('div', { style: `width:${Math.min(100, (l.used / l.limit) * 100)}%` }))),
    );
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const real = state.history.filter((h) => !h.cancelled);
  const thisMonth = real.filter((h) => (h.start ?? 0) >= monthStart.getTime()).length;
  const noShows = real.filter((h) => h.isOrder && !h.checkedIn && h.start && h.start < Date.now()).length;
  $('account').replaceChildren(
    el('div', { class: 'account' },
      el('h2', { dir: 'auto' }, me.name || 'Your account'),
      el('div', { class: 'sub', dir: 'auto' }, [me.company, me.active ? 'Membership active' : 'Membership inactive'].filter(Boolean).join(' · ')),
      ...meters,
      el('div', { class: 'stat-row' },
        el('div', { class: 'stat' }, el('b', {}, thisMonth), el('small', {}, 'visits this month')),
        el('div', { class: 'stat' }, el('b', {}, state.visits.size), el('small', {}, 'studios tried')),
        el('div', { class: 'stat' }, el('b', {}, state.favorites.size), el('small', {}, 'favorites'))),
      noShows ? el('p', { class: 'notice warn', style: 'margin-top:12px' }, `${noShows} recent booking${noShows > 1 ? 's' : ''} without check-in. Freefit may count no-shows against you.`) : null),
  );
}

function renderInbox() {
  const { messages, news } = state.inbox ?? { messages: [], news: [] };
  const unread = messages.filter((m) => !state.readMessages.has(m.id));
  const badge = $('inboxBadge');
  badge.textContent = unread.length;
  badge.classList.toggle('hidden', !unread.length);

  const showMsgs = (n) =>
    $('messages').replaceChildren(
      ...(messages.length ? messages.slice(0, n).map((m) =>
        el('div', { class: `list-item${state.readMessages.has(m.id) ? '' : ' unread'}` }, el('p', { dir: 'auto' }, m.text), el('div', { class: 'meta' }, m.date ? `${dayLabel(m.date)}, ${fmtTime(m.date)}` : ''))) : [el('p', { class: 'hint' }, 'No messages.')]),
      messages.length > n ? el('button', { class: 'more-btn', onclick: () => showMsgs(messages.length) }, `Show all ${messages.length}`) : null,
    );
  showMsgs(4);
  if (state.tab === 'me' && unread.length) {
    for (const m of messages) state.readMessages.add(m.id);
    store.set('readMessages', [...state.readMessages]);
    setTimeout(() => badge.classList.add('hidden'), 1500);
  }

  const showNews = (n) =>
    $('news').replaceChildren(
      ...news.slice(0, n).map((item) =>
        el(item.url ? 'a' : 'div', { class: 'list-item news', href: item.url, target: item.url ? '_blank' : null, rel: item.url ? 'noopener' : null, style: 'text-decoration:none;color:inherit' },
          item.image ? el('img', { src: item.image, alt: '', loading: 'lazy' }) : null,
          el('div', {}, el('h3', { dir: 'auto' }, item.title), el('p', { dir: 'auto' }, item.content), el('div', { class: 'meta' }, item.date ? shortDate(item.date) : ''))),
      ),
      news.length > n ? el('button', { class: 'more-btn', onclick: () => showNews(news.length) }, 'Show more') : null,
    );
  showNews(5);
}

$('logoutBtn').onclick = async () => {
  if (!confirm('Disconnect this app from your Freefit account? You will need to connect it again to use it.')) return;
  backend.logout();
  showLogin();
};

// ---------- tabs ----------

function setTab(tab) {
  state.tab = tab;
  for (const b of document.querySelectorAll('.tabbar button')) b.classList.toggle('active', b.dataset.tab === tab);
  for (const v of ['classes', 'map', 'bookings', 'me']) $(`view-${v}`).classList.toggle('hidden', v !== tab);
  if (tab === 'map') renderMap();
  if (tab === 'bookings') loadBookings();
  if (tab === 'me') loadMe();
  history.replaceState(null, '', tab === 'classes' ? location.pathname : `#${tab}`);
  window.scrollTo({ top: 0 });
}
for (const b of document.querySelectorAll('.tabbar button')) b.onclick = () => setTab(b.dataset.tab);

// ---------- login ----------

function showLogin() {
  $('login').classList.remove('hidden');
  $('shell').classList.add('hidden');
}
async function showApp() {
  $('login').classList.add('hidden');
  $('shell').classList.remove('hidden');
  render();
  if (state.place) runSearch();
  else openLocationSheet();
  loadHistory();
  loadBookings();
  api('/api/me').then((me) => {
    const first = (me.name || '').trim().split(/\s+/)[0];
    if (!first) return;
    $('hello').textContent = `Hi, ${first} 👋`;
    $('avatarBtn').textContent = first[0];
  }).catch(() => null);
  api('/api/inbox').then((inbox) => {
    state.inbox = inbox;
    renderInbox();
  }).catch(() => null);
  const tab = location.hash.slice(1);
  if (['map', 'bookings', 'me'].includes(tab)) setTab(tab);
}

async function withBusy(button, fn) {
  $('loginError').textContent = '';
  button.disabled = true;
  try {
    await fn();
  } catch (err) {
    $('loginError').textContent = err.message;
  } finally {
    button.disabled = false;
  }
}
$('connect').onclick = () => withBusy($('connect'), async () => {
  backend.importSetup($('setupCode').value);
  $('setupCode').value = '';
  showApp();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.place && Date.now() - state.lastSearchAt > 3 * 60_000 && !state.searching) runSearch();
});

{
  const p = new URLSearchParams(location.search);
  const lat = Number(p.get('lat'));
  const lng = Number(p.get('lng'));
  if (TYPES.some((t) => t.id === p.get('type'))) state.type = p.get('type');
  if (p.has('lat') && Number.isFinite(lat) && Number.isFinite(lng)) {
    state.place = { label: p.get('label') || 'Shared location', lat, lng };
    store.set('place', state.place);
    history.replaceState(null, '', location.pathname + location.hash);
  }
}

{
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const setup = location.hash.startsWith('#setup=') ? location.hash : null;
  const start = () => (backend.connected() ? showApp() : showLogin());
  if (setup) {
    try {
      backend.importSetup(setup);
    } catch (err) {
      $('loginError').textContent = err.message;
    }
  }
  const phone = /iPhone|iPad|Android/i.test(navigator.userAgent);
  if (setup && backend.connected() && phone && !standalone) {
    // The home-screen app has its own storage, so the link stays in the address bar for "Add to Home Screen" to carry over.
    $('install').classList.remove('hidden');
    $('shell').classList.add('hidden');
    $('installSkip').onclick = () => {
      history.replaceState(null, '', location.pathname);
      $('install').classList.add('hidden');
      start();
    };
  } else {
    if (setup) history.replaceState(null, '', location.pathname);
    start();
  }
}

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => null);
