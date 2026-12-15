'use strict';

/**
 * Publishes the exchange rates the balance sheet values foreign holdings at:
 * the market mid-rate from fawazahmed0/exchange-api, the same feed the Live
 * Prices tab reads, so the two always agree. No key needed.
 *
 * No dependencies, so the scheduled workflow needs no install step.
 */

const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'docs', 'rates.json');
const SOURCES = [
  'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/egp.json',
  'https://latest.currency-api.pages.dev/v1/currencies/egp.json',
];

/** Pounds per one unit of a currency, from the feed's units per pound. */
function midRate(body, code) {
  const perPound = Number((body.egp || {})[code]);
  const value = perPound > 0 ? 1 / perPound : NaN;

  // A wrong rate would silently rewrite every foreign holding, so refuse
  // anything that cannot plausibly be a pound rate rather than publish it.
  if (!Number.isFinite(value) || value < 5 || value > 500) {
    throw new Error(`No usable ${code.toUpperCase()} rate in the feed`);
  }
  return Number(value.toFixed(4));
}

async function getFeed() {
  let last;
  for (const url of SOURCES) {
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`${new URL(url).host}: HTTP ${res.status}`);
      return await res.json();
    } catch (e) { last = e; }
  }
  throw last;
}

async function main() {
  const body = await getFeed();

  const payload = {
    usd: midRate(body, 'usd'),
    eur: midRate(body, 'eur'),
    source: 'Market mid-rate',
    rateDate: body.date,
    attribution: 'fawazahmed0/exchange-api',
    fetched: new Date().toISOString(),
  };

  // fetched moves on every run, so comparing whole files would commit every
  // weekday whether or not a rate moved. Only the figures decide.
  let current = null;
  try { current = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch { /* first run */ }
  if (current && current.usd === payload.usd && current.eur === payload.eur) {
    console.log(`\n  USD ${payload.usd}    EUR ${payload.eur}    unchanged\n`);
    return;
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`\n  USD ${payload.usd}    EUR ${payload.eur}    mid-rate, ${payload.rateDate}\n`);
}

main().catch((e) => { console.error(`\n  ${e.message}\n`); process.exit(1); });
