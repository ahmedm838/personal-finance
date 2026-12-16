'use strict';

/**
 * Publishes docs/prices.json for the Live Prices tab: world gold and oil, the
 * pound against the main currencies, Egypt's pump prices, and the latest
 * inflation and policy interest rates for Egypt and the US.
 *
 * The page also asks the CORS-friendly sources itself every time it opens,
 * so this file is the floor it starts from — and the only place oil comes
 * from, since no free oil quote can be read from a browser.
 *
 * Every section is fetched on its own and falls back to what the last run
 * published, so one source being down never blanks the others.
 *
 * No dependencies, so the scheduled workflow needs no install step.
 */

const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'docs', 'prices.json');
const UA = 'Mozilla/5.0 (personal-finance price fetch; github.com/ahmedm838/personal-finance)';

/**
 * Pump prices are set by the government's pricing committee a few times a
 * year, so they are typed in here rather than scraped. Update this block and
 * push when the committee moves them.
 */
const FUEL = {
  effective: '2026-12-10',
  note: 'Fuel pricing committee; held until the end of March 2027',
  items: [
    { id: 'b95', label: 'Benzine 95', unit: 'litre', price: 26.50, previous: 24.00 },
    { id: 'b92', label: 'Benzine 92', unit: 'litre', price: 24.50, previous: 22.25 },
    { id: 'b80', label: 'Benzine 80', unit: 'litre', price: 22.75, previous: 20.75 },
    { id: 'diesel', label: 'Diesel (solar)', unit: 'litre', price: 22.50, previous: 20.50 },
    { id: 'cng', label: 'Natural gas for cars', unit: 'm³', price: 15.50, previous: 13.00 },
    { id: 'lpg', label: 'Household gas cylinder', unit: '12.5 kg', price: 300, previous: 275 },
  ],
};

/**
 * Everyday commodity prices in Egypt. Retail averages from the Cabinet's
 * local price portal (IDSC, بوابة الأسعار المحلية والعالمية) and the poultry
 * exchange, typed in like fuel. Update `price`, move the old figure to
 * `previous`, and set `checked` when refreshing. A price may be [low, high].
 */
const COMMODITIES = {
  checked: '2026-12-16',
  note: 'Consumer prices: steel and cement as sold to the public, meat and chicken at butchers and shops, groceries from the Cabinet price portal (IDSC). Updated daily; prices vary by area and shop',
  items: [
    { id: 'rebar', label: 'Rebar steel (Ezz), incl. VAT', unit: 'ton', price: 43000, previous: 41321.78 },
    { id: 'cement', label: 'Grey cement, to consumer', unit: 'ton', price: 4200, previous: 4121.95 },
    { id: 'beef', label: 'Beef (kandouz), butcher', unit: 'kg', price: [450, 480], previous: 443 },
    { id: 'chicken', label: 'White chicken', unit: 'kg', price: [70, 80] },
    { id: 'eggs', label: 'Eggs', unit: 'tray of 30', price: 122.35, previous: 123.56 },
    { id: 'rice', label: 'Rice, packed', unit: 'kg', price: 34.70, previous: 34.97 },
    { id: 'sugar', label: 'Sugar, packed', unit: 'kg', price: 35.76, previous: 34.73 },
    { id: 'oil', label: 'Sunflower oil', unit: 'litre', price: 116.30, previous: 111.08 },
    { id: 'flour', label: 'Flour, packed', unit: 'kg', price: 29.62, previous: 27.96 },
    { id: 'pasta', label: 'Pasta, loose', unit: 'kg', price: 28.86, previous: 28.32 },
  ],
};

/**
 * Inflation and policy rates move once a month at most, on official release
 * days, so like fuel they are typed in here from the source itself. Update the
 * figure, its "previous" and its date when a new release comes out:
 *   Egypt inflation — CAPMAS urban headline, around the 10th of each month
 *   CBE rates       — Monetary Policy Committee statement (cbe.org.eg)
 *   US inflation    — BLS CPI-U news release, mid-month (bls.gov/cpi)
 *   Fed funds       — FOMC statement (federalreserve.gov)
 * A rate is a number, a range is [low, high], both in percent.
 */
const MACRO = {
  items: [
    { id: 'eg-cpi', country: 'Egypt', label: 'Inflation, urban headline (y/y)', value: 14.3, previous: 12.7, period: 'Nov 2026', source: 'CAPMAS', released: '2026-12-10' },
    { id: 'eg-odr', country: 'Egypt', label: 'CBE overnight deposit rate', value: 20.00, previous: 19.00, period: 'since 29 Oct 2026', source: 'Central Bank of Egypt', released: '2026-10-29' },
    { id: 'eg-odl', country: 'Egypt', label: 'CBE overnight lending rate', value: 21.00, previous: 20.00, period: 'since 29 Oct 2026', source: 'Central Bank of Egypt', released: '2026-10-29' },
    { id: 'us-cpi', country: 'US', label: 'Inflation, CPI-U (y/y)', value: 3.7, previous: 3.7, period: 'Nov 2026', source: 'US Bureau of Labor Statistics', released: '2026-12-10' },
    { id: 'us-ffr', country: 'US', label: 'Fed funds target range', value: [4.00, 4.25], previous: [3.75, 4.00], period: 'since 9 Dec 2026', source: 'Federal Reserve', released: '2026-12-09' },
  ],
  note: 'CBE next meets 17 Dec 2026. US inflation "was" is September, since BLS published no annual rate for October',
};

/**
 * Deposit rates at the two big state banks, National Bank of Egypt (NBE)
 * and Banque Misr (BM). Neither publishes them in a form a script can read
 * reliably, so like fuel they are typed in here. Check them after every CBE
 * meeting and whenever a bank announces a change:
 *   BM  — banquemisr.com/-/media/Interest-rates/Interest-rates-EN.ashx
 *   NBE — nbe.com.eg, Personal > Certificates, or the bank's announcements
 * A rate is in percent; [a, b, c] is a step-down certificate, year by year.
 * `follows` ties a variable certificate to a MACRO rate plus `margin`, so
 * updating the CBE rate above moves those too.
 */
const DEPOSITS = {
  checked: '2026-12-16',
  note: 'Fixed rates since 8 Nov 2026. Variable ones follow the CBE overnight deposit rate',
  items: [
    { bank: 'NBE', currency: 'EGP', label: 'Platinum fixed', term: '3 yrs', paid: 'Monthly', rate: 18.75 },
    { bank: 'NBE', currency: 'EGP', label: 'Platinum fixed', term: '3 yrs', paid: 'Quarterly', rate: 18.85 },
    { bank: 'NBE', currency: 'EGP', label: 'Platinum variable', term: '3 yrs', paid: 'Monthly', follows: 'eg-odr', margin: 0.50 },
    { bank: 'NBE', currency: 'EGP', label: 'Platinum step-down', term: '3 yrs', paid: 'Monthly', rate: [21.00, 16.25, 12.00] },
    { bank: 'BM', currency: 'EGP', label: 'Al Qimma fixed', term: '3 yrs', paid: 'Monthly', rate: 18.75 },
    { bank: 'BM', currency: 'EGP', label: 'Al Qimma fixed', term: '3 yrs', paid: 'Quarterly', rate: 18.85 },
    { bank: 'BM', currency: 'EGP', label: 'Yomaty variable', term: '3 yrs', paid: 'Daily', follows: 'eg-odr', margin: 0 },
    { bank: 'BM', currency: 'EGP', label: 'Ibn Misr step-down', term: '3 yrs', paid: 'Monthly', rate: [20.50, 16.25, 12.25] },
    { bank: 'NBE', currency: 'USD', label: 'Golden certificate', term: '3 yrs', paid: 'Monthly', rate: 4.75 },
    { bank: 'NBE', currency: 'USD', label: 'Golden certificate', term: '5 yrs', paid: 'Monthly', rate: 4.85 },
    { bank: 'NBE', currency: 'USD', label: 'Golden certificate', term: '7 yrs', paid: 'Monthly', rate: 4.90 },
    { bank: 'NBE', currency: 'USD', label: 'Time deposit', term: '1 yr', paid: 'At maturity', rate: 4.80 },
    { bank: 'BM', currency: 'USD', label: 'El Thabat', term: '3 yrs', paid: 'Monthly', rate: 4.75 },
    { bank: 'BM', currency: 'USD', label: 'El Thabat', term: '5 yrs', paid: 'Monthly', rate: 4.85 },
    { bank: 'BM', currency: 'USD', label: 'Belady (Egyptians abroad)', term: '3 yrs', paid: 'Semi-annual', rate: 2.15 },
    { bank: 'BM', currency: 'USD', label: 'Savings account', term: '—', paid: 'Monthly', rate: 1.99 },
  ],
};

/** DEPOSITS with each variable rate worked out from the MACRO rate it follows. */
function depositsBlock(macro = MACRO) {
  const items = DEPOSITS.items.map((d) => {
    if (!d.follows) return d;
    const base = macro.items.find((m) => m.id === d.follows);
    const rate = base && typeof base.value === 'number' ? Number((base.value + d.margin).toFixed(3)) : null;
    return { ...d, rate };
  });
  return { ...DEPOSITS, items };
}

const FX_CODES = ['usd', 'eur', 'gbp', 'sar', 'aed', 'kwd'];

async function getJson(url, init = {}) {
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': UA },
    signal: AbortSignal.timeout(20_000),
    ...init,
  });
  if (!res.ok) throw new Error(`${new URL(url).host}: HTTP ${res.status}`);
  return res.json();
}

async function getText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${new URL(url).host}: HTTP ${res.status}`);
  return res.text();
}

/** A figure outside the range it could plausibly be is a broken feed, not news. */
function plausible(value, lo, hi, what) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${what}: implausible value ${value}`);
  return n;
}

const round = (n, dp) => Number(n.toFixed(dp));

// --- Gold and bitcoin: gold-api.com, no key -------------------------------

async function spot(symbol, lo, hi) {
  const body = await getJson(`https://api.gold-api.com/price/${symbol}`);
  return { usd: round(plausible(body.price, lo, hi, symbol), 4), at: body.updatedAt || new Date().toISOString() };
}

async function metals() {
  return { source: 'gold-api.com spot', gold: await spot('XAU', 500, 20000) };
}

async function crypto() {
  return { source: 'gold-api.com', btc: await spot('BTC', 1000, 1_000_000) };
}

// --- Currencies: fawazahmed0/exchange-api, daily, no key --------------------

const FX_URLS = (date) => [
  `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${date}/v1/currencies/egp.json`,
  `https://${date}.currency-api.pages.dev/v1/currencies/egp.json`,
];

async function fxOn(date) {
  let last;
  for (const url of FX_URLS(date)) {
    try { return await getJson(url); } catch (e) { last = e; }
  }
  throw last;
}

/** Pounds per one unit of each currency, from a table of units per pound. */
function perPound(body) {
  const t = body.egp || {};
  const out = {};
  for (const c of FX_CODES) {
    const v = Number(t[c]);
    if (!(v > 0)) throw new Error(`No ${c.toUpperCase()} in the currency feed`);
    out[c] = round(1 / v, 4);
  }
  plausible(out.usd, 5, 500, 'USD/EGP');
  plausible(out.eur, 5, 500, 'EUR/EGP');
  return out;
}

async function fx() {
  const now = await fxOn('latest');
  const rates = perPound(now);

  // The day before, so the page can say which way each rate moved.
  let previous = null;
  try {
    const d = new Date(`${now.date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    previous = perPound(await fxOn(d.toISOString().slice(0, 10)));
  } catch { /* change arrows are a nicety */ }

  return { source: 'Market mid-rate (fawazahmed0/exchange-api)', date: now.date, rates, previous };
}

// --- Oil: Yahoo Finance futures, Stooq as the fallback ----------------------

const OIL = [
  { id: 'brent', label: 'Brent crude', unit: 'barrel', yahoo: 'BZ=F', stooq: 'cb.f', lo: 10, hi: 400 },
  { id: 'wti', label: 'WTI crude', unit: 'barrel', yahoo: 'CL=F', stooq: 'cl.f', lo: 10, hi: 400 },
  { id: 'natgas', label: 'Natural gas (Henry Hub)', unit: 'MMBtu', yahoo: 'NG=F', stooq: 'ng.f', lo: 0.5, hi: 50 },
];

async function fromYahoo(o) {
  const body = await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(o.yahoo)}?range=1d&interval=1h`);
  const meta = body.chart && body.chart.result && body.chart.result[0] && body.chart.result[0].meta;
  if (!meta) throw new Error(`Yahoo: no quote for ${o.yahoo}`);
  return {
    usd: round(plausible(meta.regularMarketPrice, o.lo, o.hi, o.label), 3),
    previous: Number.isFinite(meta.chartPreviousClose) ? round(meta.chartPreviousClose, 3) : null,
    at: meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : new Date().toISOString(),
    source: 'Yahoo Finance',
  };
}

async function fromStooq(o) {
  const csv = await getText(`https://stooq.com/q/l/?s=${o.stooq}&f=sd2t2c&h&e=csv`);
  const [, row] = csv.trim().split(/\r?\n/);
  const [, date, time, close] = (row || '').split(',');
  return {
    usd: round(plausible(close, o.lo, o.hi, o.label), 3),
    previous: null,
    at: date && time ? new Date(`${date}T${time}Z`).toISOString() : new Date().toISOString(),
    source: 'Stooq',
  };
}

async function oil() {
  const out = {};
  for (const o of OIL) {
    let quote;
    try { quote = await fromYahoo(o); } catch (e) {
      console.warn(`  ${o.label}: ${e.message}; trying Stooq`);
      quote = await fromStooq(o);
    }
    out[o.id] = { label: o.label, unit: o.unit, ...quote };
  }
  return out;
}

// --- Assemble ----------------------------------------------------------------

async function main() {
  let current = {};
  try { current = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch { /* first run */ }

  const sections = { metals, fx, oil, crypto };
  const next = { fetched: new Date().toISOString() };
  let ok = 0;

  for (const [name, fn] of Object.entries(sections)) {
    try {
      next[name] = await fn();
      ok += 1;
    } catch (e) {
      console.warn(`  ${name}: ${e.message}${current[name] ? '; keeping the last published figures' : ''}`);
      if (current[name]) next[name] = { ...current[name], stale: true };
    }
  }
  next.fuel = FUEL;
  next.commodities = COMMODITIES;
  next.macro = MACRO;
  next.deposits = depositsBlock();

  if (!ok) throw new Error('Every source failed; nothing published.');

  // fetched moves on every run, so only a figure moving is worth a commit.
  const strip = (o) => JSON.stringify({ ...o, fetched: undefined });
  if (strip(current) === strip(next)) {
    console.log('\n  Prices unchanged.\n');
    return;
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, `${JSON.stringify(next, null, 2)}\n`);

  const g = next.metals && next.metals.gold;
  const u = next.fx && next.fx.rates && next.fx.rates.usd;
  const b = next.oil && next.oil.brent;
  console.log(`\n  Gold ${g ? `$${g.usd}` : '—'}    USD ${u ?? '—'} EGP    Brent ${b ? `$${b.usd}` : '—'}\n`);
}

if (require.main === module) {
  main().catch((e) => { console.error(`\n  ${e.message}\n`); process.exit(1); });
}

module.exports = { depositsBlock };
