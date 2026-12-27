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
    { id: 'lpg25', label: 'Gas cylinder, commercial', unit: '25 kg', price: 600, previous: 550 },
  ],
};

/**
 * Utility tariffs, one table each. Set by decree, so like fuel they are typed
 * in here. In pounds per unit unless the group says `currency: 'USD'`:
 *   Electricity — EgyptERA (egyptera.org): household energy from its statement
 *                 of 1 Aug 2026, commercial and industrial from its April 2026
 *                 tariff page. Household and commercial service fees are the
 *                 Aug 2026 ones, from the press and the electricity holding
 *                 company; EgyptERA's page still shows the older ones. The
 *                 industrial fees are from that page
 *   Water       — worked out from sample bills on the Holding Company's own
 *                 calculator, dsp.hcww.com.eg/calcBill, on 23 Dec 2026. Run it
 *                 at 10, 15, 20, 30 and 35 m³ (homes) and 50, 100 and 200 m³
 *                 (commercial, industrial) to check these. Drainage is 80% of
 *                 the water price for homes and a flat 4.80 for other uses.
 *                 Sustainability there goes by meter size: 20 at ½ inch, 25 at
 *                 ¾, 30 at 1, 65 at 2, 150 at 4 and 250 at 8
 *   Gas         — fuel pricing committee, March 2026; industry from decree
 *                 3946 of 2026, brick kilns from decree 2598 of 2026
 * `previous` is left out where the figure before is not known.
 */
const HOME_DRAINAGE = 0.8;
const homeWater = (label, price, sustain) => ({ label, price, drainage: Number((price * HOME_DRAINAGE).toFixed(3)), sustain });
// Commercial and industrial uses are billed alike.
const workWater = () => [['0–50', 6.50], ['51–100', 7.00], ['Over 100', 8.00]]
  .map(([label, price]) => ({ label, price, drainage: 4.80, sustain: [20, 250] }));

const TARIFFS = {
  checked: '2026-12-23',
  tables: [
    {
      id: 'electricity', label: 'Electricity', extras: [{ key: 'fee', label: 'Fees', dp: 0 }],
      note: 'EGP per kWh; fees are the customer service charge, EGP a month. Homes: above 100 kWh the first 200 kWh are all at 1.15, and above 650 kWh the whole month is at one rate. Shops: each rate counts from the first kWh, except 601–1,000, which adds to the first 600 at 2.64',
      groups: [
        {
          label: 'Household', unit: 'kWh', since: 'Aug 2026, billed from Sep',
          items: [
            { label: '0–50', price: 0.68, previous: 0.68, fee: 3 },
            { label: '51–100', price: 0.98, previous: 0.78, fee: 6 },
            { label: '101–200', price: 1.15, previous: 0.95, fee: 12 },
            { label: '201–350', price: 1.73, previous: 1.55, fee: 20 },
            { label: '351–650', price: 2.14, previous: 1.95, fee: 50 },
            { label: '651–1,000', price: 2.41, previous: 2.10, fee: 60 },
            { label: 'Over 1,000', price: 2.74, previous: 2.58, fee: 100 },
          ],
        },
        {
          label: 'Commercial', unit: 'kWh', since: 'Apr 2026',
          items: [
            { label: '0–100', price: 1.62, previous: 0.85, fee: 10 },
            { label: '101–250', price: 2.16, previous: 1.68, fee: 30 },
            { label: '251–600', price: 2.64, previous: 2.20, fee: 40 },
            { label: '601–1,000', price: 2.74, previous: 2.27, fee: 60 },
            { label: 'Over 1,000', price: 2.79, previous: 2.33, fee: 100 },
          ],
        },
        {
          label: 'Industrial', unit: 'kWh', since: 'Apr 2026',
          items: [
            { label: 'Low voltage, 380 V', price: 2.74, previous: 2.34, fee: 15 },
            { label: 'Medium, 11–22 kV', price: 2.55, previous: 1.94, fee: 35 },
            { label: 'High, 33–66 kV', price: 2.05, previous: 1.74, fee: 35 },
            { label: 'Extra high, 132–220 kV', price: 1.89, fee: 35 },
          ],
        },
      ],
    },
    {
      id: 'water', label: 'Water', hidePrevious: true,
      extras: [{ key: 'drainage', label: 'Drainage', dp: 2 }, { key: 'sustain', label: 'Sustain\u00ADability', dp: 0 }],
      note: 'EGP per m³ before tax; sustainability is EGP a month. Homes: over 30 m³ the whole month is at 5.00. Commercial and industrial: the whole month is at the rate of its bracket, and sustainability goes by meter size, from 20 (½ inch) to 250 (8 inch). From the Holding Company bill calculator',
      groups: [
        {
          label: 'Household', unit: 'm³',
          items: [
            homeWater('0–10', 2.00, 5), homeWater('11–15', 2.95, 7), homeWater('16–20', 4.00, 9),
            homeWater('21–30', 4.75, 12), homeWater('Over 30', 5.00, 15),
          ],
        },
        { label: 'Commercial', unit: 'm³', items: workWater() },
        { label: 'Industrial', unit: 'm³', items: workWater() },
      ],
    },
    {
      id: 'gas', label: 'Natural gas',
      note: 'Commercial here means cafés, restaurants, hotels and hospitals, which EGPC lists on the household brackets. Factories on a contract price formula pay that instead',
      groups: [
        {
          label: 'Household & commercial', unit: 'm³', since: 'Mar 2026',
          items: [
            { label: '0–30', price: 6.00, previous: 5.00 },
            { label: '31–60', price: 8.00, previous: 6.00 },
            { label: 'Over 60', price: 12.00, previous: 9.00 },
          ],
        },
        {
          label: 'Industrial', per: 'MMBtu', currency: 'USD', since: '16 Dec 2026',
          items: [
            { label: 'Cement', price: 14.00, previous: 14.00 },
            { label: 'Steel, non-nitrogen fertilizers, petrochemicals', price: 8.75, previous: 7.75 },
            { label: 'Other industries', price: 7.75, previous: 6.75 },
          ],
        },
        {
          label: 'Brick kilns', per: 'MMBtu', since: '9 Dec 2026',
          items: [{ label: 'Brick kilns', price: 330.00 }],
        },
      ],
    },
  ],
};

/**
 * Everyday commodity prices in Egypt. Meat and chicken are read from
 * meatmasr.com on every run (see commodities() below); the figures here are
 * the fallback when the page cannot be read. Eggs, sugar and oil are read from their
 * product pages at HyperOne (hyperone.com.eg). Steel and cement have no page
 * that lets a script read them, so they are typed in as sold to consumers. A price may be [low, high].
 */
const COMMODITIES = {
  checked: '2026-12-16',
  note: 'Consumer prices. Eggs, sugar and oil are HyperOne shelf prices and meat and chicken market prices from meatmasr.com, both read every two hours and on Refresh; steel and cement are updated by hand. Prices vary by area and shop',
  items: [
    { id: 'rebar', label: 'Rebar steel (Ezz), incl. VAT', unit: 'ton', price: 43000, previous: 41321.78 },
    { id: 'cement', label: 'Grey cement, to consumer', unit: 'ton', price: 4200, previous: 4121.95 },
    { id: 'beef', label: 'Beef (kandouz), butcher', unit: 'kg', price: [413, 473] },
    { id: 'chicken', label: 'White chicken, shop', unit: 'kg', price: [85, 91] },
    { id: 'eggs', label: 'White eggs (Hyperone)', unit: 'tray of 30', price: 139.95, hyperone: { path: '30-6224001196652', sku: '6224001196652', lo: 30, hi: 600 } },
    { id: 'sugar', label: 'Sugar (Al Doha)', unit: 'kg', price: 36.95, hyperone: { path: '750-6223000660003', sku: '6223000660003', lo: 5, hi: 300 } },
    { id: 'oil', label: 'Sunflower oil (Crystal)', unit: 'litre', price: 123.50, hyperone: { path: '900-6222000506014', sku: '6222000506014', lo: 20, hi: 800 } },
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
  note: 'CBE held rates on 17 Dec 2026 and next meets 28 Jan 2027. US inflation "was" is September, since BLS published no annual rate for October',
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

const FX_CODES = ['usd', 'eur', 'gbp', 'sar', 'aed', 'kwd', 'qar'];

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
  const gold = await spot('XAU', 500, 20000);
  // Silver is a nicety: gold alone is still worth publishing.
  let silver = null;
  try { silver = await spot('XAG', 5, 500); } catch (e) { console.warn(`  silver: ${e.message}`); }
  return { source: 'gold-api.com spot', gold, ...(silver ? { silver } : {}) };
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

// --- Oil and world markets: Trading Economics, Yahoo and Stooq as fallbacks --

/**
 * Each market is read from its own page on tradingeconomics.com, which carries
 * the last price in the chart data (TEChartsMeta) and the day's move in its
 * description ("rose to 88.42 USD/Bbl ..., up 2.60% from the previous day").
 * The markets table at /commodities is loaded behind a bot check, so it is
 * not used. When a page cannot be read, Yahoo Finance futures stand in, then
 * Stooq.
 */
const OIL = [
  { id: 'brent', label: 'Brent crude', unit: 'barrel', te: 'brent-crude-oil', yahoo: 'BZ=F', stooq: 'cb.f', lo: 10, hi: 400 },
  { id: 'wti', label: 'WTI crude', unit: 'barrel', te: 'crude-oil', yahoo: 'CL=F', stooq: 'cl.f', lo: 10, hi: 400 },
  { id: 'natgas', label: 'Natural gas (HH)', unit: 'MMBtu', te: 'natural-gas', yahoo: 'NG=F', stooq: 'ng.f', lo: 0.5, hi: 50 },
  { id: 'gold', label: 'Gold', unit: 'troy oz', te: 'gold', yahoo: 'GC=F', stooq: 'gc.f', lo: 500, hi: 20000 },
  { id: 'silver', label: 'Silver', unit: 'troy oz', te: 'silver', yahoo: 'SI=F', stooq: 'si.f', lo: 5, hi: 500 },
  { id: 'copper', label: 'Copper', unit: 'lb', te: 'copper', yahoo: 'HG=F', stooq: 'hg.f', lo: 1, hi: 30 },
];

async function fromTradingEconomics(o) {
  const html = await getText(`https://tradingeconomics.com/commodity/${o.te}`);
  const m = html.match(/TEChartsMeta\s*=\s*(\[[\s\S]*?\]);/);
  if (!m) throw new Error(`Trading Economics: no chart data on the ${o.te} page`);
  const meta = (JSON.parse(m[1]) || [])[0] || {};
  const price = plausible(meta.last ?? meta.value, o.lo, o.hi, o.label);

  // "... up 0.71% from the previous day" gives the previous close.
  let previous = null;
  const desc = (html.match(/<meta[^>]*name="description"[^>]*content="([^"]*)"/i) || [])[1] || '';
  const move = desc.match(/\b(up|down)\s+([\d.]+)%\s+from the previous day/i);
  if (move) {
    const pct = Number(move[2]) * (move[1].toLowerCase() === 'down' ? -1 : 1);
    if (Number.isFinite(pct) && pct > -100) previous = round(price / (1 + pct / 100), 4);
  } else if (/\bunchanged\b/i.test(desc)) {
    previous = price;
  }

  return { usd: round(price, 4), previous, at: new Date().toISOString(), source: 'Trading Economics' };
}

async function fromYahoo(o) {
  const body = await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(o.yahoo)}?range=1d&interval=1h`);
  const meta = body.chart && body.chart.result && body.chart.result[0] && body.chart.result[0].meta;
  if (!meta) throw new Error(`Yahoo: no quote for ${o.yahoo}`);
  return {
    usd: round(plausible(meta.regularMarketPrice, o.lo, o.hi, o.label), 4),
    previous: Number.isFinite(meta.chartPreviousClose) ? round(meta.chartPreviousClose, 4) : null,
    at: meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : new Date().toISOString(),
    source: 'Yahoo Finance',
  };
}

async function fromStooq(o) {
  const csv = await getText(`https://stooq.com/q/l/?s=${o.stooq}&f=sd2t2c&h&e=csv`);
  const [, row] = csv.trim().split(/\r?\n/);
  const [, date, time, close] = (row || '').split(',');
  return {
    usd: round(plausible(close, o.lo, o.hi, o.label), 4),
    previous: null,
    at: date && time ? new Date(`${date}T${time}Z`).toISOString() : new Date().toISOString(),
    source: 'Stooq',
  };
}

async function oil(current = {}) {
  const out = {};
  for (const o of OIL) {
    let quote = null;
    for (const [name, fn] of [['Trading Economics', fromTradingEconomics], ['Yahoo', fromYahoo], ['Stooq', fromStooq]]) {
      try { quote = await fn(o); break; } catch (e) { console.warn(`  ${o.label}: ${name}: ${e.message}`); }
    }
    if (quote) out[o.id] = { label: o.label, unit: o.unit, ...quote };
    else if (current[o.id]) out[o.id] = { ...current[o.id], stale: true };
  }
  if (!out.brent) throw new Error('No Brent quote from any source');
  return out;
}

// --- Stock market indices: Yahoo Finance, Mubasher as fallback for Egypt ------

/**
 * Yahoo has every index, usually within minutes of the market. Its previous
 * close is right for the US but can skip a session for Egypt, so there it
 * comes from Mubasher, whose own list can run a session behind on the level.
 */
const INDICES = [
  { id: 'sp500', country: 'US', label: 'S&P 500', yahoo: '^GSPC', lo: 1000, hi: 50000 },
  { id: 'dow', country: 'US', label: 'Dow Jones', yahoo: '^DJI', lo: 5000, hi: 500000 },
  { id: 'nasdaq', country: 'US', label: 'Nasdaq Composite', yahoo: '^IXIC', lo: 2000, hi: 200000 },
  { id: 'egx30', country: 'Egypt', label: 'EGX 30', yahoo: '^CASE30', mubasher: 'EGX30', lo: 5000, hi: 500000 },
  { id: 'egx70', country: 'Egypt', label: 'EGX 70 EWI', yahoo: '^EGX70EWI.CA', mubasher: 'EGX70 EWI', lo: 1000, hi: 200000 },
  { id: 'egx100', country: 'Egypt', label: 'EGX 100 EWI', yahoo: '^EGX100EWI.CA', mubasher: 'EGX100 EWI', lo: 1000, hi: 200000 },
  { id: 'egx33', country: 'Egypt', label: 'EGX 33 Shariah', yahoo: '^SHARIAH.CA', mubasher: 'SHARIAH', lo: 500, hi: 100000 },
  { id: 'egx35', country: 'Egypt', label: 'EGX 35-LV', yahoo: '^EGX35-LV.CA', mubasher: 'EGX35-LV', lo: 500, hi: 100000 },
];

/** An Egyptian index from the JSON embedded in Mubasher's market page. */
function fromMubasher(i, html) {
  const at = html.indexOf(`{"code":"${i.mubasher}","displayCode"`);
  if (at < 0) throw new Error(`Mubasher: ${i.mubasher} not on the page`);
  const q = JSON.parse(html.slice(at, html.indexOf('}', at) + 1));
  return {
    value: round(plausible(q.value, i.lo, i.hi, i.label), 2),
    previous: Number.isFinite(q.previousClose) ? round(q.previousClose, 2) : null,
    // The page gives the day only; noon UTC keeps it that day in Cairo.
    at: new Date(`${q.priceDate}T12:00:00Z`).toISOString(),
    source: 'Mubasher',
  };
}

/**
 * Mubasher now and then serves its page without the figures in it. The same
 * list is on several of its pages, so the next one is tried, then all again.
 */
const MUBASHER_PAGES = [
  'https://english.mubasher.info/markets/EGX',
  'https://www.mubasher.info/markets/EGX',
  'https://english.mubasher.info/markets/EGX/indices/SHARIAH',
  'https://english.mubasher.info/markets/EGX/indices/EGX70%20EWI',
];

async function mubasherPage() {
  const wanted = INDICES.filter((i) => i.mubasher);
  for (let tries = 0; tries < 2; tries += 1) {
    if (tries) await new Promise((r) => setTimeout(r, 5000));
    for (const url of MUBASHER_PAGES) {
      try {
        const html = await getText(url);
        if (wanted.every((i) => html.includes(`{"code":"${i.mubasher}","displayCode"`))) return html;
        console.warn(`  stocks: no index list on ${url}`);
      } catch (e) { console.warn(`  stocks: ${e.message}`); }
    }
  }
  return '';
}

/** Whether any Egyptian trading weekday (Sunday to Thursday) lies between two days. */
function sessionBetween(from, to) {
  const d = new Date(`${from}T00:00:00Z`);
  for (d.setUTCDate(d.getUTCDate() + 1); d.toISOString().slice(0, 10) < to; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() < 5) return true;
  }
  return false;
}

/**
 * The close before an Egyptian quote's session: Mubasher's previous close when
 * it shows the same day, its level when it shows the session before. With
 * neither, what an earlier run found for the same day, or nothing: a blank
 * move is better than a wrong one.
 */
function egyptPrevious(day, egx, prior) {
  const seen = egx && egx.at.slice(0, 10);
  if (seen === day && egx.previous !== null) return egx.previous;
  if (seen && seen < day && !sessionBetween(seen, day)) return egx.value;
  return prior && prior.at.slice(0, 10) === day ? prior.previous : null;
}

async function stocks(current) {
  const last = new Map(((current && current.items) || []).map((i) => [i.id, i]));
  const page = await mubasherPage();

  const items = [];
  let read = 0;
  for (const i of INDICES) {
    const prior = last.get(i.id);
    let quote = null;
    let egx = null;
    if (i.mubasher && page) {
      try { egx = fromMubasher(i, page); } catch (e) { console.warn(`  ${i.label}: ${e.message}`); }
    }
    try {
      const { usd, previous, at, source } = await fromYahoo(i);
      const before = i.mubasher ? egyptPrevious(at.slice(0, 10), egx, prior) : previous;
      quote = { value: round(usd, 2), previous: before === null ? null : round(before, 2), at, source };
    } catch (e) {
      console.warn(`  ${i.label}: ${e.message}`);
      // Never step back to an older session than the one already published.
      if (egx && !(prior && prior.at.slice(0, 10) > egx.at.slice(0, 10))) quote = egx;
    }
    if (quote) {
      items.push({ id: i.id, country: i.country, label: i.label, ...quote });
      read += 1;
    } else if (prior) items.push({ ...prior, stale: true });
  }
  if (!read) throw new Error('no index from any source');
  console.log(`  stocks: ${read} of ${INDICES.length} indices read`);
  return { items };
}

// --- Price history for the trend charts --------------------------------------

/**
 * docs/history.json holds one closing figure a day for the trend charts behind
 * the arrows in the gold & silver and exchange rate tables on Live Prices. The
 * page works out the other karats from 24K, the other silver finenesses from
 * 999, and EUR/USD from the two pound rates. Brent is recorded too.
 *
 * Each run writes today's point from the same figures as prices.json, so the
 * last point of each day is that day's close as the page saw it. Past days are
 * kept as they were. When a series is short, or the workflow paused for a few
 * days, the gaps are filled from Yahoo Finance daily closes (gold, silver and
 * Brent futures, and each currency against the dollar) — close to, but not exactly, the spot and
 * mid-rate figures the page shows.
 */
const HISTORY = path.join(__dirname, '..', 'docs', 'history.json');
const HISTORY_DAYS = 5 * 366;
const OUNCE_G = 31.1034768;

const dayOf = (iso) => String(iso).slice(0, 10);

async function yahooDaily(symbol, range = '2y') {
  const body = await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d`);
  const r = body.chart && body.chart.result && body.chart.result[0];
  if (!r || !r.timestamp) throw new Error(`Yahoo: no history for ${symbol}`);
  const close = (r.indicators && r.indicators.quote && r.indicators.quote[0] && r.indicators.quote[0].close) || [];
  const off = (r.meta && r.meta.gmtoffset) || 0;
  const out = new Map();
  r.timestamp.forEach((t, i) => {
    if (Number.isFinite(close[i]) && close[i] > 0) out.set(new Date((t + off) * 1000).toISOString().slice(0, 10), close[i]);
  });
  if (out.size < 20) throw new Error(`Yahoo: too little history for ${symbol}`);
  return out;
}

/** a × b by date, carrying b's last figure over days it has none (holidays). */
function joinDaily(a, b, fn) {
  const bDates = [...b.keys()].sort();
  const out = new Map();
  let j = 0;
  let last = null;
  for (const d of [...a.keys()].sort()) {
    while (j < bDates.length && bDates[j] <= d) { last = b.get(bDates[j]); j += 1; }
    if (last != null) out.set(d, fn(a.get(d), last));
  }
  return out;
}

/**
 * Units per dollar of the currencies fixed to it. Yahoo's old closes for these
 * have false jumps of 4–5%, so their past days are worked out from the peg.
 */
const DOLLAR_PEGS = { sar: 3.75, aed: 3.6725, qar: 3.64 };

const HISTORY_SERIES = ['gold24', 'silver', ...FX_CODES, 'brent'];

/**
 * Yahoo's daily closes for each history series, as Map(date → value). A symbol
 * that cannot be read leaves only its own series out.
 */
async function historyBackfill() {
  const usdEgp = await yahooDaily('EGP=X');
  const metal = (oz, fx) => round((oz / OUNCE_G) * fx, 2);
  const times = (perUnit, fx) => round(perUnit * fx, 4); // quoted as dollars per unit
  const over = (perDollar, fx) => round(fx / perDollar, 4); // quoted as units per dollar
  const from = {
    gold24: ['GC=F', metal], silver: ['SI=F', metal],
    eur: ['EURUSD=X', times], gbp: ['GBPUSD=X', times],
    kwd: ['KWD=X', over],
  };
  const out = { usd: new Map([...usdEgp].map(([d, v]) => [d, round(v, 4)])) };
  for (const [k, peg] of Object.entries(DOLLAR_PEGS)) {
    out[k] = new Map([...usdEgp].map(([d, v]) => [d, over(peg, v)]));
  }
  await Promise.all(Object.entries(from).map(async ([k, [symbol, fn]]) => {
    try { out[k] = joinDaily(await yahooDaily(symbol), usdEgp, fn); } catch (e) { console.warn(`  history: ${e.message}`); }
  }));
  try {
    out.brent = new Map([...await yahooDaily('BZ=F')].map(([d, v]) => [d, round(v, 3)]));
  } catch (e) { console.warn(`  history: ${e.message}`); }
  return out;
}

async function history(next) {
  let current = {};
  try { current = JSON.parse(fs.readFileSync(HISTORY, 'utf8')); } catch { /* first run */ }
  const series = {};
  for (const k of HISTORY_SERIES) {
    series[k] = new Map(((current.series || {})[k] || []).map(([d, v]) => [d, v]));
  }

  // Today's points, from this run's own figures.
  const fxRates = next.fx && !next.fx.stale && next.fx.rates;
  const gold = next.metals && !next.metals.stale && next.metals.gold;
  const silver = next.metals && !next.metals.stale && next.metals.silver;
  const brent = next.oil && !next.oil.stale && next.oil.brent;
  if (fxRates) {
    for (const c of FX_CODES) series[c].set(next.fx.date, fxRates[c]);
    if (silver) series.silver.set(dayOf(silver.at), round((silver.usd / OUNCE_G) * fxRates.usd, 2));
    if (gold) series.gold24.set(dayOf(gold.at), round((gold.usd / OUNCE_G) * fxRates.usd, 2));
  }
  if (brent) series.brent.set(dayOf(brent.at), brent.usd);

  // Fill from Yahoo when a series is short or has a gap of more than 4 days
  // at its end (the workflow was paused); days already held are kept.
  const today = new Date().toISOString().slice(0, 10);
  const needs = Object.values(series).some((m) => {
    if (m.size < 250) return true;
    const days = [...m.keys()].sort();
    const prior = days.filter((d) => d < today);
    const last = prior[prior.length - 1];
    return !last || (Date.parse(today) - Date.parse(last)) / 864e5 > 4;
  });
  let source = current.source || 'Daily figures recorded by the price fetch';
  if (needs) {
    try {
      const back = await historyBackfill();
      for (const k of Object.keys(series)) {
        for (const [d, v] of back[k] || []) if (!series[k].has(d)) series[k].set(d, v);
      }
      source = 'Daily figures recorded by the price fetch; earlier days from Yahoo Finance closes';
    } catch (e) {
      console.warn(`  history backfill: ${e.message}`);
    }
  }

  const cutoff = new Date(Date.now() - HISTORY_DAYS * 864e5).toISOString().slice(0, 10);
  const out = { source, series: {} };
  for (const [k, m] of Object.entries(series)) {
    out.series[k] = [...m].filter(([d]) => d >= cutoff).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  }

  const text = `${JSON.stringify(out)}\n`;
  let before = '';
  try { before = fs.readFileSync(HISTORY, 'utf8'); } catch { /* first run */ }
  if (text !== before) {
    fs.writeFileSync(HISTORY, text);
    console.log(`  History: ${Object.entries(out.series).map(([k, s]) => `${k} ${s.length}`).join(', ')} days`);
  }
}

// --- Commodities: public Egyptian price pages ------------------------------

/** Page text with tags gone, Arabic-Indic digits made Western, and spaces collapsed. */
function pageText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[٬،]/g, ',')
    .replace(/\s+/g, ' ');
}

/**
 * The first `count` numbers after a label. `gap` is how much text may sit
 * between the label and the first number (a unit such as "(الكيلو)").
 */
function numbersAfter(text, label, count, gap = 25) {
  const at = text.indexOf(label);
  if (at < 0) throw new Error(`"${label}" not on the page`);
  const after = text.slice(at + label.length, at + label.length + 200);
  const lead = after.search(/\d/);
  if (lead < 0 || lead > gap) throw new Error(`no price after "${label}" (page text: ${after.slice(0, 80)})`);
  const nums = (after.slice(lead).match(/\d[\d,]*(?:\.\d+)?/g) || []).slice(0, count).map((n) => Number(n.replace(/,/g, '')));
  if (nums.length < count) throw new Error(`too few figures after "${label}"`);
  return nums;
}

/**
 * [low, high] from a meatmasr.com table row, which reads low, high, average.
 * The page's prose also quotes an average followed by the date ("88 ... 22/12"),
 * so a mention only counts when its average lies between its low and high.
 */
function priceRange(text, label) {
  for (let at = text.indexOf(label); at >= 0; at = text.indexOf(label, at + 1)) {
    let row;
    try { row = numbersAfter(text.slice(at), label, 3, 15); } catch { continue; }
    const [lo, hi, avg] = row;
    if (lo <= avg && avg <= hi) return [lo, hi];
  }
  throw new Error(`no low/high/average row for "${label}"`);
}

/** The last published item, unless its range is upside down (a past misread). */
const soundPrior = (prior, base) => (
  prior && !(Array.isArray(prior.price) && prior.price[0] > prior.price[1]) ? prior : base
);

const COMMODITY_PAGES = {
  meat: 'https://www.meatmasr.com/',
};

/** Each reader returns a price (a number or [low, high]) from its page's text. */
const COMMODITY_READERS = {
  beef: ['meat', (t) => {
    const [lo, hi] = priceRange(t, 'اللحم الكندوز');
    return [plausible(lo, 100, 2000, 'beef'), plausible(hi, 100, 2000, 'beef')];
  }],
  chicken: ['meat', (t) => {
    // "الفراخ البيضاء تسليم المزرعة" is the farm price; priceRange skips it, as
    // words, not figures, follow the label there.
    const [lo, hi] = priceRange(t, 'الفراخ البيضاء');
    return [plausible(lo, 20, 400, 'chicken'), plausible(hi, 20, 400, 'chicken')];
  }],
};

/**
 * A HyperOne product page carries its data as a Nuxt payload: one JSON array
 * in which objects point at other entries by index. The product is the object
 * whose sku resolves to the barcode; its price resolves the same way.
 */
async function hyperonePrice(h) {
  const html = await getText(`https://www.hyperone.com.eg/en/product/${h.path}`);
  const m = html.match(/<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error(`hyperone ${h.sku}: no product data on the page`);
  const arr = JSON.parse(m[1]);
  for (const o of arr) {
    if (!o || typeof o !== 'object' || Array.isArray(o) || !('sku' in o) || !('price' in o)) continue;
    if (String(arr[o.sku]) !== h.sku) continue;
    return plausible(arr[o.price], h.lo, h.hi, `hyperone ${h.sku}`);
  }
  throw new Error(`hyperone ${h.sku}: product not found in the page data`);
}

const samePrice = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Today's commodity prices. An item keeps its last published price when its
 * page cannot be read, and its "previous" moves only when the price does.
 */
async function commodities(current) {
  const last = new Map(((current && current.items) || COMMODITIES.items).map((i) => [i.id, i]));
  const pages = {};
  await Promise.all(Object.entries(COMMODITY_PAGES).map(async ([k, url]) => {
    try { pages[k] = pageText(await getText(url)); } catch (e) { console.warn(`  commodities: ${e.message}`); }
  }));

  const shelf = {};
  await Promise.all(COMMODITIES.items.filter((i) => i.hyperone).map(async (i) => {
    try { shelf[i.id] = await hyperonePrice(i.hyperone); } catch (e) { console.warn(`  commodities: ${i.id}: ${e.message}`); }
  }));

  let read = 0;
  const items = COMMODITIES.items.map(({ hyperone, ...base }) => {
    if (hyperone) {
      const prior = last.get(base.id) || base;
      if (!(base.id in shelf)) return { ...base, price: prior.price, previous: prior.previous };
      read += 1;
      const price = shelf[base.id];
      return samePrice(price, prior.price) ? { ...base, price, previous: prior.previous } : { ...base, price, previous: prior.price };
    }
    const prior = soundPrior(last.get(base.id), base);
    // Typed-in items take their figures from the block above.
    const reader = COMMODITY_READERS[base.id];
    if (!reader) return base;
    const text = pages[reader[0]];
    if (!text) return { ...base, price: prior.price, previous: prior.previous };
    try {
      const price = reader[1](text);
      read += 1;
      if (samePrice(price, prior.price)) return { ...base, price, previous: prior.previous };
      return { ...base, price, previous: prior.price };
    } catch (e) {
      console.warn(`  commodities: ${base.id}: ${e.message}`);
      return { ...base, price: prior.price, previous: prior.previous };
    }
  });

  console.log(`  commodities: ${read} of ${Object.keys(COMMODITY_READERS).length + Object.keys(shelf).length + COMMODITIES.items.filter((i) => i.hyperone && !(i.id in shelf)).length} read from their pages`);
  return {
    ...COMMODITIES,
    checked: read ? new Date().toISOString().slice(0, 10) : ((current && current.checked) || COMMODITIES.checked),
    items,
  };
}

// --- Assemble ----------------------------------------------------------------

async function main() {
  let current = {};
  try { current = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch { /* first run */ }

  const sections = { metals, fx, oil: () => oil(current.oil), stocks: () => stocks(current.stocks), crypto };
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
  next.commodities = await commodities(current.commodities);
  next.macro = MACRO;
  next.deposits = depositsBlock();
  next.tariffs = TARIFFS;

  if (!ok) throw new Error('Every source failed; nothing published.');

  // The trend history is a nicety: a failure there never blocks prices.
  try { await history(next); } catch (e) { console.warn(`  history: ${e.message}`); }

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

module.exports = { depositsBlock, history, main };
