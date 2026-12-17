'use strict';

(() => {
// --- repo config ---
const REPO = {"owner":"ahmedm838","repo":"personal-finance","branch":"master","path":"docs/finance.xlsx"};
const XLSX_SRC = 'xlsx.mini.min.js?v=3120abba';

// --- lib/schema.js ---
/**
 * The shape of the database workbook, and how it is presented in the UI.
 *
 * `tables` describes every sheet that is stored in data/finance.xlsx. Each one
 * is a plain header-row sheet, so the file stays readable as a spreadsheet and
 * carries no formulas or Excel Table definitions (SheetJS cannot round-trip
 * those — see README).
 *
 * `tabs` groups those tables into the page tabs, mirroring the original
 * workbook's sheet names.
 *
 * Column types drive both the input control and the write-side coercion:
 *   text | number | money | percent | int | date | select
 * A column with `computed: true` is derived in compute.js and never stored.
 */

const tables = {
  Settings: {
    label: 'Settings',
    keyed: true, // rendered as labelled input fields, not a grid
    columns: [
      { key: 'key', label: 'Key', type: 'text', readOnly: true },
      { key: 'label', label: 'Setting', type: 'text', readOnly: true },
      // Kept as text so a rate and a date can share the column.
      { key: 'value', label: 'Value', type: 'text' },
      { key: 'unit', label: 'Unit', type: 'text', readOnly: true },
    ],
  },

  Accounts: {
    label: 'Chart of Accounts',
    // The codes follow the levels, so none of them is typed in.
    columns: [
      { key: 'level1', label: 'Level 1', type: 'text' },
      { key: 'code1', label: 'Code 1', type: 'text', computed: true, width: 90 },
      { key: 'level2', label: 'Level 2', type: 'text' },
      { key: 'code2', label: 'Code 2', type: 'text', computed: true, width: 90 },
      { key: 'level3', label: 'Account', type: 'text' },
      { key: 'code3', label: 'Code 3', type: 'text', computed: true, width: 90 },
    ],
    sortable: ['level1', 'level2', 'level3', 'code3'],
    defaultSort: { key: 'code3', dir: 'asc' },
  },

  Entries: {
    label: 'Assets & Liabilities',
    columns: [
      // The chart of accounts has an order of its own, and the code carries
      // it, so the column sorts on that rather than on the name.
      {
        key: 'account',
        label: 'Account',
        type: 'select',
        optionsFrom: 'Accounts.level3',
        sortBy: { table: 'Accounts', on: 'level3', take: 'code3' },
        // Rows under one account read alphabetically.
        thenBy: 'item',
      },
      { key: 'item', label: 'Item Description', type: 'text', width: 280 },
      { key: 'currency', label: 'Ccy', type: 'select', options: ['EGP', 'USD', 'EUR'], width: 76 },
      { key: 'fx_amount', label: 'Amount', type: 'number', whole: true, width: 130, derived: true, hint: "In the row's own currency. Filled in for you when the row is linked." },
      {
        key: 'link',
        label: 'Linked to',
        type: 'select',
        options: [
          { value: '', label: '— none —' },
          { value: 'deposits_egp', label: 'EGP deposits total' },
          { value: 'deposits_usd', label: 'USD deposits total' },
          { value: 'furniture', label: 'Devices total' },
          { value: 'debts', label: 'Debts total' },
        ],
      },
      { key: 'remarks', label: 'Remarks', type: 'text' },
      { key: 'amount', label: 'Amount (EGP)', type: 'money', computed: true, whole: true, width: 150 },
    ],
    sortable: ['account', 'currency', 'fx_amount', 'amount'],
    defaultSort: { key: 'account', dir: 'asc' },
    // What is owned less what is owed.
    totals: { amount: 'net' },
    net: {
      table: 'Accounts',
      on: 'account',
      key: 'level3',
      level: 'level1',
      negative: ['Liabilities'],
    },
    filters: true,
    quickFilters: {
      table: 'Accounts',
      on: 'account',
      key: 'level3',
      levels: [
        { key: 'level1', label: 'Level 1' },
        { key: 'level2', label: 'Level 2' },
        { key: 'level3', label: 'Level 3' },
      ],
    },
  },

  Capital: {
    label: 'Capital',
    columns: [
      { key: 'item', label: 'Item', type: 'text' },
      { key: 'amount', label: 'Amount', type: 'money', whole: true },
    ],
    totals: { amount: 'sum' },
  },

  Expenses: {
    label: 'Monthly Expenses',
    columns: [
      { key: 'item', label: 'Expense', type: 'text' },
      {
        key: 'link',
        label: 'Linked to',
        type: 'select',
        options: [
          { value: '', label: '— none —' },
          { value: 'annual_fees', label: 'Annual fees ÷ 12' },
          { value: 'bills', label: 'Bills total' },
          { value: 'fuel', label: 'Fuel cost' },
        ],
      },
      // Stored, but overwritten by compute.js when `link` is set.
      { key: 'amount', label: 'Amount', type: 'money', derived: true },
      { key: 'share', label: '%', type: 'percent', computed: true },
    ],
    sortable: ['amount'],
    defaultSort: { key: 'amount', dir: 'desc' },
    totals: { amount: 'sum' },
  },

  Bills: {
    label: 'Monthly Bills',
    columns: [
      { key: 'item', label: 'Bill', type: 'text', width: 135 },
      // No fixed width: Remarks takes whatever room is left, so the table is
      // never wider than Monthly Expenses above it.
      { key: 'remarks', label: 'Remarks', type: 'text' },
      { key: 'amount', label: 'Amount', type: 'money', width: 270 },
    ],
    sortable: ['amount'],
    defaultSort: { key: 'amount', dir: 'desc' },
    totals: { amount: 'sum' },
  },

  AnnualFees: {
    label: 'Annual Fees',
    columns: [
      { key: 'item', label: 'Fee', type: 'text' },
      { key: 'amount', label: 'Amount', type: 'money' },
      { key: 'frequency', label: 'Frequency', type: 'int', width: 110, hint: 'Times a year' },
      { key: 'total_amount', label: 'Total Amount', type: 'money', computed: true, width: 140 },
    ],
    sortable: ['amount', 'total_amount'],
    defaultSort: { key: 'total_amount', dir: 'desc' },
    // Only the yearly cost is worth adding up; one payment each is not.
    totals: { total_amount: 'sum' },
  },

  DepositsEGP: {
    label: 'EGP Deposits',
    rowEditor: true,
    columns: [
      { key: 'bank', label: 'Bank', type: 'text', width: 100 },
      { key: 'serial', label: 'Serial', type: 'text', width: 200 },
      { key: 'rate', label: 'Rate', type: 'percent', width: 90 },
      { key: 'tenor', label: 'Tenor', type: 'int', width: 80 },
      { key: 'start', label: 'Start', type: 'date', width: 140 },
      { key: 'end', label: 'End', type: 'date', computed: true, width: 120 },
      { key: 'status', label: 'Status', type: 'text', computed: true, width: 100 },
      { key: 'amount', label: 'Amount', type: 'money', whole: true, width: 130 },
      { key: 'monthly', label: 'Monthly', type: 'money', computed: true, whole: true, width: 120 },
      { key: 'day', label: 'Day', type: 'int', computed: true, width: 70 },
    ],
    countInTotal: true,
    sortable: ['rate', 'tenor', 'start', 'end', 'amount', 'monthly', 'day'],
    // The deposit maturing next is the one worth looking at first.
    defaultSort: { key: 'end', dir: 'asc' },
    totals: { amount: 'sum', monthly: 'sum', rate: 'wavg:amount' },
  },

  DepositsUSD: {
    label: 'USD Deposits',
    rowEditor: true,
    columns: [
      { key: 'bank', label: 'Holder', type: 'text', width: 100 },
      { key: 'serial', label: 'Serial', type: 'text', width: 200 },
      { key: 'rate', label: 'Rate', type: 'percent', width: 90 },
      { key: 'tenor', label: 'Tenor', type: 'int', width: 80 },
      { key: 'start', label: 'Start', type: 'date', width: 140 },
      { key: 'end', label: 'End', type: 'date', computed: true, width: 120 },
      { key: 'status', label: 'Status', type: 'text', computed: true, width: 100 },
      { key: 'amount', label: 'Amount (USD)', type: 'money', whole: true, width: 130 },
      { key: 'monthly', label: 'Monthly (USD)', type: 'money', computed: true, whole: true, width: 140 },
      { key: 'day', label: 'Day', type: 'int', computed: true, width: 70 },
    ],
    countInTotal: true,
    sortable: ['rate', 'tenor', 'start', 'end', 'amount', 'monthly', 'day'],
    // The deposit maturing next is the one worth looking at first.
    defaultSort: { key: 'end', dir: 'asc' },
    totals: { amount: 'sum', monthly: 'sum', rate: 'wavg:amount' },
  },

  CashFlow: {
    label: 'Cash Flow Projection',
    columns: [
      { key: 'year', label: 'Year', type: 'text', width: 72 },
      { key: 'deposits', label: 'Deposits', type: 'money', whole: true, derived: true, width: 92 },
      { key: 'rate', label: 'INT. RATE', type: 'percent', width: 66 },
      { key: 'interest', label: 'Interest', type: 'money', computed: true, whole: true, width: 80 },
      { key: 'salary', label: 'Salary', type: 'money', whole: true, width: 82 },
      { key: 'other_income', label: 'Other', type: 'money', whole: true, width: 76 },
      { key: 'earnings', label: 'Earnings', type: 'money', computed: true, whole: true, width: 80 },
      { key: 'inf_rate', label: 'Inf. Rate', type: 'percent', width: 66 },
      // The first year is typed in; later years grow from the one before.
      { key: 'expenses', label: 'Expenses', type: 'money', whole: true, derived: true, width: 82 },
      { key: 'saving', label: 'Saving', type: 'money', computed: true, whole: true, width: 80 },
      { key: 'yearly_saving', label: 'Yearly Saving', type: 'money', computed: true, whole: true, width: 92 },
      { key: 'added_deposits', label: 'Added Deposits', type: 'money', whole: true, width: 92 },
      { key: 'to_be_invested', label: 'To Be Invested', type: 'money', whole: true, width: 88 },
      { key: 'spending', label: 'Spending', type: 'money', computed: true, whole: true, width: 86 },
      // What everything invested up to and including this year returns.
      { key: 'profit_rate', label: 'Profit %', type: 'percent', fixedPercent: 2, width: 78 },
      { key: 'dividends_spending', label: 'Dividends', type: 'money', computed: true, whole: true, width: 90 },
    ],
    countInTotal: true,
    totals: {
      yearly_saving: 'sum',
      added_deposits: 'sum',
      to_be_invested: 'sum',
      dividends_spending: 'sum',
      spending: 'sum',
    },
  },

  Horizon: {
    label: 'Long-term Outlook',
    columns: [
      { key: 'item', label: 'Item', type: 'text', width: 260 },
      // Deposits and Invested are read off the projection and earn at their
      // own rate; any other line is a monthly figure typed in on its own.
      { key: 'value', label: 'Value', type: 'money', whole: true, derived: true, width: 150 },
      { key: 'rate', label: 'Rate', type: 'percent', width: 90, derived: true },
      { key: 'income', label: 'Monthly Income', type: 'money', whole: true, derived: true, width: 150 },
      { key: 'remarks', label: 'Remarks', type: 'text', width: 200 },
    ],
    totals: { value: 'sum', income: 'sum' },
  },

  YunisParams: {
    label: 'Plan Parameters',
    keyed: true,
    // Worked out from the projection; the rest are typed in.
    derivedKeys: ['years', 'current_ex_rate', 'expected_ex_rate', 'maturity_value_usd', 'maturity_value_egp'],
    // How each worked-out value is written out.
    formatKeys: {
      annual_devaluation_rate: 'percent',
      current_ex_rate: 'fixed3',
      expected_ex_rate: 'fixed3',
      maturity_value_usd: 'whole',
      maturity_value_egp: 'whole',
    },
    columns: [
      { key: 'key', label: 'Key', type: 'text', readOnly: true },
      { key: 'label', label: 'Parameter', type: 'text', readOnly: true },
      { key: 'value', label: 'Value', type: 'number' },
      { key: 'unit', label: 'Unit', type: 'text', readOnly: true },
    ],
  },

  YunisProjection: {
    label: 'Savings Projection',
    columns: [
      { key: 'tenor', label: 'Tenor', type: 'int', width: 80 },
      // Both start from a fixed point and then follow the tenor of the line
      // above, so neither is ever typed in.
      { key: 'age', label: 'Age', type: 'int', width: 80, derived: true },
      { key: 'date', label: 'Date', type: 'date', width: 140, derived: true },
      { key: 'usd_value', label: 'USD Value', type: 'money', computed: true, whole: true, width: 120 },
      { key: 'int_rate', label: 'INT. Rate', type: 'percent', fixedPercent: 2, width: 100 },
      { key: 'monthly_interest', label: 'Monthly Interest', type: 'money', computed: true, whole: true, width: 140 },
      { key: 'yearly_interest', label: 'Yearly Interest', type: 'money', computed: true, whole: true, width: 130 },
      { key: 'interest_tenor', label: 'Interest / Tenor', type: 'money', computed: true, whole: true, width: 140 },
      { key: 'saving_tenor', label: 'Saving / Tenor', type: 'money', whole: true, width: 130 },
    ],
    totals: { tenor: 'sum' },
  },

  Debts: {
    label: 'Debts',
    // Rows keep the order they are put in, and arrows on each row move them.
    movable: true,
    // Click Amount to sort; a third click goes back to the arrows' order.
    sortable: ['amount'],
    columns: [
      { key: 'description', label: 'Description', type: 'text' },
      { key: 'amount', label: 'Amount', type: 'money' },
      { key: 'remarks', label: 'Remarks', type: 'text' },
    ],
    totals: { amount: 'sum' },
  },

  Distances: {
    label: 'Routes',
    columns: [
      { key: 'from', label: 'From', type: 'text' },
      { key: 'to', label: 'To', type: 'text' },
      { key: 'remarks', label: 'Remarks', type: 'text' },
      { key: 'distance_km', label: 'Distance (KM)', type: 'number' },
      { key: 'round_km', label: 'Round KM', type: 'number', computed: true },
    ],
    totals: { distance_km: 'sum' },
  },

  DrivingMonthly: {
    label: 'Yearly Driving',
    columns: [
      { key: 'item', label: 'Purpose', type: 'text' },
      { key: 'frequency', label: 'Frequency', type: 'number', width: 110, hint: 'Times per year' },
      { key: 'km', label: 'Distance KM', type: 'number', width: 110, hint: 'One way' },
      { key: 'round_km', label: 'Round KM', type: 'number', width: 110, computed: true },
      { key: 'distance_km', label: 'KM / Year', type: 'number', computed: true },
    ],
    totals: { distance_km: 'sum' },
    // An extra line under the total, read from the derived figures.
    footRows: [{ label: 'Monthly average', derived: 'kmPerMonth', key: 'distance_km', format: 'int' }],
  },

  // Account 123, which the chart of accounts calls Devices. The sheet and
  // the link value keep their old names so the stored rows still match.
  Furniture: {
    label: 'Devices',
    movable: true,
    sortable: ['price', 'amount'],
    columns: [
      { key: 'item', label: 'Item', type: 'text' },
      { key: 'count', label: 'Count', type: 'int', width: 80 },
      { key: 'price', label: 'Price', type: 'money' },
      { key: 'amount', label: 'Amount', type: 'money', computed: true },
    ],
    totals: { amount: 'sum' },
  },

  Macro: {
    label: 'Egypt 2014 vs 2026',
    columns: [
      { key: 'metric', label: 'Metric', type: 'text', width: 330 },
      { key: 'y2014', label: 'Year 2014', type: 'number', width: 100 },
      { key: 'y2026', label: 'Year 2026', type: 'number', width: 100 },
      // (2026 - 2014) / 2014, so -12% is a fall and +250% is three and a half times.
      { key: 'multiplier', label: 'Change %', type: 'percent', signed: true, computed: true, width: 110 },
      // No width: Remarks takes whatever room the other columns leave.
      { key: 'remarks', label: 'Remarks', type: 'text' },
    ],
  },
};

/**
 * Balance sheet layout. Each line sums Entries rows whose `account` matches.
 * The grouping intentionally follows the original Balance Sheet rather than the
 * chart of accounts — deposits and investments are presented as current assets.
 */

/** Page tabs. The first one is the landing page, opened on every sign-in. */
const tabs = [
  { id: 'prices', label: 'Live Prices', view: 'prices', tables: [] },
  { id: 'balance-sheet', label: 'Balance Sheet', view: 'balance', tables: ['Capital'] },
  { id: 'assets-liabilities', label: 'Assets & Liabilities', tables: ['Entries', 'Accounts'] },
  { id: 'expenses', label: 'Expenses', tables: ['Expenses', 'Bills', 'AnnualFees'] },
  { id: 'deposits', label: 'Deposits', summary: 'deposits', tables: ['DepositsEGP', 'DepositsUSD'] },
  { id: 'cash-flow', label: 'Cash Flow', tables: ['CashFlow', 'Horizon'] },
  { id: 'yunis-saving', label: "Yunis's Saving", tables: ['YunisParams', 'YunisProjection'] },
  { id: 'debts', label: 'Debts', tables: ['Debts'] },
  { id: 'distances', label: 'Distances', tables: ['DrivingMonthly', 'Distances'] },
  { id: 'devices', label: 'Devices', tables: ['Furniture'] },
  { id: 'macro', label: '2014-2026', tables: ['Macro'] },
  { id: 'settings', label: 'Settings', tables: ['Settings'] },
];

// --- lib/sheet.js ---
/** Dates are stored as ISO day strings so there is no timezone drift. */
function cellToValue(v, type) {
  if (v === undefined || v === null || v === '') return null;
  if (type === 'date') {
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === 'number') {
      const d = XLSX.SSF.parse_date_code(v);
      if (!d) return null;
      return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
    }
    return String(v).slice(0, 10);
  }
  if (type === 'number' || type === 'money' || type === 'percent' || type === 'int') {
    const n = typeof v === 'number' ? v : Number(String(v).replace(/[,\s]/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  return String(v);
}

function sheetToRows(ws, def) {
  if (!ws) return [];
  const raw = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: false });
  if (!raw.length) return [];
  const header = raw[0].map((h) => (h === null ? '' : String(h).trim()));
  const index = {};
  header.forEach((h, i) => { index[h] = i; });

  return raw.slice(1).map((r) => {
    const row = {};
    for (const col of def.columns) {
      if (col.computed) continue;
      const i = index[col.key];
      row[col.key] = i === undefined ? null : cellToValue(r[i], col.type);
    }
    return row;
  }).filter((row) => def.columns.some((c) => !c.computed && row[c.key] !== null && row[c.key] !== ''));
}

function rowsToSheet(rows, def) {
  const cols = def.columns.filter((c) => !c.computed);
  const header = cols.map((c) => c.key);
  const body = rows.map((row) => cols.map((c) => {
    const v = row[c.key];
    return v === undefined ? null : v;
  }));
  return XLSX.utils.aoa_to_sheet([header, ...body]);
}

// --- lib/rows.js ---
/** Coerce an incoming value to the column's storage type. */
function coerce(col, value) {
  if (value === null || value === undefined || value === '') {
    return col.type === 'text' || col.type === 'select' ? '' : null;
  }
  switch (col.type) {
    case 'number':
    case 'money':
    case 'percent': {
      const n = Number(value);
      if (!Number.isFinite(n)) throw new Error(`"${col.label}" must be a number`);
      return n;
    }
    case 'int': {
      const n = Number(value);
      if (!Number.isFinite(n)) throw new Error(`"${col.label}" must be a number`);
      return Math.round(n);
    }
    case 'date': {
      const s = String(value).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`"${col.label}" must be a date`);
      return s;
    }
    default:
      return String(value);
  }
}

/** Build a storable row from untrusted input, leaving computed columns alone. */
function sanitise(def, input, base = {}) {
  const row = { ...base };
  for (const col of def.columns) {
    if (col.computed || col.readOnly) continue;
    if (!(col.key in input)) continue;
    row[col.key] = coerce(col, input[col.key]);
  }
  for (const col of def.columns) {
    if (col.computed) continue;
    if (!(col.key in row)) row[col.key] = col.type === 'text' || col.type === 'select' ? '' : null;
  }
  return row;
}

// --- lib/compute.js ---
// Tracking began here. It is a fact about the past, not something to set.
const TRACKING_START = '2019-04-01';

// Where Yunis's plan starts: the opening deposit, and the date and age of
// the first line. Every line after these follows from the tenors.
const YUNIS_DEPOSIT = 7000;
const YUNIS_START_DATE = '2024-01-01';
const YUNIS_START_AGE = 3;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);
const sum = (rows, key) => rows.reduce((t, r) => t + num(r[key]), 0);
const ceilTo = (v, step) => Math.ceil(v / step) * step;
const floorTo = (v, step) => Math.floor(v / step) * step;

// The chart of accounts codes itself: a side gives the first digit, a term
// the second, and each account is numbered in turn under its heading.
const SIDE_DIGITS = { assets: '1', liabilities: '2' };
const TERM_DIGITS = { current: '1', noncurrent: '2' };

/** 'Non-Current', 'non current' and 'noncurrent' are one heading. */
const heading = (v) => String(v ?? '').toLowerCase().replace(/[^a-z]/g, '');

/**
 * A digit per heading: the ones named above keep their number, and any
 * other is given the next free one as it first appears, so a chart that
 * grows a third side still codes.
 */
function digitFor(known) {
  const extra = new Map();
  let next = 3;
  return (value) => {
    const key = heading(value);
    if (!key) return '';
    if (known[key]) return known[key];
    if (!extra.has(key)) { extra.set(key, String(next)); next += 1; }
    return extra.get(key);
  };
}

function codeChart(rows) {
  const side = digitFor(SIDE_DIGITS);
  const term = digitFor(TERM_DIGITS);
  const counted = {};

  for (const r of rows || []) {
    const one = side(r.level1);
    const two = term(r.level2);
    r.code1 = one;
    r.code2 = one && two ? one + two : '';
    if (!r.code2) { r.code3 = ''; continue; }
    counted[r.code2] = (counted[r.code2] || 0) + 1;
    r.code3 = r.code2 + counted[r.code2];
  }
}

function settingsMap(rows) {
  const m = {};
  for (const r of rows || []) if (r.key) m[r.key] = num(r.value);
  return m;
}

/** Same day of the month, n years on; 29 February falls back to the 28th. */
function addYears(iso, years) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  const n = Math.round(num(years));
  if (!m || !n) return null;

  const year = Number(m[1]) + n;
  const month = Number(m[2]);
  const lastOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(Number(m[3]), lastOfMonth);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function dayOfMonth(iso) {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
  return m ? Number(m[3]) : null;
}

/**
 * Derives every calculated value from the stored inputs.
 *
 * Order matters: deposits feed the ledger entries, the ledger feeds the balance
 * sheet, and bills/fees/fuel feed the monthly expense lines.
 */
function compute(db, rates) {
  codeChart(db.Accounts);

  const s = settingsMap(db.Settings);
  const today = new Date().toISOString().slice(0, 10);

  // A rate typed into Settings wins outright: it is there for the hours when
  // the feed is behind or a different rate is wanted. Blank
  // falls through to the feed, which is the normal case.
  const live = rates && Number.isFinite(rates.usd) && Number.isFinite(rates.eur) ? rates : null;
  const overridden = Boolean(s.usd_rate_override && s.eur_rate_override);
  const usdRate = overridden ? s.usd_rate_override : (live ? live.usd : 0);
  const eurRate = overridden ? s.eur_rate_override : (live ? live.eur : 0);

  const rateDate = overridden ? today : (live ? live.rateDate || null : null);
  const rateAgeDays = rateDate
    ? Math.round((Date.parse(today) - Date.parse(rateDate)) / 86_400_000)
    : null;

  // --- Deposits -----------------------------------------------------------
  for (const name of ['DepositsEGP', 'DepositsUSD']) {
    for (const r of db[name] || []) {
      r.monthly = (num(r.amount) * num(r.rate)) / 12;
      r.day = dayOfMonth(r.start);
      r.end = addYears(r.start, r.tenor);
      r.status = r.end ? (r.end >= today ? 'Running' : 'Matured') : '';
    }
  }
  const egpDeposits = sum(db.DepositsEGP, 'amount');
  const usdDeposits = sum(db.DepositsUSD, 'amount');

  const depositRows = [...(db.DepositsEGP || []), ...(db.DepositsUSD || [])];

  // Interest lands on the day of the month a deposit started, so what matters
  // is the schedule. The two currencies stay apart: they are not comparable
  // amounts, and converting one would hide what actually arrives.
  const byDay = new Map();
  for (const [table, currency] of [[db.DepositsEGP, 'egp'], [db.DepositsUSD, 'usd']]) {
    for (const r of table || []) {
      if (!Number.isFinite(r.day)) continue;
      if (!byDay.has(r.day)) byDay.set(r.day, { day: r.day, egp: 0, usd: 0, count: 0, deposits: [] });
      const row = byDay.get(r.day);
      row[currency] += num(r.monthly);
      row.count += 1;
      row.deposits.push({ bank: r.bank || '', amount: num(r.amount), currency: currency.toUpperCase(), rate: r.rate, end: r.end || '' });
    }
  }

  const depositSummary = {
    // Each day lists its deposits, bank by bank, biggest first within a bank.
    schedule: [...byDay.values()].sort((a, b) => a.day - b.day).map((r) => ({
      ...r,
      deposits: r.deposits.sort((a, b) => a.bank.localeCompare(b.bank) || b.amount - a.amount),
    })),
    egp: sum(db.DepositsEGP, 'monthly'),
    usd: sum(db.DepositsUSD, 'monthly'),
    count: depositRows.length,
    banks: new Set(depositRows.map((r) => r.bank).filter(Boolean)).size,
    // A deposit with no start date has no day to land on.
    undated: depositRows.filter((r) => !Number.isFinite(r.day)).length,
  };

  // --- Devices and debts ---------------------------------------------------
  // Totalled before the ledger, because a ledger entry can link to them.
  for (const r of db.Furniture || []) r.amount = num(r.count) * num(r.price);
  const furnitureTotal = sum(db.Furniture, 'amount');
  const debtsTotal = sum(db.Debts, 'amount');

  // --- Ledger entries -----------------------------------------------------
  for (const r of db.Entries || []) {
    if (r.link === 'deposits_egp') r.amount = egpDeposits;
    else if (r.link === 'deposits_usd') r.amount = usdDeposits * usdRate;
    else if (r.link === 'furniture') r.amount = furnitureTotal;
    else if (r.link === 'debts') r.amount = debtsTotal;
    else if (r.currency === 'USD') r.amount = num(r.fx_amount) * usdRate;
    else if (r.currency === 'EUR') r.amount = num(r.fx_amount) * eurRate;
    // An EGP row is already in pounds, so the two columns agree.
    else r.amount = num(r.fx_amount);
  }

  // --- Driving / fuel -----------------------------------------------------
  for (const r of db.DrivingMonthly || []) {
    r.round_km = num(r.km) * 2;
    r.distance_km = r.round_km * num(r.frequency);
  }
  const kmPerYear = sum(db.DrivingMonthly, 'distance_km');
  const kmPerMonth = kmPerYear / 12;

  // Fuel use is litres per 100 km, so the distance is scaled to match it.
  const fuelCost = (kmPerMonth / 100) * (s.litres_per_100km || 0) * (s.egp_per_litre || 0);

  // --- Expense roll-ups ---------------------------------------------------
  const billsTotal = sum(db.Bills, 'amount');
  // A fee paid more than once a year costs its amount each time.
  for (const r of db.AnnualFees || []) {
    // A blank frequency means once, so a new row counts before it is filled in.
    r.total_amount = num(r.amount) * (num(r.frequency) || 1);
  }
  const annualFeesTotal = sum(db.AnnualFees, 'total_amount');
  for (const r of db.Expenses || []) {
    if (r.link === 'annual_fees') r.amount = annualFeesTotal / 12;
    else if (r.link === 'bills') r.amount = billsTotal;
    else if (r.link === 'fuel') r.amount = ceilTo(fuelCost, 100);
  }
  const expensesTotal = sum(db.Expenses, 'amount');
  for (const r of db.Expenses || []) {
    r.share = expensesTotal ? num(r.amount) / expensesTotal : 0;
  }

  // --- Yunis's saving plan ------------------------------------------------
  // The first line is fixed; each one after starts from the line above it,
  // moving on by that line's tenor and by what it saved and earned.
  const plan = settingsMap(db.YunisParams);
  let previousLine = null;
  for (const r of db.YunisProjection || []) {
    if (previousLine) {
      // Both step on by the tenor of the line above, so they stay in step.
      r.age = num(previousLine.age) + num(previousLine.tenor);
      r.date = addYears(previousLine.date, previousLine.tenor) || previousLine.date;
      r.usd_value = num(previousLine.usd_value)
        + num(previousLine.saving_tenor)
        + num(previousLine.interest_tenor);
    } else {
      r.age = YUNIS_START_AGE;
      r.date = YUNIS_START_DATE;
      r.usd_value = YUNIS_DEPOSIT;
    }

    r.monthly_interest = (num(r.usd_value) * num(r.int_rate)) / 12;
    r.yearly_interest = num(r.usd_value) * num(r.int_rate);
    r.interest_tenor = num(r.usd_value) * num(r.int_rate) * num(r.tenor);
    previousLine = r;
  }

  const planYears = sum(db.YunisProjection, 'tenor');
  const expectedRate = usdRate * (1 + (plan.annual_devaluation_rate || 0)) ** planYears;
  const lastLine = (db.YunisProjection || [])[(db.YunisProjection || []).length - 1];
  const maturityUsd = lastLine
    ? num(lastLine.usd_value) + num(lastLine.interest_tenor) + num(lastLine.saving_tenor)
    : 0;

  const planResults = {
    years: planYears,
    current_ex_rate: usdRate,
    expected_ex_rate: expectedRate,
    maturity_value_usd: maturityUsd,
    maturity_value_egp: maturityUsd * expectedRate,
  };
  for (const r of db.YunisParams || []) {
    if (r.key in planResults) r.value = planResults[r.key];
  }

  // --- Simple per-row derivations ----------------------------------------
  for (const r of db.Distances || []) r.round_km = num(r.distance_km) * 2;


  for (const r of db.Macro || []) {
    const a = num(r.y2014);
    r.multiplier = a ? (num(r.y2026) - a) / a : null;
  }

  // Only the first year is typed in. Deposits roll forward by what was added
  // the year before, and expenses grow by that year's inflation rate.
  let previous = null;
  let invested = 0;
  for (const r of db.CashFlow || []) {
    if (previous) {
      r.deposits = num(previous.deposits) + num(previous.added_deposits);
      r.expenses = Math.round((num(previous.expenses) * (1 + num(r.inf_rate))) / 1000) * 1000;
    }

    // Interest is taken to the thousand below, not to the pound.
    r.interest = floorTo((num(r.deposits) * num(r.rate)) / 12, 1000);
    r.earnings = num(r.interest) + num(r.salary) + num(r.other_income);
    r.saving = r.earnings - num(r.expenses);
    r.yearly_saving = r.saving * 12;
    r.spending = r.yearly_saving - num(r.added_deposits) - num(r.to_be_invested);

    // Everything put aside so far earns this year's rate of profit.
    invested += num(r.to_be_invested);
    r.dividends_spending = invested * num(r.profit_rate);
    previous = r;
  }

  // What comes in each month: this year's salary from the projection, plus
  // the interest the deposits actually pay.
  const thisYear = String(new Date().getFullYear());
  const yearRow = (db.CashFlow || []).find((r) => String(r.year || '').endsWith(thisYear));
  const monthlySalary = yearRow ? num(yearRow.salary) : 0;
  const depositInterest = depositSummary.egp + depositSummary.usd * usdRate;
  const monthlyEarnings = monthlySalary + depositInterest;

  // The outlook picks up where the projection leaves off.
  const lastYear = (db.CashFlow || [])[(db.CashFlow || []).length - 1];
  const outlook = {
    Deposits: lastYear ? num(lastYear.deposits) + num(lastYear.added_deposits) : 0,
    Invested: sum(db.CashFlow, 'to_be_invested'),
  };
  for (const r of db.Horizon || []) {
    if (r.item in outlook) {
      r.value = outlook[r.item];
      r.income = (num(r.value) * num(r.rate)) / 12;
    } else {
      // An income line with no capital behind it: the figure is typed in.
      r.value = null;
      r.rate = null;
    }
  }

  // --- Balance sheet ------------------------------------------------------
  const byAccount = {};
  for (const r of db.Entries || []) {
    byAccount[r.account] = (byAccount[r.account] || 0) + num(r.amount);
  }

  // The balance sheet is the chart of accounts with the ledger against it:
  // a group per level-2 heading, the accounts in code order. Rename, move
  // or add an account in the chart and it shows up here on its own.
  const chart = [...(db.Accounts || [])].sort((a, b) => String(a.code3 ?? '')
    .localeCompare(String(b.code3 ?? ''), undefined, { numeric: true }));

  const buildSide = (side) => {
    const groups = [];
    for (const a of chart.filter((r) => r.level1 === side && r.level3)) {
      const section = [a.level2, a.level1].filter(Boolean).join(' ');
      let g = groups.find((x) => x.section === section);
      if (!g) groups.push((g = { section, total: 0, lines: [] }));
      g.lines.push({ label: a.level3, amount: byAccount[a.level3] || 0 });
    }
    for (const g of groups) g.total = g.lines.reduce((t, l) => t + l.amount, 0);
    return groups;
  };

  const assets = buildSide('Assets');
  const liabilities = buildSide('Liabilities');

  // An entry filed under an account the chart does not list would other-
  // wise vanish from here while still counting in the ledger total.
  const filed = new Set(chart.map((r) => r.level3));
  const stray = Object.keys(byAccount)
    .filter((name) => name && !filed.has(name))
    .map((name) => ({ label: name, amount: byAccount[name] }));
  if (stray.length) {
    assets.push({ section: 'Not in the chart of accounts', total: stray.reduce((t, l) => t + l.amount, 0), lines: stray });
  }
  const assetsTotal = assets.reduce((t, g) => t + g.total, 0);
  const liabilitiesTotal = liabilities.reduce((t, g) => t + g.total, 0);
  const capitalTotal = sum(db.Capital, 'amount');

  const equity = assetsTotal - liabilitiesTotal;
  const profit = equity - capitalTotal;
  const years = (Date.now() - Date.parse(TRACKING_START)) / (365 * 24 * 3600 * 1000);
  const overYears = capitalTotal ? profit / capitalTotal : 0;

  return {
    balance: {
      asOf: new Date().toISOString().slice(0, 10),
      assets,
      liabilities,
      capital: (db.Capital || []).map((r) => ({ label: r.item, amount: num(r.amount) })),
      totals: { assets: assetsTotal, liabilities: liabilitiesTotal, capital: capitalTotal },
      summary: {
        capitalPaid: capitalTotal,
        equity,
        profit,
        overYears,
        years,
        // Compounded annual rate: the yearly return that grows capital to equity over the years tracked.
        averagePerYear: years && 1 + overYears > 0 ? Math.pow(1 + overYears, 1 / years) - 1 : 0,
      },
    },
    derived: {
      egpDeposits,
      usdDeposits,
      furnitureTotal,
      debtsTotal,
      usdDepositsEgp: usdDeposits * usdRate,
      monthlySalary,
      depositInterest,
      monthlyEarnings,
      kmPerYear,
      kmPerMonth,
      fuelCost,
      deposits: depositSummary,
      billsTotal,
      annualFeesTotal,
      expensesTotal,
      usdRate,
      eurRate,
      rateIsLive: overridden || Boolean(live),
      rateOverridden: overridden,
      rateFetched: live ? live.fetched : null,
      rateDate,
      rateAgeDays,
      rateAttribution: overridden ? null : (live ? live.attribution || null : null),
    },
  };
}

/**
 * A column where some rows count against the rest: a liability is owed,
 * not owned, so it comes off the total rather than adding to it. Which
 * side a row falls on is read from the chart of accounts.
 */
function netTotal(spec, rows, chart, key) {
  const side = new Map((chart || []).map((r) => [r[spec.key], r[spec.level]]));
  return rows.reduce((t, r) => {
    const owed = spec.negative.includes(side.get(r[spec.on]));
    return t + (owed ? -1 : 1) * num(r[key]);
  }, 0);
}

/** Column totals for a table, following the `totals` spec in the schema. */
function tableTotals(name, rows, db) {
  const def = tables[name];
  if (!def || !def.totals) return null;
  const out = {};
  for (const [key, how] of Object.entries(def.totals)) {
    if (how === 'sum') {
      out[key] = sum(rows, key);
    } else if (how === 'net') {
      out[key] = netTotal(def.net, rows, (db || {})[def.net.table], key);
    } else if (how.startsWith('wavg:')) {
      const weightKey = how.slice(5);
      const w = sum(rows, weightKey);
      out[key] = w ? rows.reduce((t, r) => t + num(r[key]) * num(r[weightKey]), 0) / w : 0;
    }
  }
  return out;
}

// --- static/api.js ---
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

})();
