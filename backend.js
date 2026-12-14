// Talks to Freefit straight from the browser; the account values live only in this device's localStorage.
(() => {
const BASE = 'https://ffservice.freefit.co.il/MobileManagementService/';
const SESSION_KEY = 'ff.session';
const ANDROID_APP_VER = '3.3.16';
const CLUBS_TTL_MS = 30 * 60_000;
const LOGIN_TTL_MS = 10 * 60_000;
const LESSONS_TTL_MS = 2 * 60_000;
const LIMIT_TTL_MS = 10 * 60_000;
const CONCURRENCY = 6;

function loadSession() {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY));
    return s?.id && s.phone && s.androidId ? s : null;
  } catch {
    return null;
  }
}

function resetCaches() {
  Object.assign(cache, { login: null, loginAt: 0, clubs: null, clubsById: new Map(), clubsAt: 0 });
  for (const m of [lessonCache, limitCache, clubInfoCache, categoryCache]) m.clear();
}

// The setup code is base64url JSON produced on the computer that already holds the account values.
function importSetup(code) {
  const raw = String(code ?? '').trim().replace(/^.*#setup=/, '');
  let s;
  try {
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    s = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))));
  } catch {
    throw new ApiError('That setup code is not valid', 400);
  }
  if (!/^05\d{8}$/.test(s?.phone ?? '') || !Number.isInteger(Number(s?.id)) || !/^[0-9a-f]{16,64}$/i.test(s?.androidId ?? '')) {
    throw new ApiError('That setup code is not valid', 400);
  }
  session = { phone: s.phone, id: Number(s.id), androidId: s.androidId, appVer: s.appVer ?? ANDROID_APP_VER, pushToken: s.pushToken ?? '' };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  resetCaches();
}

function logout() {
  session = null;
  localStorage.removeItem(SESSION_KEY);
  resetCaches();
}

class ApiError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

let session = loadSession();
const cache = { login: null, loginAt: 0, clubs: null, clubsById: new Map(), clubsAt: 0 };
const lessonCache = new Map();
const limitCache = new Map();
const clubInfoCache = new Map();

const appVer = () => session?.appVer ?? ANDROID_APP_VER;
const pushToken = () => session?.pushToken ?? '';
// Both apps send two random digits (10-19) followed by the device id (Android: ANDROID_ID, iOS: a 32-hex vendor id), re-rolled per call.
const token = () => `${10 + Math.floor(Math.random() * 10)}${session.androidId}`;
const baseBody = () => ({ ID: String(session.id), Phone: session.phone, Token: token() });

function parseData(data) {
  if (typeof data !== 'string') return data;
  const trimmed = data.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return data;
  }
}

async function callRaw(endpoint, body) {
  let res;
  try {
    res = await fetch(BASE + endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    // A blocked gateway reply carries no CORS headers, so it surfaces here as a plain network failure.
    throw new ApiError(navigator.onLine === false ? 'You are offline.' : 'Could not reach Freefit. It only answers from Israeli networks: turn off any VPN and try again.');
  }
  const text = await res.text();
  if (res.status === 403 && /Application-Gateway/i.test(text)) {
    throw new ApiError('Freefit rejected this network (403 from its gateway). It blocks non-Israeli IPs: turn off the VPN and retry.');
  }
  if (!res.ok) throw new ApiError(`${endpoint}: HTTP ${res.status} ${text.slice(0, 200)}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(`${endpoint}: non-JSON response ${text.slice(0, 200)}`);
  }
}

async function callEnvelope(endpoint, body) {
  const envelope = await callRaw(endpoint, body);
  if (Number(envelope.Error ?? 0) !== 0) {
    throw new ApiError(envelope.Message || `${endpoint}: error ${envelope.Error}`, 400);
  }
  return { data: parseData(envelope.Data), message: envelope.Message ?? '' };
}

const call = async (endpoint, body) => (await callEnvelope(endpoint, body)).data;

const truthy = (v) => v === true || v === 1 || (typeof v === 'string' && /^(true|1)$/i.test(v));

function parseDate(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return new Date(v < 1e11 ? v * 1000 : v);
  const s = String(v).trim();
  let m = s.match(/\/Date\((-?\d+)/);
  if (m) return new Date(Number(m[1]));
  if (/^\d{10,13}(\.\d+)?$/.test(s)) return parseDate(Number(s));
  m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4}|\d{2})(?![\d])(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return new Date(year, +m[2] - 1, +m[1], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

const pad = (n) => String(n).padStart(2, '0');
const dotted = (d) =>
  `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

function distanceKm(lat1, lng1, lat2, lng2) {
  const rad = (x) => (x * Math.PI) / 180;
  const a =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

function clubCoords(club) {
  const extra = [...(club.ClubCoordinates ?? [])].sort((a, b) => truthy(b.IsMainCoordinates) - truthy(a.IsMainCoordinates));
  for (const c of [club, ...extra]) {
    const lat = Number(c.latitude);
    const lng = Number(c.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) return { lat, lng };
  }
  return null;
}

const CLASS_FLAGS = ['IsClassSchedule', 'IsStudio', 'IsStudioRbox', 'IsStudioLeap', 'IsStudioFizikal', 'IsStudioBoostapp', 'IsStudioFeatShare'];
const hasClasses = (club) => CLASS_FLAGS.some((f) => truthy(club[f]));

async function getLogin(force = false) {
  if (!force && cache.login && Date.now() - cache.loginAt < LOGIN_TTL_MS) return cache.login;
  const data = await call('Login', { ...baseBody(), PushToken: pushToken(), AppVer: appVer() });
  setLogin(Array.isArray(data) ? data[0] : data);
  return cache.login;
}

function setLogin(login) {
  if (!login) return;
  cache.login = login;
  cache.loginAt = Date.now();
}

async function getClubs() {
  if (cache.clubs && Date.now() - cache.clubsAt < CLUBS_TTL_MS) return cache.clubs;
  const login = await getLogin();
  const data = await call('GetMobileFullData', { ...baseBody(), BinID: String(login?.BinID ?? '') });
  const clubs = [...(data?.ClubList ?? [])];
  const voucherIds = new Set((data?.VoucherClubList ?? []).map((c) => String(c.RecordID)));
  if (truthy(login?.HasVouchers)) {
    const seen = new Set(clubs.map((c) => String(c.RecordID)));
    for (const c of data?.VoucherClubList ?? []) if (!seen.has(String(c.RecordID))) clubs.push(c);
  }
  for (const c of clubs) c._isVoucherClub = voucherIds.has(String(c.RecordID));
  cache.clubs = clubs;
  cache.clubsById = new Map(clubs.map((c) => [String(c.RecordID), c]));
  cache.clubsAt = Date.now();
  return clubs;
}

async function getClub(clubId) {
  await getClubs();
  const club = cache.clubsById.get(String(clubId));
  if (!club) throw new ApiError('Unknown club', 404);
  return club;
}

async function getLessons(clubId, { fresh = false } = {}) {
  const key = String(clubId);
  const hit = lessonCache.get(key);
  if (!fresh && hit && Date.now() - hit.at < LESSONS_TTL_MS) {
    if (hit.error) throw new ApiError(hit.error, 400);
    return hit.list;
  }
  try {
    const list = await call('GetClubLessonList', { ...baseBody(), ClubID: key });
    lessonCache.set(key, { at: Date.now(), list: Array.isArray(list) ? list : [] });
    return lessonCache.get(key).list;
  } catch (err) {
    if (err instanceof ApiError && err.status === 400) lessonCache.set(key, { at: Date.now(), error: err.message });
    throw err;
  }
}

async function checkLimit(clubId, supplyDate, { fresh = false } = {}) {
  const key = `${clubId}|${supplyDate.slice(0, 10)}`;
  const hit = limitCache.get(key);
  if (!fresh && hit && Date.now() - hit.at < LIMIT_TTL_MS) return hit.value;
  const data = await call('CheckClientEntryLimitToClub', { ...baseBody(), ClubID: String(clubId), SupplyDate: supplyDate });
  const value =
    data && typeof data === 'object' && 'IsAllowEntry' in data
      ? { allowed: truthy(data.IsAllowEntry), message: data.PopupMsg ?? '' }
      : { allowed: true, message: typeof data === 'object' ? data?.PopupMsg ?? '' : '' };
  // Freefit only mentions the studio quota for clubs it classes as studios; other clubs answer with no message.
  value.studio = /סטודיו/.test(value.message);
  limitCache.set(key, { at: Date.now(), value });
  return value;
}

function quotaFrom(message) {
  const m = message?.match(/(\d+)\s*הזמנות מתוך ה-?(\d+)/);
  return m ? { leftAfter: Number(m[1]), total: Number(m[2]) } : null;
}

async function mapLimit(items, limit, fn, shouldStop = () => false) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length && !shouldStop()) {
        const i = next++;
        await fn(items[i]);
      }
    }),
  );
}

function lessonStatus(lesson) {
  if (truthy(lesson.IsUserBooked)) return { status: 'booked', reason: 'You are booked' };
  if (truthy(lesson.IsLessonFull) || Number(lesson.SlotsAvailable) === 0) return { status: 'full', reason: 'Class is full' };
  if (truthy(lesson.IsReadOnly)) return { status: 'closed', reason: 'Not bookable through Freefit' };
  return { status: 'open', reason: null };
}

const logoUrl = (p) => (typeof p === 'string' && /^https?:\/\//.test(p) && !/mob_logo_generic/i.test(p) ? p : null);

function clubView(club, coords, km) {
  const logo = logoUrl(club.MobClubLogoPath);
  return {
    id: String(club.RecordID),
    name: club.Name,
    address: club.Address,
    area: club.AreaName,
    kind: club.ClubTypeName ?? null,
    phone: club.Phone,
    logo,
    lat: coords.lat,
    lng: coords.lng,
    km: Math.round(km * 10) / 10,
  };
}

function lessonView(lesson, clubId) {
  const start = parseDate(lesson.LessonStartDate);
  const end = parseDate(lesson.LessonEndDate);
  const cancelHours = Number(lesson.CancelationTime);
  return {
    key: `${clubId}:${lesson.RboxLessonID}`,
    id: String(lesson.RboxLessonID),
    clubId: String(clubId),
    name: (lesson.LessonName ?? '').trim() || 'Class',
    coach: (lesson.CoachName ?? '').trim(),
    start: start?.getTime() ?? null,
    end: end?.getTime() ?? null,
    slots: lesson.SlotsAvailable ?? null,
    cancelHours: Number.isFinite(cancelHours) ? cancelHours : null,
    orderNum: Number(lesson.ClubOrderNum) || null,
    ...lessonStatus(lesson),
  };
}

// Matched against Freefit's own sub-category names to find the studios that offer a class type.
const TYPE_PATTERNS = {
  yoga: /יוגה|yoga|אשטנגה|ויניאסה|ויאנסה|ביקראם|האטה|קונדליני|איינגר/i,
  pilates: /פילאטיס|pilates|barre|ג'יירוטוניק/i,
  strength: /hiit|trx|functional|פונקציונ|crossfit|קרוספיט|bootcamp|בוטקמפ|כוח|power|tabata|body pump|עיצוב וחיטוב|מחזורי|core|קטלבלס|kettlebell|משקולות|open gym|אופן ג'ים/i,
  spin: /ספינינג|spin|אופניים מחוממים/i,
  dance: /ריקוד|dance|זומבה|zumba|היפ הופ|בלט|ג'אז|סלסה|מחול|לטיני|טוורק|twerk|פלמנקו|זוק|kangoo|קנגו/i,
  martial: /לחימה|אגרוף|box|קיקבוקס|kick|mma|ג'ודו|ג'יוג'יטסו|קראטה|קרב מגע|טאקוונדו|קפוארה|fight|קונג-פו/i,
  wellness: /עיסוי|ספא|סאונה|מדיטציה|mindfulness|מיינדפולנס|נשימ|קרח|ice|מתיחות|גמישות|ג'קוזי|מוביליטי/i,
};
const CATEGORY_TTL_MS = 6 * 3_600_000;
const categoryCache = new Map();

async function categoryClubIds(type) {
  const pattern = TYPE_PATTERNS[type];
  if (!pattern) return null;
  const hit = categoryCache.get(type);
  if (hit && Date.now() - hit.at < CATEGORY_TTL_MS) return hit.ids;
  const login = await getLogin();
  const binId = String(login?.BinID ?? '');
  const categories = (await call('GetClubCategoryList', { ...baseBody(), BinID: binId })) ?? [];
  const pairs = [];
  for (const c of categories) {
    for (const sub of c.SubCategoryList ?? []) if (pattern.test(sub.Name ?? '')) pairs.push([c.ID, sub.ID]);
  }
  const ids = new Set();
  await mapLimit(pairs.slice(0, 40), 6, async ([main, sub]) => {
    try {
      const d = await call('getMobileClubsIdsByCategory', { ...baseBody(), BinID: binId, MainCatID: String(main), SubCatID: String(sub) });
      for (const id of d?.ClubsList ?? []) ids.add(String(id));
    } catch {
      // One failed sub-category only narrows the priority list.
    }
  });
  categoryCache.set(type, { at: Date.now(), ids });
  return ids;
}

async function search(params, emit, isClosed) {
  const { lat, lng, radiusKm, from, to, maxClubs, type } = params;
  const clubs = await getClubs();
  const located = clubs
    .map((club) => ({ club, coords: clubCoords(club) }))
    .filter((x) => x.coords)
    .map((x) => ({ ...x, km: distanceKm(lat, lng, x.coords.lat, x.coords.lng) }))
    .filter((x) => x.km <= radiusKm)
    .sort((a, b) => a.km - b.km);
  const flagsPresent = clubs.some(hasClasses);
  const withClasses = flagsPresent ? located.filter((x) => hasClasses(x.club)) : located;
  const catIds = type ? await categoryClubIds(type).catch(() => null) : null;
  const inCategory = catIds?.size ? located.filter((x) => catIds.has(String(x.club.RecordID))) : [];
  const inCategorySet = new Set(inCategory);
  const ranked = [...inCategory, ...withClasses.filter((x) => !inCategorySet.has(x))];
  const candidates = ranked.slice(0, maxClubs);
  if (flagsPresent) {
    for (const x of located.filter((x) => !hasClasses(x.club)).slice(0, 80)) emit({ type: 'gym', club: clubView(x.club, x.coords, x.km) });
  }
  emit({ type: 'start', total: candidates.length, clubsInRadius: located.length, skipped: ranked.length - candidates.length, categoryStudios: Math.min(inCategory.length, candidates.length) });

  let quota = null;
  let noBooking = 0;
  await mapLimit(
    candidates,
    CONCURRENCY,
    async ({ club, coords, km }) => {
      const view = clubView(club, coords, km);
      let raw;
      try {
        raw = await getLessons(view.id);
      } catch (err) {
        noBooking++;
        emit({ type: 'club', club: view, lessons: [], error: err.message });
        return;
      }
      const lessons = raw.map((l) => lessonView(l, view.id)).filter((l) => l.start == null || (l.start >= from && l.start <= to));
      const firstOpen = lessons.filter((l) => l.status === 'open' && l.start).sort((a, b) => a.start - b.start)[0];
      if (firstOpen) {
        try {
          const limit = await checkLimit(view.id, dotted(new Date(firstOpen.start)));
          view.studioQuota = limit.studio;
          for (const l of lessons) l.studioQuota = limit.studio;
          if (!limit.allowed) {
            for (const l of lessons) {
              if (l.status === 'open') Object.assign(l, { status: 'blocked', reason: limit.message || 'Your plan does not allow this club right now' });
            }
          } else {
            quota ??= quotaFrom(limit.message);
          }
        } catch (err) {
          for (const l of lessons) if (l.status === 'open') l.note = `Could not check your plan's limit: ${err.message}`;
        }
      }
      emit({ type: 'club', club: view, lessons });
    },
    isClosed,
  );
  emit({ type: 'done', quota, noBooking });
}

async function findLesson(clubId, lessonId) {
  const club = await getClub(clubId);
  const raw = await getLessons(clubId, { fresh: true });
  const lesson = raw.find((l) => String(l.RboxLessonID) === String(lessonId));
  if (!lesson) throw new ApiError('This class is no longer on the schedule', 404);
  return { club, lesson };
}

async function bookingCheck({ clubId, lessonId }) {
  const { lesson } = await findLesson(clubId, lessonId);
  const view = lessonView(lesson, clubId);
  if (view.status !== 'open') throw new ApiError(view.reason, 409);
  const limit = await checkLimit(clubId, String(lesson.LessonStartDate).replaceAll('/', '.'), { fresh: true });
  return { allowed: limit.allowed, message: limit.message, quota: quotaFrom(limit.message), studio: limit.studio, lesson: view };
}

async function book({ clubId, lessonId }) {
  const { club, lesson } = await findLesson(clubId, lessonId);
  const view = lessonView(lesson, clubId);
  if (view.status !== 'open') throw new ApiError(view.reason, 409);
  const login = await getLogin();
  if (!club.TerminalID || !club.BinType) throw new ApiError('This club is missing booking details', 400);
  const start = parseDate(lesson.LessonStartDate);
  // Mirrors Repository.clubOrder in the Android app, including its stringified values.
  const body = {
    ...baseBody(),
    BinType: String(club.BinType),
    ClubID: String(club.RecordID),
    PreOrderDate: dotted(start),
    IsRbox: String(truthy(club.IsStudioRbox) || truthy(club.IsStudioLeap)),
    CardNumber: String(login?.CardNumber ?? ''),
    TerminalID: String(club.TerminalID),
    IsOnlyCheckWithoutTransaction: 'false',
    RboxLessonID: String(lesson.RboxLessonID),
    LessonName: String(lesson.LessonName),
    LessonStartDate: String(lesson.LessonStartDate),
    LessonEndDate: String(lesson.LessonEndDate),
    CoachName: String(lesson.CoachName),
    CancelationTime: String(Number(lesson.CancelationTime).toFixed(1)),
    IsCancelAllow: String(truthy(lesson.IsCancelAllow)),
    IsSubscriptionOrder: String(!club._isVoucherClub),
  };
  const { data, message } = await callEnvelope('ClubOrder', body);
  if (Array.isArray(data)) setLogin(data[0]);
  lessonCache.delete(String(clubId));
  limitCache.clear();
  return { ok: true, message };
}

async function cancel({ orderNum }) {
  if (!Number.isInteger(Number(orderNum)) || Number(orderNum) <= 0) throw new ApiError('Invalid booking number', 400);
  const { data, message } = await callEnvelope('CancelClubOrder', { ...baseBody(), ClubOrderNum: String(orderNum) });
  if (Array.isArray(data)) setLogin(data[0]);
  lessonCache.clear();
  limitCache.clear();
  return { ok: true, message };
}

async function orders() {
  const list = (await call('GetClubOrders', baseBody())) ?? [];
  await getClubs().catch(() => null);
  return (Array.isArray(list) ? list : []).map((o) => {
    const club = cache.clubsById.get(String(o.ClubID));
    const coords = club ? clubCoords(club) : null;
    return {
      orderNum: o.ID,
      clubId: String(o.ClubID),
      clubName: o.ClubName,
      address: o.Address,
      phone: o.Phone,
      logo: logoUrl(o.ClubLogo),
      lesson: (o.LessonName ?? '').trim(),
      coach: (o.CoachName ?? '').trim(),
      start: parseDate(o.SupplyDate)?.getTime() ?? null,
      rawDate: o.SupplyDate,
      cancelAllowed: truthy(o.IsCancelAllow),
      lat: coords?.lat ?? null,
      lng: coords?.lng ?? null,
    };
  });
}

async function me() {
  const login = await getLogin(true);
  const limits = await call('GetClientMonthLimit', baseBody()).catch(() => []);
  return {
    name: [login?.FirstName, login?.LastName].filter(Boolean).join(' '),
    company: login?.CompanyName ?? null,
    active: truthy(login?.IsActive),
    limits: (Array.isArray(limits) ? limits : []).map((l) => ({ text: l.LimitText, used: l.ClientEntries, limit: l.PlanLimit })),
  };
}

async function clubInfo(clubId) {
  const hit = clubInfoCache.get(clubId);
  if (hit && Date.now() - hit.at < CLUBS_TTL_MS) return hit.value;
  const d = (await call('GetDetailedClubInfoByID', { ...baseBody(), ClubID: String(clubId) })) ?? {};
  const value = {
    id: String(clubId),
    favorite: truthy(d.IsFavorite),
    name: d.Name,
    type: d.ClubTypeName,
    about: d.TextAbout,
    phone: d.Phone,
    site: d.SiteUrl,
    parking: d.Parking,
    hours: [
      ['Sun–Thu', d.OpeningHoursSundayToThursday],
      ['Fri', d.OpeningHoursFriday],
      ['Sat', d.OpeningHoursSaturday],
    ].filter(([, v]) => v),
    notes: (d.IsImportantToNoteList ?? []).filter(Boolean),
    images: (d.Images ?? []).map((i) => i.Path).filter((p) => typeof p === 'string' && /^https?:\/\//.test(p)),
  };
  clubInfoCache.set(clubId, { at: Date.now(), value });
  return value;
}

async function clubLessons(clubId, origin) {
  const club = await getClub(clubId);
  const coords = clubCoords(club);
  const km = coords && origin ? distanceKm(origin.lat, origin.lng, coords.lat, coords.lng) : 0;
  const view = coords ? clubView(club, coords, km) : { id: String(club.RecordID), name: club.Name, address: club.Address, phone: club.Phone, lat: null, lng: null, km: null };
  const now = Date.now();
  let lessons = [];
  let error = null;
  try {
    lessons = (await getLessons(clubId))
      .map((l) => lessonView(l, view.id))
      .filter((l) => l.start == null || (l.start >= now && l.start <= now + 8 * 86_400_000))
      .sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  } catch (err) {
    error = err.message;
  }
  return { club: view, lessons, error };
}

async function history() {
  const list = (await call('GetClientEntriesHistory', baseBody())) ?? [];
  return (Array.isArray(list) ? list : [])
    .map((h) => ({
      id: String(h.TransactionID ?? ''),
      clubId: String(h.ClubID),
      clubName: h.ClubName,
      city: h.ClubCity,
      type: h.ClubTypeName,
      lesson: (h.LessonName ?? '').trim(),
      coach: (h.CoachName ?? '').trim(),
      start: parseDate(h.SupplyDate)?.getTime() ?? null,
      isOrder: truthy(h.IsOrder),
      checkedIn: truthy(h.IsOrderConfirmed),
      cancelled: truthy(h.IsCancelled) || truthy(h.IsRefund),
      logo: logoUrl(h.MobClubLogoPath),
    }))
    .sort((a, b) => (b.start ?? 0) - (a.start ?? 0));
}

async function inbox() {
  const [messages, news] = await Promise.all([
    call('GetClientHistoryMessages', baseBody()).catch(() => []),
    call('GetNews', baseBody()).catch(() => []),
  ]);
  return {
    messages: (Array.isArray(messages) ? messages : [])
      .map((m) => ({ id: String(m.ID), text: m.SmsContent ?? '', date: parseDate(m.CreatedDateStr)?.getTime() ?? null }))
      .sort((a, b) => (b.date ?? 0) - (a.date ?? 0)),
    news: (Array.isArray(news) ? news : [])
      .filter((n) => n.show == null || truthy(n.show))
      .map((n) => ({
        id: String(n.ID),
        title: (n.title ?? '').trim(),
        content: (n.news_content ?? '').trim(),
        image: logoUrl(n.image_path),
        url: typeof n.url === 'string' && /^https?:\/\//.test(n.url) ? n.url : null,
        date: parseDate(n.date_added)?.getTime() ?? null,
      }))
      .sort((a, b) => (b.date ?? 0) - (a.date ?? 0))
      .slice(0, 30),
  };
}

async function setFavorite({ clubId, on }) {
  if (!/^\d+$/.test(String(clubId ?? ''))) throw new ApiError('Invalid club', 400);
  await callEnvelope('AddRemoveFavoriteClub', { ...baseBody(), ClubID: String(clubId), ActionType: on ? '1' : '0' });
  const info = clubInfoCache.get(String(clubId));
  if (info) info.value.favorite = Boolean(on);
  return { ok: true, favorite: Boolean(on) };
}

async function geocode(q) {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.search = new URLSearchParams({ format: 'jsonv2', limit: '6', countrycodes: 'il', addressdetails: '1', 'accept-language': 'he,en', q }).toString();
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) }).catch(() => {
    throw new ApiError('Address search is unreachable right now');
  });
  if (!res.ok) throw new ApiError(`Address search failed: HTTP ${res.status}`);
  return (await res.json()).map((r) => {
    const a = r.address ?? {};
    const street = [a.road ?? a.pedestrian ?? r.name, a.house_number].filter(Boolean).join(' ');
    const city = a.city ?? a.town ?? a.village ?? a.municipality ?? a.suburb;
    const short = [street, city].filter(Boolean).filter((v, i, arr) => arr.indexOf(v) === i).join(', ');
    return { label: short || r.display_name, detail: r.display_name, lat: Number(r.lat), lng: Number(r.lon) };
  });
}

const clamp = (v, def, min, max) => Math.min(max, Math.max(min, Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : def));
const clubIdOf = (q) => {
  const id = q.get('id');
  if (!/^\d+$/.test(id ?? '')) throw new ApiError('Missing id', 400);
  return id;
};

const routes = {
  '/api/geocode': (q) => geocode(q.get('q')?.trim() ?? ''),
  '/api/me': () => me(),
  '/api/orders': () => orders(),
  '/api/club': (q) => clubInfo(clubIdOf(q)),
  '/api/club/lessons': (q) => {
    const lat = Number(q.get('lat'));
    const lng = Number(q.get('lng'));
    return clubLessons(clubIdOf(q), q.has('lat') && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null);
  },
  '/api/entry': async (q) => {
    const limit = await checkLimit(clubIdOf(q), dotted(new Date()));
    return { allowed: limit.allowed, message: limit.message, studio: limit.studio };
  },
  '/api/history': () => history(),
  '/api/inbox': () => inbox(),
  '/api/favorite': (_q, body) => setFavorite(body),
  '/api/book/check': (_q, body) => bookingCheck(body),
  '/api/book': (_q, body) => book(body),
  '/api/cancel': (_q, body) => cancel(body),
};

async function request(path, body) {
  const url = new URL(path, 'http://x');
  const handler = routes[url.pathname];
  if (!handler) throw new ApiError('Not found', 404);
  if (url.pathname !== '/api/geocode' && !session?.id) throw new ApiError('Not connected', 401);
  return handler(url.searchParams, body ?? {});
}

async function runSearch(q, emit, isClosed) {
  if (!session?.id) throw new ApiError('Not connected', 401);
  const now = Date.now();
  const from = clamp(q.from, now, now - 15 * 60_000, now + 8 * 86_400_000);
  const to = clamp(q.to, now + 3 * 3_600_000, from, from + 8 * 86_400_000);
  const type = Object.hasOwn(TYPE_PATTERNS, q.type ?? '') ? q.type : null;
  await search({ lat: Number(q.lat), lng: Number(q.lng), radiusKm: clamp(q.radiusKm, 3, 0.3, 30), from, to, maxClubs: 150, type }, emit, isClosed);
}

window.backend = { ApiError, request, search: runSearch, importSetup, logout, connected: () => Boolean(session?.id) };
})();
