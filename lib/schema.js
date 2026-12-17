'use strict';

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

module.exports = { tables, tabs };
