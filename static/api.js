/**
 * Browser stand-in for the Express API, used by the GitHub Pages build.
 *
 * Pages serves static files only, so there is no server to talk to. The
 * workbook committed next to this script is read straight into memory with
 * SheetJS and every route the front end calls is answered here instead, which
 * keeps public/app.js identical between the two builds.
 *
 * Edits live in this browser's localStorage until Save commits them to the
 * repo through the GitHub API (see "Writing back to the repo" below).
 */

const DATA_URL = new URL('finance.xlsx', document.baseURI).href;
const STORE_KEY = 'personal-finance:db';
const AUTH_KEY = 'personal-finance:authed';
// The published workbook already parsed into rows, keyed by its git blob sha.
// When the repo still holds that exact file, the page opens from this without
// downloading or parsing anything.
const CACHE_KEY = 'personal-finance:cache';
const PASSWORD = '9987';
// A slow rate mirror should not hold the whole page; rates.json covers it.
const RATE_TIMEOUT = 4000;
// The same feed the Live Prices tab reads, so the balance sheet and that tab
// always show one rate. jsDelivr first, the project's own mirror second.
const RATE_FEEDS = [
  'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/egp.json',
  'https://latest.currency-api.pages.dev/v1/currencies/egp.json',
];
const RATE_SOURCE = 'Market mid-rate';
const RATE_ATTRIBUTION = 'fawazahmed0/exchange-api';
// Signed out after this long without a click, a key or a scroll.
const IDLE_LIMIT = 7 * 60 * 1000;

// app.js overrides window.fetch below, so keep the real one for our own calls.
const realFetch = window.fetch.bind(window);

let db = null;
let rates = null;
let authed = sessionStorage.getItem(AUTH_KEY) === '1';

let idleTimer = null;

function signOut() {
  authed = false;
  clearTimeout(idleTimer);
  sessionStorage.removeItem(AUTH_KEY);
  if (typeof showLogin === 'function') showLogin();
}

/** Any sign of life restarts the clock; silence for IDLE_LIMIT ends it. */
function noteActivity() {
  if (!authed) return;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(signOut, IDLE_LIMIT);
}

for (const event of ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll']) {
  window.addEventListener(event, noteActivity, { passive: true, capture: true });
}

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Pounds per one unit of a currency, from the feed's units per pound. */
function midRate(body, code) {
  const perPound = Number((body.egp || {})[code]);
  const value = perPound > 0 ? 1 / perPound : NaN;
  // The same guard the scheduled fetch applies: a wrong rate would quietly
  // rewrite every foreign holding.
  if (!Number.isFinite(value) || value < 5 || value > 500) throw new Error('implausible rate');
  return Number(value.toFixed(4));
}

/**
 * Read straight from the source on every load, so the figures are current
 * rather than whatever the last scheduled run committed. The repo's
 * rates.json is the fallback for being offline or the source being down.
 */
let ratesLoading = null;
function loadRates() {
  if (rates !== null) return Promise.resolve(rates);
  ratesLoading ||= fetchRates().finally(() => { ratesLoading = null; });
  return ratesLoading;
}

async function fetchRates() {
  for (const url of RATE_FEEDS) {
    try {
      const res = await realFetch(url, { cache: 'no-store', signal: timeout(RATE_TIMEOUT) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const body = await res.json();
      rates = {
        usd: midRate(body, 'usd'),
        eur: midRate(body, 'eur'),
        source: RATE_SOURCE,
        rateDate: body.date,
        attribution: RATE_ATTRIBUTION,
        fetched: new Date().toISOString(),
      };
      return rates;
    } catch {
      // Try the mirror, then fall through to the published copy.
    }
  }

  try {
    const res = await realFetch(new URL('rates.json', document.baseURI).href, { cache: 'no-store' });
    rates = res.ok ? await res.json() : false;
  } catch {
    rates = false;
  }
  return rates;
}

/** Older browsers lack AbortSignal.timeout; they simply wait. */
const timeout = (ms) => (typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : undefined);

/**
 * SheetJS is a quarter of a megabyte, and a page opened from the cached rows
 * never needs it. It is fetched the first time something has to read or write
 * a workbook, and in the background once a connected page is idle, so Save
 * does not wait on it. XLSX_SRC is injected by scripts/build-pages.js.
 */
let xlsxLoading = null;
function ensureXlsx() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  xlsxLoading ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = new URL(XLSX_SRC, document.baseURI).href;
    s.async = true;
    s.onload = () => (window.XLSX ? resolve(window.XLSX) : reject(new Error('spreadsheet library did not start')));
    s.onerror = () => { xlsxLoading = null; s.remove(); reject(new Error('could not load the spreadsheet library')); };
    document.head.append(s);
  });
  return xlsxLoading;
}

/** The id git gives these exact bytes, so it can be compared with the repo's. */
async function blobSha(bytes) {
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(head.length + bytes.length);
  all.set(head);
  all.set(bytes, head.length);
  const h = await crypto.subtle.digest('SHA-1', all);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function readCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    return c && typeof c.sha === 'string' && c.db ? c : null;
  } catch {
    return null;
  }
}

function writeCache(sha, rows) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ sha, db: rows }));
  } catch {
    // A full store only costs the next load a download.
  }
}

async function parseWorkbook(bytes) {
  await ensureXlsx();
  const wb = XLSX.read(bytes, { type: 'array', cellDates: false });
  const out = {};
  for (const [name, def] of Object.entries(tables)) out[name] = sheetToRows(wb.Sheets[name], def);
  return out;
}

const repoFile = () => `/repos/${REPO.owner}/${REPO.repo}/contents/${REPO.path}`;

/**
 * With a token, ask the repo which file it holds — a listing of the folder,
 * a kilobyte or so — and only download the workbook when that is not the one
 * already parsed here. Reading the repo rather than the Pages copy means a
 * reload straight after saving shows what was saved, without waiting for the
 * Pages rebuild.
 */
async function fromRepo(cached) {
  const dir = REPO.path.split('/').slice(0, -1).join('/');
  const file = REPO.path.split('/').pop();
  const list = await gh(`/repos/${REPO.owner}/${REPO.repo}/contents/${dir}?ref=${REPO.branch}&t=${Date.now()}`, { cache: 'no-store' });
  const entry = Array.isArray(list) && list.find((f) => f.name === file);
  if (!entry) throw new Error(`${REPO.path} is not in the repo`);

  if (cached && cached.sha === entry.sha) return { sha: entry.sha, rows: cached.db };

  const res = await realFetch(`https://api.github.com${repoFile()}?ref=${REPO.branch}&t=${Date.now()}`, {
    cache: 'no-store',
    headers: { Accept: 'application/vnd.github.raw', Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const err = new Error(`GitHub returned ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { sha: await blobSha(bytes), rows: await parseWorkbook(bytes) };
}

/**
 * Without a token, the Pages copy. "no-cache" lets the browser revalidate
 * what it already has instead of downloading it again, and an unchanged file
 * is not parsed again either.
 */
async function fromPages(cached) {
  const res = await realFetch(DATA_URL, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const sha = await blobSha(bytes);
  if (cached && cached.sha === sha) return { sha, rows: cached.db };
  return { sha, rows: await parseWorkbook(bytes) };
}

let dbLoading = null;
/** Rates and rows are fetched side by side; neither waits on the other. */
async function loadDb() {
  if (!db) {
    dbLoading ||= openDb().finally(() => { dbLoading = null; });
    await Promise.all([loadRates(), dbLoading]);
  } else {
    await loadRates();
  }
  return db;
}

async function openDb() {
  const cached = readCache();
  let found = null;
  let failure = null;

  if (token) {
    try {
      found = await fromRepo(cached);
    } catch (e) {
      // Rate-limited, offline, or a token that cannot read: fall back.
      if (e.status === 401) {
        forgetToken();
        setStatus('Token rejected — connect again', true);
      }
      failure = e;
    }
  }
  if (!found) {
    try {
      found = await fromPages(cached);
    } catch (e) {
      failure = e;
    }
  }
  if (db) return db;

  if (found) {
    // The workbook is the record. Whatever this device was holding is a
    // leftover draft, and carrying it over is worse than dropping it: it
    // shows up as unsaved on a phone that has not been opened in days,
    // and saving there would push those old figures over newer ones.
    db = found.rows;
    fileSha = found.sha;
    markSaved();
    if (!cached || cached.sha !== found.sha) writeCache(found.sha, savedDb);
    localStorage.removeItem(STORE_KEY);
    return db;
  }

  // Nothing could be fetched, so this device's own copy is all there is.
  // It counts as saved: what it holds cannot be compared with a workbook
  // we have not read.
  try {
    db = JSON.parse(localStorage.getItem(STORE_KEY) || 'null') || (cached && cached.db);
  } catch {
    localStorage.removeItem(STORE_KEY);
  }
  if (!db) {
    db = null;
    throw new ApiError(500, `Could not load finance.xlsx (${failure ? failure.message : 'no copy on this device'})`);
  }
  markSaved();
  if (typeof toast === 'function') toast('Offline — showing the last copy on this device');
  return db;
}

function persist() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(db));
  } catch {
    // A full or disabled store only costs us persistence, not the session.
  }
  const n = changedRows();
  setStatus(n ? `${n} unsaved` : (token ? 'Connected' : 'Not connected'));
}

/** Only the stored columns matter: the computed ones are never written. */
/**
 * What counts as a row worth saving.
 *
 * A worked-out plan parameter is never typed in, and three of them follow
 * the exchange rate, which moves on its own. Counting those as edits put a
 * phone opened the next day at "Save (3)" having touched nothing. Columns
 * marked derived are left in, because most of them are only derived on
 * some rows and typed in on the rest.
 */
function storedShape(name, row) {
  const def = tables[name];
  if (def.keyed && (def.derivedKeys || []).includes(row.key)) return `worked out: ${row.key}`;

  const out = {};
  for (const col of def.columns) if (!col.computed) out[col.key] = row[col.key] ?? null;
  return JSON.stringify(out);
}

/**
 * How many rows differ from the published workbook — added, removed or
 * edited. Counting keystrokes made three corrections to one figure look
 * like three changes.
 */
function changedRows() {
  if (!savedDb || !db) return 0;

  let n = 0;
  for (const name of Object.keys(tables)) {
    const now = db[name] || [];
    const was = savedDb[name] || [];
    n += Math.abs(now.length - was.length);
    for (let i = 0; i < Math.min(now.length, was.length); i += 1) {
      if (storedShape(name, now[i]) !== storedShape(name, was[i])) n += 1;
    }
  }
  return n;
}

const markSaved = () => { savedDb = JSON.parse(JSON.stringify(db)); };

function workbook(rows = db) {
  const wb = XLSX.utils.book_new();
  for (const [name, def] of Object.entries(tables)) {
    XLSX.utils.book_append_sheet(wb, rowsToSheet(rows[name] || [], def), name);
  }
  return wb;
}

/** Deflated, which roughly halves the file every load and save moves. */
const workbookBytes = (rows) => new Uint8Array(XLSX.write(workbook(rows), { bookType: 'xlsx', type: 'array', compression: true }));

/** The full application payload: schema, rows, totals and everything derived. */
function payload() {
  const { balance, derived } = compute(db, rates || null);
  const data = {};
  for (const name of Object.keys(tables)) {
    data[name] = { rows: db[name] || [], totals: tableTotals(name, db[name] || [], db) };
  }
  return { tabs, schema: tables, data, balance, derived, save: 'manual', unsaved: changedRows() };
}

function requireAuth() {
  if (!authed) throw new ApiError(401, 'Not signed in.');
}

function tableOr404(name) {
  const def = tables[name];
  if (!def) throw new ApiError(404, `Unknown table "${name}"`);
  return def;
}

function rowAt(name, raw) {
  const rows = db[name];
  const i = Number(raw);
  if (!Number.isInteger(i) || i < 0 || i >= rows.length) throw new ApiError(404, 'Row not found.');
  return i;
}

const routes = [
  ['GET', /^\/api\/session$/, () => ({ authed })],

  ['POST', /^\/api\/login$/, (m, body) => {
    if (String(body.password ?? '') !== PASSWORD) throw new ApiError(401, 'Wrong password.');
    authed = true;
    sessionStorage.setItem(AUTH_KEY, '1');
    noteActivity();
    return { ok: true };
  }],

  ['POST', /^\/api\/logout$/, () => {
    authed = false;
    clearTimeout(idleTimer);
    sessionStorage.removeItem(AUTH_KEY);
    return { ok: true };
  }],

  ['POST', /^\/api\/discard$/, async () => {
    requireAuth();
    await loadDb();
    if (!savedDb) throw new ApiError(400, 'Nothing to discard.');

    db = JSON.parse(JSON.stringify(savedDb));
    try {
      localStorage.removeItem(STORE_KEY);
    } catch {
      // Nothing to clear is not a failure.
    }
    setStatus(token ? 'Connected' : 'Not connected');
    return payload();
  }],

  ['POST', /^\/api\/save$/, async () => {
    requireAuth();
    await loadDb();

    // A write already in flight will not pick up anything typed since, so
    // those edits stay unsaved and the button stays live.
    if (saving) return payload();

    // The figures on screen are already the ones being written, and the
    // round trip to GitHub takes seconds. Hand the table back at once and
    // let the status line report the write; if it fails, the unsaved count
    // comes back and the edits are still here.
    const previously = savedDb;
    markSaved();
    const answer = payload();

    // Serialising the workbook holds the thread for a moment, so let the
    // table paint first and start the write on the next turn of the loop.
    setTimeout(() => {
      push()
        // Cancelled (false) or failed: those edits are still waiting.
        .then((ok) => { if (ok === false) savedDb = previously; }, () => { savedDb = previously; })
        .finally(() => window.dispatchEvent(new CustomEvent('finance:sync')));
    }, 0);

    return answer;
  }],

  ['GET', /^\/api\/data$/, async () => {
    requireAuth();
    await loadDb();
    return payload();
  }],

  ['POST', /^\/api\/([^/]+)\/rows$/, async (m, body) => {
    requireAuth();
    const def = tableOr404(m[1]);
    if (def.keyed) throw new ApiError(400, 'Rows cannot be added to this table.');
    await loadDb();

    const rows = db[m[1]];
    const at = Number.isInteger(body._at) ? body._at : rows.length;
    rows.splice(Math.max(0, Math.min(at, rows.length)), 0, sanitise(def, body));
    persist();
    return payload();
  }],

  ['PATCH', /^\/api\/([^/]+)\/rows\/(\d+)$/, async (m, body) => {
    requireAuth();
    const def = tableOr404(m[1]);
    await loadDb();

    const i = rowAt(m[1], m[2]);
    db[m[1]][i] = sanitise(def, body, db[m[1]][i]);
    persist();
    return payload();
  }],

  ['DELETE', /^\/api\/([^/]+)\/rows\/(\d+)$/, async (m) => {
    requireAuth();
    const def = tableOr404(m[1]);
    if (def.keyed) throw new ApiError(400, 'Rows cannot be removed from this table.');
    await loadDb();

    db[m[1]].splice(rowAt(m[1], m[2]), 1);
    persist();
    return payload();
  }],
  // The arrows on a row: take it out and put it back at the new position.
  ['POST', /^\/api\/([^/]+)\/rows\/(\d+)\/move$/, async (m, body) => {
    requireAuth();
    const def = tableOr404(m[1]);
    if (def.keyed) throw new ApiError(400, 'Rows cannot be moved in this table.');
    await loadDb();

    const rows = db[m[1]];
    const i = rowAt(m[1], m[2]);
    const to = Number(body && body.to);
    if (!Number.isInteger(to) || to < 0 || to >= rows.length) throw new ApiError(400, 'Nowhere to move the row to.');
    rows.splice(to, 0, rows.splice(i, 1)[0]);
    persist();
    return payload();
  }],

  // Refresh on Live Prices: run the price workflow on GitHub, wait for it,
  // and hand back the snapshot it wrote. Pages itself can take minutes to
  // publish the new file, so the snapshot is read from the repo directly.
  ['POST', /^\/api\/prices\/refresh$/, async () => {
    requireAuth();
    if (!token) throw new ApiError(400, 'Connect GitHub first: the button is in the header.');
    const base = `/repos/${REPO.owner}/${REPO.repo}/actions/workflows/prices.yml`;
    const since = Date.now() - 5000;
    try {
      await gh(`${base}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: REPO.branch }) });
    } catch (e) {
      if (e.status === 403 || e.status === 404) {
        throw new ApiError(403, 'Your GitHub token cannot start the price update. Edit the token on GitHub and give it Actions: Read and write.');
      }
      throw new ApiError(e.status || 400, e.message);
    }

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const deadline = Date.now() + 4 * 60 * 1000;
    let run = null;
    while (Date.now() < deadline) {
      await sleep(5000);
      const list = await gh(`${base}/runs?event=workflow_dispatch&per_page=5&t=${Date.now()}`, { cache: 'no-store' });
      run = (list.workflow_runs || []).find((r) => Date.parse(r.created_at) >= since) || null;
      if (run && run.status === 'completed') break;
    }
    if (!run || run.status !== 'completed') throw new ApiError(504, 'The price update is taking longer than usual. Try Refresh again in a minute.');
    if (run.conclusion !== 'success') throw new ApiError(502, `The price update ${run.conclusion || 'failed'} on GitHub.`);

    const res = await realFetch(`https://api.github.com/repos/${REPO.owner}/${REPO.repo}/contents/docs/prices.json?ref=${REPO.branch}&t=${Date.now()}`, {
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github.raw', Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new ApiError(res.status, 'Could not read the new prices from GitHub.');
    return { snapshot: await res.json() };
  }],
];

function reply(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

window.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  const { pathname } = new URL(url, location.href);
  if (!pathname.startsWith('/api/')) return realFetch(input, init);

  const method = (init.method || 'GET').toUpperCase();
  const route = routes.find(([verb, pattern]) => verb === method && pattern.test(pathname));
  if (!route) return reply(404, { error: `No route for ${method} ${pathname}` });

  try {
    const body = init.body ? JSON.parse(init.body) : {};
    return reply(200, await route[2](pathname.match(route[1]), body));
  } catch (e) {
    return reply(e.status || 400, { error: e.message || 'Something went wrong.' });
  }
};

// --- Writing back to the repo -----------------------------------------------

/**
 * Pages cannot write, so saving means committing docs/finance.xlsx through the
 * GitHub Contents API with a token the owner pastes in. REPO is injected by
 * scripts/build-pages.js from the git remote.
 *
 * The token lives in this browser's localStorage and is never committed. Every
 * site under the same github.io host shares that storage, so it should be a
 * fine-grained token scoped to this one repository with Contents: Read and
 * write — nothing more.
 */

const TOKEN_KEY = 'personal-finance:token';
// The rows as the published workbook holds them. Everything the buttons
// report, and what Discard goes back to, is measured against this.
let savedDb = null;

let token = localStorage.getItem(TOKEN_KEY) || '';
let fileSha = null;
let saving = false;

const $id = (id) => document.getElementById(id);

function setStatus(text, bad = false) {
  const node = $id('sync-status');
  if (!node) return;
  node.textContent = text;
  node.classList.toggle('error', bad);
}

/** Only an entry point: once connected, the status line carries the state. */
function renderSyncButton() {
  const node = $id('github');
  if (node) node.hidden = Boolean(token);
}

async function gh(path, init = {}) {
  const res = await realFetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.message || `GitHub returned ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

/** btoa needs a binary string, and a big array blows the argument limit. */
function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

/**
 * GitHub marks this response cacheable for a minute, so after a clash the
 * browser would hand back the very sha that was just rejected. A forced
 * read goes past the cache.
 */
async function currentSha(fresh = false) {
  if (fileSha && !fresh) return fileSha;
  const path = `/repos/${REPO.owner}/${REPO.repo}/contents/${REPO.path}?ref=${REPO.branch}`;
  const meta = await gh(fresh ? `${path}&t=${Date.now()}` : path, { cache: 'no-store' });
  fileSha = meta.sha;
  return fileSha;
}

/**
 * The published workbook moved on since this page read it. Saving replaces
 * it wholesale, so whatever was saved elsewhere in between would go.
 */
function confirmOverwrite() {
  return confirm(
    'The published workbook has changed since this page loaded.\n\n'
    + 'Saving replaces it with the figures on this screen, so any change made '
    + 'elsewhere since then is lost.\n\n'
    + 'OK to save anyway, or Cancel to leave the newer file alone.',
  );
}

async function push() {
  if (!token) throw new ApiError(400, 'Connect GitHub first — the button is in the header.');
  if (saving) return;
  saving = true;
  setStatus('Saving…');

  try {
    await Promise.all([loadDb(), ensureXlsx()]);
    // What is written, taken now: anything typed while the upload is under
    // way is not in it, and must still count as unsaved afterwards.
    const snapshot = JSON.parse(JSON.stringify(db));
    const bytes = workbookBytes(snapshot);
    const content = base64(bytes);
    const put = async (sha) => gh(`/repos/${REPO.owner}/${REPO.repo}/contents/${REPO.path}`, {
      method: 'PUT',
      body: JSON.stringify({
        message: 'Update figures from the web app',
        content,
        branch: REPO.branch,
        sha,
      }),
    });

    // A clash means the published file moved on. Ask once, then take the
    // sha it actually has now; a second clash is a race worth one more go.
    let res;
    for (let attempt = 1; ; attempt += 1) {
      try {
        res = await put(await currentSha(attempt > 1));
        break;
      } catch (e) {
        const clash = e.status === 409 || e.status === 422;
        if (!clash || attempt === 3) throw e;
        if (attempt === 1 && !confirmOverwrite()) {
          setStatus('Save cancelled — the published file is newer');
          return false;
        }
      }
    }

    fileSha = res.content.sha;
    // What we just pushed is now the published file, and the next load can
    // open straight from it.
    savedDb = snapshot;
    writeCache(fileSha, snapshot);
    setStatus(`Saved ${new Date().toLocaleTimeString()}`);
  } catch (e) {
    if (e.status === 401) {
      // An expired or revoked token will not start working on a retry.
      forgetToken();
      setStatus('Token rejected — connect again', true);
    } else if (e.status === 409 || e.status === 422) {
      setStatus('Save failed — the published file keeps changing. Try again in a moment.', true);
    } else {
      setStatus(`Save failed — ${e.message}`, true);
    }
    throw e;
  } finally {
    saving = false;
  }
}


async function connect() {
  const entered = prompt(
    'Paste a GitHub fine-grained token with Contents: Read and write, '
    + `scoped to ${REPO.owner}/${REPO.repo} only.\n\n`
    + 'It is kept in this browser and never committed.',
  );
  if (!entered) return;

  const previous = token;
  token = entered.trim();
  fileSha = null;
  try {
    await currentSha();
    localStorage.setItem(TOKEN_KEY, token);
    setStatus(changedRows() ? `${changedRows()} unsaved` : 'Connected');
    renderSyncButton();
  } catch (e) {
    token = previous;
    fileSha = null;
    setStatus(`Token rejected — ${e.message}`, true);
  }
}

function forgetToken() {
  token = '';
  fileSha = null;
  localStorage.removeItem(TOKEN_KEY);
  renderSyncButton();
}

// --- Header actions ---------------------------------------------------------

$id('github').addEventListener('click', connect);

$id('download').addEventListener('click', async () => {
  await Promise.all([loadDb(), ensureXlsx()]);
  const out = workbookBytes(db);
  const url = URL.createObjectURL(new Blob([out], { type: 'application/vnd.ms-excel' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: 'finance.xlsx' });
  a.click();
  URL.revokeObjectURL(url);
});


renderSyncButton();
setStatus(token ? 'Connected' : 'Not connected');
noteActivity();

// Start fetching while the password is being typed; the figures are public
// regardless, so there is nothing to protect by waiting for it.
loadDb()
  .then(() => {
    if (!token) return;
    const idle = window.requestIdleCallback || ((f) => setTimeout(f, 1500));
    idle(() => ensureXlsx().catch(() => {}));
  })
  .catch(() => {});

// Edits live in this browser until they are saved, so leaving with some
// still pending is worth a word.
window.addEventListener('beforeunload', (e) => {
  if (!changedRows()) return;
  e.preventDefault();
  e.returnValue = '';
});
