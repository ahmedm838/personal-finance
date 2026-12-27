'use strict';

let state = null;
let activeTab = null;
const filters = {};
const sorts = {};
const quick = {};
// The order each table was last drawn in, so a row does not move under
// the cursor while its own edits are still unsaved.
const held = {};

const $ = (sel) => document.querySelector(sel);
const el = (tag, props = {}, kids = []) => {
  const n = Object.assign(document.createElement(tag), props);
  for (const k of [].concat(kids)) n.append(k);
  return n;
};

// --- Formatting -------------------------------------------------------------

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** 2026-11-01 reads as 01-11-2026; anything else is left alone. */
const asDate = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ''));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : String(v ?? '');
};

const fmt = {
  money: (v) => (isNum(v) ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : ''),
  number: (v) => (isNum(v) ? v.toLocaleString('en-US', { maximumFractionDigits: 3 }) : ''),
  int: (v) => (isNum(v) ? String(Math.round(v)) : ''),
  percent: (v) => (isNum(v) ? `${(v * 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%` : ''),
  date: (v) => asDate(v),
  text: (v) => (v === null || v === undefined ? '' : String(v)),
};

const display = (col, v) => {
  if (col.whole) return whole(v);
  if (col.fixedPercent !== undefined) return isNum(v) ? `${(v * 100).toFixed(col.fixedPercent)}%` : '';
  const text = (fmt[col.type] || fmt.text)(v);
  // A change reads as a rise or a fall, so a rise carries its plus sign.
  return col.signed && isNum(v) && v > 0 ? `+${text}` : text;
};
const whole = (v) => (isNum(v) ? Math.round(v).toLocaleString('en-US') : '');
const wholePercent = (v) => (isNum(v) ? `${Math.round(v * 100).toLocaleString('en-US')}%` : '');

const card = (k, v, cls = '') => el('div', { className: 'card' }, [
  el('div', { className: 'k', textContent: k }),
  el('div', { className: `v ${cls}`, textContent: v }),
]);
const numeric = (col) => ['money', 'number', 'int', 'percent'].includes(col.type);

function toast(message, bad = false) {
  const t = $('#toast');
  t.textContent = message;
  t.className = `toast${bad ? ' bad' : ''}`;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, bad ? 5000 : 2200);
}

// --- API --------------------------------------------------------------------

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) { showLogin(); throw new Error('Signed out'); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json;
}

/** Every mutation returns the whole payload, so totals stay in step. */
/** The background repo write finished, so the save count may have moved. */
window.addEventListener('finance:sync', async () => {
  try {
    state = await api('GET', '/api/data');
    render();
  } catch {
    // A failed refresh leaves the screen as it was, which is still right.
  }
});

async function mutate(method, url, body, note) {
  try {
    state = await api(method, url, body);
    render();
    if (note) toast(note);
  } catch (e) {
    if (e.message !== 'Signed out') toast(e.message, true);
  }
}

// --- Cell editors -----------------------------------------------------------

/**
 * Number inputs show a formatted value at rest and the raw number while
 * focused, so a long figure stays readable without blocking editing.
 */
function numberInput(col, value, commit) {
  const input = el('input', {
    type: 'text',
    inputMode: 'decimal',
    className: 'num',
    value: display(col, value),
  });

  input.addEventListener('focus', () => {
    input.value = isNum(value) ? (col.type === 'percent' ? value * 100 : value) : '';
    input.select();
  });

  const apply = () => {
    const raw = input.value.trim().replace(/[,%\s]/g, '');
    if (raw === '') return commit(null);
    const n = Number(raw);
    if (!Number.isFinite(n)) { toast(`"${input.value}" is not a number`, true); input.value = display(col, value); return undefined; }
    return commit(col.type === 'percent' ? n / 100 : n);
  };

  input.addEventListener('blur', apply);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
    if (e.key === 'Escape') { input.value = display(col, value); input.blur(); }
  });
  return input;
}

function optionsFor(col) {
  if (col.options) {
    return col.options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
  }
  if (col.optionsFrom) {
    const [table, key] = col.optionsFrom.split('.');
    const seen = new Set();
    for (const r of state.data[table].rows) if (r[key]) seen.add(r[key]);
    return [...seen].map((v) => ({ value: v, label: v }));
  }
  return [];
}

function cellEditor(col, value, commit) {
  if (col.type === 'select') {
    const sel = el('select');
    const opts = optionsFor(col);
    if (!opts.some((o) => o.value === (value ?? ''))) opts.unshift({ value: value ?? '', label: value || '—' });
    for (const o of opts) sel.append(el('option', { value: o.value, textContent: o.label, selected: o.value === (value ?? '') }));
    sel.addEventListener('change', () => commit(sel.value));
    return sel;
  }
  if (col.type === 'date') {
    const input = el('input', { type: 'date', value: value || '' });
    // Committing on `change` fires the moment the date becomes valid, which
    // is part way through typing the year. The redraw that follows puts the
    // caret back on the first segment, so the year can never be finished.
    const apply = () => { if (input.value !== (value || '')) commit(input.value || null); };
    input.addEventListener('blur', apply);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
    return input;
  }
  if (numeric(col)) return numberInput(col, value, commit);

  const input = el('input', { type: 'text', value: value ?? '' });
  const apply = () => commit(input.value);
  input.addEventListener('blur', () => { if (input.value !== (value ?? '')) apply(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
    if (e.key === 'Escape') { input.value = value ?? ''; input.blur(); }
  });
  return input;
}

/** True when the value is calculated for this particular row. */
function isDerivedHere(tableName, col, row, index) {
  if (col.computed) return true;
  // The 2014-2026 table works out some figures itself; see MACRO_RULES.
  if (tableName === 'Macro') return Boolean(row.worked && row.worked.has(col.key));
  if (!col.derived) return false;
  // A linked row takes its figure from another tab, so there is nothing to
  // type in its own currency either.
  if (tableName === 'Entries' && col.key === 'fx_amount') return Boolean(row.link);
  if (tableName === 'Expenses' && col.key === 'amount') return Boolean(row.link);
  // The first year is the base the rest of the projection grows from.
  if (tableName === 'CashFlow' && (col.key === 'expenses' || col.key === 'deposits')) return index > 0;
  // The plan opens on a fixed date and age, so not even the first line is typed.
  if (tableName === 'YunisProjection' && (col.key === 'age' || col.key === 'date')) return true;
  if (tableName === 'Horizon') {
    const earns = row.item === 'Deposits' || row.item === 'Invested';
    // Value always comes from the projection. The two lines with capital
    // behind them earn their income from a rate; the rest are typed in.
    if (col.key === 'value') return true;
    if (col.key === 'rate') return !earns;
    if (col.key === 'income') return earns;
  }
  return false;
}

/**
 * A form for one whole row. Cell-by-cell editing stays the quick path; this
 * is for tables wide enough that picking out a single cell is fiddly, and it
 * sends one request instead of one per field.
 */
function openRowEditor(tableName, index) {
  const def = state.schema[tableName];
  const row = state.data[tableName].rows[index];
  const draft = {};

  const fields = def.columns
    .filter((col) => !col.computed && !col.readOnly && !isDerivedHere(tableName, col, row, index))
    .map((col) => el('label', { className: 'field' }, [
      el('span', { textContent: col.label }),
      cellEditor(col, row[col.key], (v) => { draft[col.key] = v; }),
    ]));

  const dlg = el('dialog', { className: 'row-editor' });
  const cancel = el('button', { className: 'btn ghost', textContent: 'Cancel', type: 'button' });
  const save = el('button', { className: 'btn primary', textContent: 'Save', type: 'button' });

  cancel.addEventListener('click', () => dlg.close());
  save.addEventListener('click', () => {
    dlg.close();
    if (Object.keys(draft).length) mutate('PATCH', `/api/${tableName}/rows/${index}`, draft, 'Row updated');
  });
  dlg.addEventListener('close', () => dlg.remove());

  dlg.append(
    el('h2', { textContent: `Edit ${def.label}` }),
    el('div', { className: 'fields' }, fields),
    el('div', { className: 'dialog-actions' }, [cancel, save]),
  );
  document.body.append(dlg);
  dlg.showModal();
}

// --- Table rendering --------------------------------------------------------

/**
 * Totals over whichever rows are on screen. The payload carries totals for
 * the whole table; once a filter hides rows, a total counting them is a lie.
 */
function totalsFor(def, rows) {
  if (!def.totals) return null;
  const column = (key) => rows.reduce((t, r) => t + (Number(r[key]) || 0), 0);

  const out = {};
  for (const [key, how] of Object.entries(def.totals)) {
    if (how === 'sum') {
      out[key] = column(key);
    } else if (how === 'net') {
      // A liability is owed, not owned, so it comes off the total.
      const spec = def.net;
      const chart = (state.data[spec.table] || { rows: [] }).rows;
      const side = new Map(chart.map((r) => [r[spec.key], r[spec.level]]));
      out[key] = rows.reduce((t, r) => {
        const owed = spec.negative.includes(side.get(r[spec.on]));
        return t + (owed ? -1 : 1) * (Number(r[key]) || 0);
      }, 0);
    } else if (how.startsWith('wavg:')) {
      const weight = how.slice(5);
      const total = column(weight);
      out[key] = total
        ? rows.reduce((t, r) => t + (Number(r[key]) || 0) * (Number(r[weight]) || 0), 0) / total
        : 0;
    }
  }
  return out;
}

/**
 * What a column sorts on: its own value, or one its value stands for in
 * another table, such as an account name and the code it is filed under.
 */
function sortValue(col) {
  if (!col.sortBy) return (row) => row[col.key];
  const { table, on, take } = col.sortBy;
  const rows = (state.data[table] || { rows: [] }).rows;
  const code = new Map(rows.map((r) => [r[on], r[take]]));
  return (row) => code.get(row[col.key]);
}

/**
 * Which values of the matched column still count, given what is picked in
 * the quick filters. Null means nothing is picked, so everything counts.
 */
function quickScope(def, chosen) {
  const qf = def.quickFilters;
  if (!qf) return null;
  const picked = qf.levels.filter((l) => chosen[l.key]);
  if (!picked.length) return null;

  const rows = (state.data[qf.table] || { rows: [] }).rows;
  const under = rows.filter((r) => picked.every((l) => r[l.key] === chosen[l.key]));
  return new Set(under.map((r) => r[qf.key]));
}

/** Dropdowns above the table, one per level, each narrowing the next. */
function quickFilterBar(name, def) {
  const qf = def.quickFilters;
  const chosen = quick[name] || {};
  const rows = (state.data[qf.table] || { rows: [] }).rows;

  const bar = el('div', { className: 'quick-filters' });
  qf.levels.forEach((level, i) => {
    // Each box offers only what the boxes before it still allow.
    const above = qf.levels.slice(0, i).filter((l) => chosen[l.key]);
    const pool = rows.filter((r) => above.every((l) => r[l.key] === chosen[l.key]));
    const options = [...new Set(pool.map((r) => r[level.key]).filter(Boolean))].sort();

    const select = el('select');
    select.append(el('option', { value: '', textContent: 'All' }));
    for (const o of options) select.append(el('option', { value: o, textContent: o }));
    select.value = chosen[level.key] || '';
    select.dataset.cell = `${name}:quick:${level.key}`;
    select.addEventListener('change', () => {
      const next = { ...chosen, [level.key]: select.value };
      // A narrower box cannot keep a choice its parent has ruled out.
      for (const deeper of qf.levels.slice(i + 1)) next[deeper.key] = '';
      quick[name] = next;
      render();
    });

    bar.append(el('label', { className: 'quick' }, [
      el('span', { textContent: level.label }),
      select,
    ]));
  });

  if (qf.levels.some((l) => chosen[l.key])) {
    const clear = el('button', { className: 'btn ghost', textContent: 'Clear', type: 'button' });
    clear.addEventListener('click', () => { delete quick[name]; render(); });
    bar.append(clear);
  }
  return bar;
}

/** A box under each heading that narrows the rows as you type. */
function filterRow(name, def) {
  const tr = el('tr', { className: 'filter-row' });
  for (const col of def.columns) {
    const input = el('input', { type: 'text', value: (filters[name] || {})[col.key] || '', placeholder: 'Filter' });
    input.setAttribute('aria-label', `Filter by ${col.label}`);
    input.dataset.cell = `${name}:filter:${col.key}`;
    input.addEventListener('input', () => {
      filters[name] = { ...(filters[name] || {}), [col.key]: input.value };
      render();
    });
    tr.append(el('th', {}, input));
  }
  tr.append(el('th', { className: 'actions-cell' }));
  return tr;
}

// Below this a heading breaks into single letters and a figure wraps, so
// no column goes narrower, even one the schema says nothing about.
const MIN_COLUMN = 92;

/**
 * How wide a column asks to be.
 *
 * A declared width is both what the column wants and the least it will
 * take; whatever room is left over after that the browser shares out.
 */
function columnWidth(col) {
  if (col.width) return `width:${col.width}px;min-width:${col.width}px`;
  return `min-width:${MIN_COLUMN}px`;
}

function renderGrid(name) {
  const def = state.schema[name];
  const { totals } = state.data[name];
  const rows = name === 'Macro' ? liveMacro(state.data[name].rows) : state.data[name].rows;

  const order = sorts[name] || def.defaultSort || null;
  const thead = el('thead', {}, el('tr', {}, [
    ...def.columns.map((c) => {
      const th = el('th', {
        className: numeric(c) ? 'num' : '',
        title: c.hint || '',
        style: columnWidth(c),
      });

      if (!(def.sortable || []).includes(c.key)) {
        th.textContent = c.label;
        return th;
      }

      // Click once for ascending, again for descending, again for the
      // order the rows are stored in.
      const dir = order && order.key === c.key ? order.dir : null;
      const arrow = dir === 'asc' ? ' \u25b2' : dir === 'desc' ? ' \u25bc' : '';
      const button = el('button', { type: 'button', className: 'sort', textContent: c.label + arrow });
      button.addEventListener('click', () => {
        const next = dir === null ? 'asc' : dir === 'asc' ? 'desc' : null;
        if (next) sorts[name] = { key: c.key, dir: next };
        else delete sorts[name];
        // Asking for an order is asking for it now, unsaved rows and all.
        delete held[name];
        render();
      });
      th.append(button);
      return th;
    }),
    el('th', { className: 'actions-cell' }),
  ]));

  if (def.filters) thead.append(filterRow(name, def));

  const active = filters[name] || {};
  const scope = quickScope(def, quick[name] || {});
  const filtering = scope !== null || Object.values(active).some((v) => v && v.trim());
  const shown = (row) => {
    if (scope && !scope.has(row[def.quickFilters.on])) return false;
    return def.columns.every((col) => {
      const q = (active[col.key] || '').trim().toLowerCase();
      return !q || String(display(col, row[col.key])).toLowerCase().includes(q);
    });
  };

  // Rows keep their stored position, because that is what an edit or a
  // delete addresses; only the order they are drawn in changes.
  const entries = rows.map((row, i) => ({ row, i })).filter(({ row }) => shown(row));

  // Once something is waiting to be saved the table stops reordering, so
  // naming the account of a new row leaves it where it was typed. A save,
  // a discard or a click on a heading sorts it afresh.
  const keeping = state.unsaved > 0 && held[name];
  if (keeping) {
    const at = new Map(keeping.map((i, n) => [i, n]));
    // A row added since is not in the order yet, so it falls to the end.
    entries.sort((a, b) => (at.has(a.i) ? at.get(a.i) : Infinity) - (at.has(b.i) ? at.get(b.i) : Infinity));
  } else if (order) {
    const col = def.columns.find((c) => c.key === order.key);
    const sign = order.dir === 'desc' ? -1 : 1;
    const value = sortValue(col);
    const tieCol = col.thenBy && def.columns.find((c) => c.key === col.thenBy);
    const tie = tieCol ? sortValue(tieCol) : null;

    entries.sort((a, b) => {
      const first = numeric(col) && !col.sortBy
        ? (Number(value(a.row)) || 0) - (Number(value(b.row)) || 0)
        : String(value(a.row) ?? '').localeCompare(String(value(b.row) ?? ''), undefined, { numeric: true });
      if (first) return sign * first;
      // Rows that tie read A-Z, whichever way the column itself is sorted.
      return tie ? String(tie(a.row) ?? '').localeCompare(String(tie(b.row) ?? '')) : 0;
    });
  }
  held[name] = entries.map((e) => e.i);
  const visibleRows = entries.map((e) => e.row);

  // Arrows only make sense while the table shows its stored order.
  const movable = def.movable && !order;

  const tbody = el('tbody');
  entries.forEach(({ row, i }, k) => {
    const tr = el('tr');
    for (const col of def.columns) {
      const td = el('td', { className: numeric(col) ? 'num' : '' });
      if (col.readOnly || isDerivedHere(name, col, row, i)) {
        td.append(el('span', {
          className: 'ro calc',
          // A row of shares reads as percentages, whatever its column says.
          textContent: display(row.percent && numeric(col) ? { ...col, type: 'percent' } : col, row[col.key]),
          title: 'Calculated',
        }));
      } else {
        const editor = cellEditor(col, row[col.key], (v) => {
          if (v === row[col.key]) return;
          mutate('PATCH', `/api/${name}/rows/${i}`, { [col.key]: v });
        });
        editor.dataset.cell = `${name}:${i}:${col.key}`;
        td.append(editor);
      }
      tr.append(td);
    }

    const actions = [];
    if (movable) {
      // Swap places with the row drawn next to it, so a filtered list still
      // moves one visible step at a time.
      const arrow = (glyph, title, neighbour) => {
        const b = el('button', { className: 'icon-btn move', textContent: glyph, title, type: 'button' });
        b.setAttribute('aria-label', title);
        if (!neighbour) b.disabled = true;
        else {
          b.addEventListener('click', () => {
            delete held[name];
            mutate('POST', `/api/${name}/rows/${i}/move`, { to: neighbour.i });
          });
        }
        return b;
      };
      actions.push(arrow('\u25b2', 'Move up', entries[k - 1]));
      actions.push(arrow('\u25bc', 'Move down', entries[k + 1]));
    }
    if (def.rowEditor) {
      const edit = el('button', { className: 'icon-btn edit', textContent: '✎', title: 'Edit row', type: 'button' });
      edit.addEventListener('click', () => openRowEditor(name, i));
      actions.push(edit);
    }

    const del = el('button', { className: 'icon-btn', textContent: '✕', title: 'Delete row', type: 'button' });
    del.addEventListener('click', () => {
      const label = row[def.columns[0].key] || `row ${i + 1}`;
      if (!confirm(`Delete "${label}"?`)) return;
      // Deleting renumbers the rows after it, so the kept order is void.
      delete held[name];
      mutate('DELETE', `/api/${name}/rows/${i}`, null, 'Row deleted');
    });
    actions.push(del);
    tr.append(el('td', { className: 'actions-cell' }, actions));
    tbody.append(tr);
  });

  const parts = [thead, tbody];

  /** One summary line across the columns, labelled in the first cell. */
  const footRow = (label, valueFor, format) => {
    const tr = el('tr');
    def.columns.forEach((col, idx) => {
      const value = valueFor(col);
      const text = format === 'int' ? whole(value) : display(col, value);
      tr.append(el('td', {
        className: numeric(col) ? 'num' : '',
        textContent: value !== undefined ? text : (idx === 0 ? label : ''),
      }));
    });
    tr.append(el('td', { className: 'actions-cell' }));
    return tr;
  };

  const feet = [];
  if (totals) {
    const shownTotals = filtering ? totalsFor(def, visibleRows) : totals;
    let counted = '';
    if (filtering) counted = ` (${visibleRows.length} of ${rows.length})`;
    else if (def.countInTotal) counted = ` (${rows.length})`;

    feet.push(footRow(`Total${counted}`, (col) => (Object.prototype.hasOwnProperty.call(shownTotals, col.key) ? shownTotals[col.key] : undefined)));
  }
  for (const extra of def.footRows || []) {
    feet.push(footRow(extra.label, (col) => (col.key === extra.key ? state.derived[extra.derived] : undefined), extra.format));
  }
  if (feet.length) parts.push(el('tfoot', {}, feet));

  return el('div', { className: 'grid-wrap' }, el('table', {}, parts));
}

function renderKeyed(name) {
  const def = state.schema[name];
  const { rows } = state.data[name];
  const valueCol = def.columns.find((c) => !c.readOnly);

  const worked = new Set(def.derivedKeys || []);
  const formats = def.formatKeys || {};

  const written = (key, v) => {
    if (formats[key] === 'percent') return isNum(v) ? `${(v * 100).toFixed(2)}%` : '';
    if (formats[key] === 'fixed3') return isNum(v) ? v.toFixed(3) : '';
    if (formats[key] === 'whole') return whole(v);
    return display(valueCol, v);
  };

  const wrap = el('div', { className: 'fields' });
  rows.forEach((row, i) => {
    let control;
    if (worked.has(row.key)) {
      control = el('span', { className: 'ro calc', textContent: written(row.key, row[valueCol.key]), title: 'Calculated' });
    } else {
      const asPercent = formats[row.key] === 'percent';
      const shown = asPercent
        // 0.07 * 100 is 7.000000000000001 in binary floating point; the box
        // should read 7.
        ? (isNum(row[valueCol.key]) ? String(Number((row[valueCol.key] * 100).toFixed(6))) : '')
        : (row[valueCol.key] ?? '');

      const input = el('input', { type: 'text', value: shown });
      input.dataset.cell = `${name}:${i}:${valueCol.key}`;
      const commit = () => {
        if (input.value === String(shown)) return;
        const typed = input.value.trim().replace('%', '');
        const next = asPercent ? Number(typed) / 100 : input.value;
        mutate('PATCH', `/api/${name}/rows/${i}`, { [valueCol.key]: next });
      };
      input.addEventListener('blur', commit);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
      control = input;
    }

    wrap.append(el('div', { className: 'field' }, [
      el('label', { textContent: row.label || row.key }),
      el('div', { className: 'row' }, [control, el('span', { className: 'unit', textContent: row.unit || '' })]),
    ]));
  });
  return wrap;
}

/**
 * On the published site nothing is written back until this is pressed. The
 * database is one workbook, so it saves every pending change, not just this
 * section's — the count says how many are waiting.
 */
/** Throws away everything since the last save, in every tab. */
function discardButton() {
  const n = state.unsaved || 0;
  const b = el('button', {
    className: 'btn',
    type: 'button',
    textContent: 'Discard',
    disabled: !n,
    title: n ? 'Throws away every unsaved change, in every tab.' : 'Nothing to discard.',
  });
  b.addEventListener('click', () => {
    if (!confirm(`Discard ${n} unsaved ${n === 1 ? 'row' : 'rows'}? This cannot be undone.`)) return;
    mutate('POST', '/api/discard', null, 'Changes discarded');
  });
  return b;
}

function saveButton() {
  const n = state.unsaved || 0;
  const b = el('button', {
    className: n ? 'btn primary' : 'btn',
    type: 'button',
    textContent: n ? `Save (${n})` : 'Saved',
    disabled: !n,
    title: n ? `Writes ${n} changed row(s), from every tab, back to the repo.` : 'Nothing waiting to be saved.',
  });
  // The write to the repo carries on in the background; the status line
  // beside the header says when it lands, or why it did not.
  b.addEventListener('click', () => mutate('POST', '/api/save', null, 'Saving to the repo…'));
  return b;
}

function renderTablePanel(name) {
  const def = state.schema[name];
  const head = el('div', { className: 'panel-head' }, el('h2', { textContent: def.label }));
  const actions = [];

  if (!def.keyed) {
    const add = el('button', { className: 'btn', textContent: '+ Add row', type: 'button' });
    add.addEventListener('click', async () => {
      await mutate('POST', `/api/${name}/rows`, {}, 'Row added');
      const last = state.data[name].rows.length - 1;
      const first = def.columns.find((c) => !c.computed && !c.readOnly);
      const cell = document.querySelector(`[data-cell="${name}:${last}:${first.key}"]`);
      if (cell) {
        cell.scrollIntoView({ block: 'nearest' });
        cell.focus();
      }
    });
    actions.push(add);
  }
  if (state.save === 'manual') actions.push(discardButton(), saveButton());

  return el('section', { className: 'panel' }, [
    head,
    el('div', { className: def.keyed ? 'panel-body' : '' }, def.keyed
      ? renderKeyed(name)
      : [...(def.quickFilters ? [quickFilterBar(name, def)] : []), renderGrid(name)]),
    ...(actions.length ? [el('div', { className: 'panel-foot' }, actions)] : []),
  ]);
}

// --- Balance sheet ----------------------------------------------------------

function sideTable(title, groups, total) {
  const tbody = el('tbody');
  for (const g of groups) {
    tbody.append(el('tr', { className: 'bs-section' }, [
      el('td', { textContent: g.section }),
      el('td', { className: 'num', textContent: whole(g.total) }),
    ]));
    for (const line of g.lines) {
      tbody.append(el('tr', { className: 'bs-line' }, [
        el('td', { textContent: line.label }),
        el('td', { className: 'num', textContent: whole(line.amount) }),
      ]));
    }
  }
  tbody.append(el('tr', { className: 'bs-total' }, [
    el('td', { textContent: 'Total' }),
    el('td', { className: 'num', textContent: whole(total) }),
  ]));

  return el('section', { className: 'panel' }, [
    el('div', { className: 'panel-head' }, el('h2', { textContent: title })),
    el('div', { className: 'grid-wrap' }, el('table', {}, [
      el('thead', {}, el('tr', {}, [
        el('th', { textContent: title }),
        el('th', { className: 'num', textContent: 'Amount' }),
      ])),
      tbody,
    ])),
  ]);
}

/**
 * How old the rate is matters: the feed publishes once a day, so the note
 * says which day's figure the holdings are valued at.
 */
function rateNote(d) {
  if (d.rateOverridden) {
    return 'USD and EUR holdings are valued at the rates typed into Settings, not the live feed.';
  }
  if (!d.rateIsLive) {
    return 'No rates available, so foreign holdings cannot be valued. Type a rate into Settings, or run the rate fetch.';
  }

  const age = d.rateAgeDays;
  let when = '';
  if (age === 0) when = ' — today';
  else if (age === 1) when = ' — yesterday';
  else if (age > 1) when = ` — ${age} days ago`;

  const base = `USD and EUR holdings are valued at the market mid-rate for ${asDate(d.rateDate)}${when}, the same rate as the Live Prices tab.`;
  return d.rateAttribution ? `${base} Rates via ${d.rateAttribution}.` : base;
}

function renderBalance() {
  const b = state.balance;
  const s = b.summary;
  const d = state.derived;
  const rate = (v) => (isNum(v) ? v.toFixed(4) : '—');
  const frag = document.createDocumentFragment();


  // Monthly figures: what is left of earnings once expenses are paid.
  const savings = d.monthlyEarnings - d.expensesTotal;

  if (!market.at && !market.loading) refreshMarket();

  frag.append(el('div', { className: 'cards cards-row' }, [
    card('Total assets', whole(b.totals.assets)),
    card('Total liabilities', whole(b.totals.liabilities)),
    card('Equity', whole(s.equity)),
    card('Capital paid', whole(s.capitalPaid)),
    card('Profit & loss', whole(s.profit), s.profit >= 0 ? 'pos' : 'neg'),
    card('Return on capital', wholePercent(s.overYears), s.overYears >= 0 ? 'pos' : 'neg'),
    card('Years tracked', s.years.toFixed(1)),
    card('Average per year', wholePercent(s.averagePerYear)),
  ]));

  frag.append(el('div', { className: 'cards cards-row' }, [
    card('Earnings', whole(d.monthlyEarnings)),
    card('Expenses', whole(d.expensesTotal)),
    card('Savings', whole(savings), savings >= 0 ? 'pos' : 'neg'),
    card('Annual savings', whole(savings * 12), savings >= 0 ? 'pos' : 'neg'),
    card('Deposits (EGP)', whole(d.egpDeposits)),
    card('Deposits (USD)', whole(d.usdDeposits)),
    card('USD Ex. Rate', rate(d.usdRate)),
    card('Gold 24K / gram', whole(gold24Gram(d.usdRate)) || '—'),
  ]));

  frag.append(el('p', {
    className: 'hint',
    textContent: 'Assets and liabilities are calculated from the Assets & Liabilities tab. Capital is editable below.',
  }));

  frag.append(el('p', { className: 'hint', textContent: rateNote(d) }));

  frag.append(el('div', { className: 'columns' }, [
    sideTable('Assets', b.assets, b.totals.assets),
    sideTable('Liabilities', b.liabilities, b.totals.liabilities),
    renderTablePanel('Capital'),
  ]));

  return frag;
}

/** Headline figures for the deposits tab: when interest lands, and how much. */
function renderDepositsSummary() {
  const s = state.derived.deposits;
  // td has no padding of its own: grid cells get it from the input inside,
  // and read-only ones from .ro. The totals row is padded by tfoot td.
  const cell = (text, num = true) => el('td', { className: num ? 'num' : '' }, el('span', { className: 'ro', textContent: text }));
  const foot = (text, num = true) => el('td', { className: num ? 'num' : '', textContent: text });

  const head = el('thead', {}, el('tr', {}, [
    el('th', { textContent: 'Day' }),
    el('th', { className: 'num', textContent: 'EGP' }),
    el('th', { className: 'num', textContent: 'USD' }),
    el('th', { textContent: 'Deposits' }),
  ]));

  // One line per deposit: bank, amount in its own currency, rate, end date.
  const deposits = (list) => el('td', {}, el('span', { className: 'ro deposit-list' }, list.map((d) => el('span', { className: 'deposit-line' }, [
    el('span', { className: 'deposit-bank', textContent: d.bank || '—' }),
    el('span', { className: 'deposit-amount', textContent: `${whole(d.amount)}${d.currency === 'USD' ? ' USD' : ''}` }),
    el('span', { className: 'deposit-rate', textContent: fmt.percent(d.rate) }),
    el('span', { className: 'deposit-end', textContent: d.end ? `ends ${asDate(d.end)}` : '' }),
  ]))));

  const body = el('tbody', {}, s.schedule.map((r) => el('tr', {}, [
    cell(fmt.int(r.day), false),
    cell(r.egp ? whole(r.egp) : ''),
    cell(r.usd ? whole(r.usd) : ''),
    deposits(r.deposits),
  ])));

  const totals = el('tfoot', {}, el('tr', {}, [
    foot('Total', false),
    foot(whole(s.egp)),
    foot(whole(s.usd)),
    foot(`${fmt.int(s.count)} deposits · ${fmt.int(s.banks)} banks`, false),
  ]));

  return el('section', { className: 'panel' }, [
    el('div', { className: 'panel-head' }, el('h2', { textContent: 'Monthly returns' })),
    el('div', { className: 'grid-wrap' }, el('table', {}, [head, body, totals])),
    el('p', {
      className: 'hint',
      textContent: s.undated
        ? `Interest is shown in each deposit's own currency. ${s.undated} deposit(s) have no start date, so they have no day to land on.`
        : "Interest is shown in each deposit's own currency, on the day of the month it lands.",
    }),
  ]);
}

// --- Live prices ------------------------------------------------------------

/**
 * Gold, bitcoin and currencies are read straight from their sources
 * whenever the tab is open, at most ten minutes old. docs/
 * prices.json, refreshed by a scheduled workflow, is the fallback for those
 * and the only source of oil, which no free feed serves to a browser. Pump
 * prices, inflation and policy rates are typed into scripts/fetch-prices.js
 * from the official releases.
 */
const GOLD_API = 'https://api.gold-api.com/price/';
const FX_LIVE = [
  'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/egp.json',
  'https://latest.currency-api.pages.dev/v1/currencies/egp.json',
];
const FX_CODES = [
  ['usd', 'US dollar'], ['eur', 'Euro'], ['gbp', 'British pound'],
  ['sar', 'Saudi riyal'], ['aed', 'UAE dirham'], ['qar', 'Qatari riyal'],
  ['kwd', 'Kuwaiti dinar'],
];
const OUNCE = 31.1034768; // grams in a troy ounce
const PRICE_REFRESH = 10 * 60 * 1000;

/** EGP per gram of 24K: world spot × the dollar rate (live, else the given fallback). */
function gold24Gram(fallbackUsd) {
  const v = marketView();
  const fx = v.fx && v.fx.rates ? v.fx.rates.usd : fallbackUsd;
  const ounce = v.gold ? v.gold.usd : null;
  return isNum(ounce) && isNum(fx) ? (ounce / OUNCE) * fx : null;
}

const market = { snap: null, live: {}, at: 0, loading: null, updating: false, history: null, historyAt: 0 };

const within = (ms) => (typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : undefined);

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-store', signal: within(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function liveFx() {
  for (const url of FX_LIVE) {
    try {
      const body = await getJson(url);
      const rates = {};
      for (const [c] of FX_CODES) {
        const v = Number((body.egp || {})[c]);
        if (!(v > 0)) throw new Error(`no ${c}`);
        // Rounded as the balance sheet rounds, so both show the same figure.
        rates[c] = Number((1 / v).toFixed(4));
      }
      if (rates.usd < 5 || rates.usd > 500) throw new Error('implausible USD rate');
      return { date: body.date, rates, source: 'Market mid-rate (fawazahmed0/exchange-api)' };
    } catch { /* try the mirror */ }
  }
  throw new Error('currency feed unavailable');
}

async function liveSpot(symbol) {
  const body = await getJson(GOLD_API + symbol);
  const usd = Number(body.price);
  if (!(usd > 0)) throw new Error(`no ${symbol} price`);
  return { usd, at: body.updatedAt || new Date().toISOString(), source: 'gold-api.com spot' };
}

async function loadMarket() {
  const [snap, gold, silver, btc, fx] = await Promise.allSettled([
    getJson('prices.json'),
    liveSpot('XAU'),
    liveSpot('XAG'),
    liveSpot('BTC'),
    liveFx(),
  ]);
  // A snapshot handed back by Refresh can be newer than the published file.
  if (snap.status === 'fulfilled' && !(market.snap && market.snap.fetched > snap.value.fetched)) market.snap = snap.value;
  const value = (r) => (r.status === 'fulfilled' ? r.value : null);
  market.live = { gold: value(gold), silver: value(silver), btc: value(btc), fx: value(fx) };
  market.at = Date.now();
  // Daily closes change once a day at most, so they are fetched every half hour.
  if (Date.now() - market.historyAt > 30 * 60 * 1000) {
    try { market.history = await getJson('history.json'); market.historyAt = Date.now(); } catch { /* no history yet */ }
  }
}

/** Redraws the Live Prices tab if it is open. */
function redrawPrices() {
  const host = document.getElementById('prices-host');
  if (host) host.replaceChildren(...pricesBody());
}

/**
 * The Refresh button: asks for a fresh price fetch (store shelves, meat
 * market, oil) and then reloads the live feeds. The fetch runs on GitHub, so
 * it takes a minute or so. Signing in starts the same fetch with `atSignIn`,
 * which says nothing when this browser has no GitHub connection to run it.
 */
async function updatePrices({ atSignIn = false } = {}) {
  if (market.updating) return;
  market.updating = true;
  redrawPrices();
  try {
    const { snapshot } = await api('POST', '/api/prices/refresh');
    if (snapshot) market.snap = snapshot;
    toast('Prices updated');
  } catch (e) {
    if (!(atSignIn && /^Connect GitHub first/.test(e.message))) toast(e.message, true);
  } finally {
    market.updating = false;
    await refreshMarket();
  }
}

function refreshMarket() {
  if (market.loading) return market.loading;
  market.loading = loadMarket()
    .catch(() => { market.at = Date.now(); })
    .finally(() => {
      market.loading = null;
      const host = document.getElementById('prices-host');
      if (host) host.replaceChildren(...pricesBody());
      // The 2014-2026 table quotes the same figures, so it redraws too.
      else if (state && (activeTab === 'macro' || activeTab === 'balance-sheet') && !$('#app').hidden) render();
    });
  return market.loading;
}

setInterval(() => {
  if (state && (activeTab === 'prices' || activeTab === 'macro') && !document.hidden && !$('#app').hidden) refreshMarket();
}, PRICE_REFRESH);

/** Live figure when there is one, else the published snapshot's. */
function marketView() {
  const s = market.snap || {};
  const live = market.live;
  const snapMetals = s.metals || {};

  const fxSnap = s.fx || null;
  let fx = live.fx || fxSnap;
  let previous = null;
  if (live.fx && fxSnap) {
    // A live table newer than the snapshot makes the snapshot "yesterday".
    previous = live.fx.date !== fxSnap.date ? fxSnap.rates : fxSnap.previous;
  } else if (fxSnap) {
    previous = fxSnap.previous;
  }
  if (fx) fx = { ...fx, previous };

  return {
    gold: live.gold || snapMetals.gold || null,
    silver: live.silver || snapMetals.silver || (s.oil && s.oil.silver) || null,
    btc: live.btc || (s.crypto && s.crypto.btc) || null,
    fx,
    oil: s.oil || null,
    stocks: s.stocks || null,
    fuel: s.fuel || null,
    tariffs: s.tariffs || null,
    commodities: s.commodities || null,
    macro: s.macro || null,
    deposits: s.deposits || null,
    snapFetched: s.fetched || null,
  };
}

const egp = (v, dp = 0) => (isNum(v) ? `${v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })} EGP` : '—');
const usd = (v, dp = 2) => (isNum(v) ? `$${v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })}` : '—');
const stamp = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};

/** 14.3% for a rate, 4.00–4.25% for a [low, high] range. */
const pct = (v, none = '—') => {
  if (Array.isArray(v) && v.length === 2 && v.every(isNum)) return `${v[0].toFixed(2)}–${v[1].toFixed(2)}%`;
  if (!isNum(v)) return none;
  return `${Number.isInteger(v) ? v.toFixed(2) : v}%`;
};

function priceTable(title, columns, rows, note) {
  const cell = (v, num) => el('td', { className: num ? 'num' : '' }, el('span', { className: 'ro' }, [].concat(v)));
  return el('section', { className: 'panel' }, [
    el('div', { className: 'panel-head' }, el('h2', { textContent: title })),
    el('div', { className: 'grid-wrap' }, el('table', { className: `price-table${columns.length > 3 ? ' wide' : ''}` }, [
      el('thead', {}, el('tr', {}, columns.map((c, i) => el('th', { className: i ? 'num' : '', textContent: c })))),
      el('tbody', {}, rows.map((r) => el('tr', {}, r.map((v, i) => cell(v, i > 0))))),
    ])),
    note ? el('p', { className: 'hint price-note', textContent: note }) : '',
  ]);
}

// --- Headline cards: direction and trend ----------------------------------

const todayIso = () => new Date().toISOString().slice(0, 10);

/**
 * A card's daily series: the history file's closes × scale (21K is 24K ×
 * 21/24), with today's live figure as the last point.
 */
function cardSeries(c) {
  const raw = (market.history && market.history.series && market.history.series[c.series]) || [];
  const pts = raw.map(([d, val]) => [d, val * c.scale]).filter(([, val]) => isNum(val));
  if (isNum(c.now)) {
    const at = c.date || todayIso();
    while (pts.length && pts[pts.length - 1][0] >= at) pts.pop();
    pts.push([at, c.now]);
  }
  return pts;
}

/** The figure a card's arrow compares with: the feed's own previous close, else the last day before today in the history. */
function cardPrevious(c) {
  if (isNum(c.previous)) return c.previous;
  const at = c.date || todayIso();
  const raw = (market.history && market.history.series && market.history.series[c.series]) || [];
  for (let i = raw.length - 1; i >= 0; i -= 1) {
    if (raw[i][0] < at && isNum(raw[i][1])) return raw[i][1] * c.scale;
  }
  return null;
}

/** ▲ +0.52% (+12.30) in green, ▼ in red, ▬ when unchanged. */
function changeBadge(now, before, fmt, suffix = '') {
  if (!isNum(now) || !isNum(before) || before === 0) return el('span', { className: 'chg flat', textContent: suffix ? '' : 'No previous close yet' });
  const diff = now - before;
  const pctChg = (diff / before) * 100;
  const flat = Math.abs(pctChg) < 0.005;
  const dir = flat ? 'flat' : diff > 0 ? 'up' : 'down';
  const sign = diff > 0 ? '+' : diff < 0 ? '−' : '';
  return el('span', {
    className: `chg ${dir}`,
    title: `Previous: ${fmt(before)}`,
    textContent: `${{ up: '▲', down: '▼', flat: '▬' }[dir]} ${sign}${Math.abs(pctChg).toFixed(2)}% (${sign}${fmt(Math.abs(diff))})${suffix}`,
  });
}

const TREND_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M1.5 12.5 6 8l3 3 5.5-6.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M10.5 4.5h4v4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function trendCard(c) {
  const btn = el('button', { type: 'button', className: 'trend-btn', title: `Show the ${c.label} trend`, onclick: () => openTrend(c) });
  btn.setAttribute('aria-label', `Show the ${c.label} trend`);
  btn.innerHTML = TREND_ICON;
  return el('div', { className: 'card trend-card' }, [
    el('div', { className: 'trend-head' }, [el('div', { className: 'k', textContent: c.label }), btn]),
    el('div', { className: 'v', textContent: c.fmt(c.now) }),
    el('div', { className: 'chg-line' }, changeBadge(c.now, cardPrevious(c), c.plain)),
  ]);
}

const TREND_PERIODS = [['1W', 7], ['1M', 30], ['3M', 91], ['6M', 182], ['1Y', 365], ['2Y', 730], ['5Y', 1826]];
let trendPeriod = '1M';

/** Up to five round numbers spanning lo–hi. */
function niceTicks(lo, hi) {
  if (lo === hi) { lo -= 1; hi += 1; }
  const raw = (hi - lo) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const ticks = [];
  for (let t = Math.floor(lo / step) * step; t <= hi + step * 1e-9; t += step) ticks.push(Number(t.toPrecision(12)));
  if (ticks[0] > lo) ticks.unshift(ticks[0] - step);
  if (ticks[ticks.length - 1] < hi) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

function trendChart(pts, c) {
  const NS = 'http://www.w3.org/2000/svg';
  const W = 640; const H = 260; const L = 70; const R = 14; const T = 12; const B = 28;
  const s = (tag, attrs = {}) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, val] of Object.entries(attrs)) n.setAttribute(k, val);
    return n;
  };
  const vals = pts.map((p) => p[1]);
  const ticks = niceTicks(Math.min(...vals), Math.max(...vals));
  const y0 = ticks[0]; const y1 = ticks[ticks.length - 1];
  const t0 = Date.parse(pts[0][0]); const t1 = Date.parse(pts[pts.length - 1][0]);
  const x = (d) => L + (t1 === t0 ? (W - L - R) / 2 : ((Date.parse(d) - t0) / (t1 - t0)) * (W - L - R));
  const y = (v) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const dir = vals[vals.length - 1] > vals[0] ? 'up' : vals[vals.length - 1] < vals[0] ? 'down' : 'flat';

  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: `trend-svg ${dir}`, role: 'img' });
  svg.setAttribute('aria-label', `${c.label} from ${asDate(pts[0][0])} to ${asDate(pts[pts.length - 1][0])}: ${c.plain(vals[0])} to ${c.plain(vals[vals.length - 1])}`);

  for (const t of ticks) {
    svg.append(s('line', { x1: L, x2: W - R, y1: y(t), y2: y(t), class: 'grid' }));
    const lab = s('text', { x: L - 8, y: y(t) + 4, 'text-anchor': 'end', class: 'axis' });
    lab.textContent = c.axis(t);
    svg.append(lab);
  }
  const n = Math.min(5, pts.length);
  for (let i = 0; i < n; i += 1) {
    const p = pts[Math.round((i * (pts.length - 1)) / Math.max(1, n - 1))];
    const lab = s('text', { x: x(p[0]), y: H - 8, 'text-anchor': i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle', class: 'axis' });
    lab.textContent = new Date(p[0]).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', ...(t1 - t0 > 200 * 864e5 ? { year: '2-digit' } : {}) });
    svg.append(lab);
  }

  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
  svg.append(s('path', { d: `${line}L${x(pts[pts.length - 1][0]).toFixed(1)},${y(y0)}L${x(pts[0][0]).toFixed(1)},${y(y0)}Z`, class: 'area' }));
  svg.append(s('path', { d: line, class: 'line' }));
  if (pts.length === 1) svg.append(s('circle', { cx: x(pts[0][0]), cy: y(pts[0][1]), r: 4, class: 'dot' }));

  // Hover: a crosshair and a tooltip on the nearest day.
  const cross = s('line', { y1: T, y2: H - B, class: 'cross', visibility: 'hidden' });
  const dot = s('circle', { r: 4.5, class: 'dot', visibility: 'hidden' });
  const hit = s('rect', { x: L, y: T, width: W - L - R, height: H - T - B, fill: 'transparent' });
  svg.append(cross, dot, hit);
  const tip = el('div', { className: 'trend-tip', hidden: true });
  const wrap = el('div', { className: 'trend-chart' }, [svg, tip]);

  const hide = () => { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); tip.hidden = true; };
  hit.addEventListener('pointermove', (e) => {
    const box = svg.getBoundingClientRect();
    const sx = ((e.clientX - box.left) / box.width) * W;
    let best = pts[0];
    for (const p of pts) if (Math.abs(x(p[0]) - sx) < Math.abs(x(best[0]) - sx)) best = p;
    const px = x(best[0]); const py = y(best[1]);
    cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', px); dot.setAttribute('cy', py); dot.setAttribute('visibility', 'visible');
    tip.replaceChildren(
      el('div', { className: 'muted', textContent: new Date(best[0]).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }) }),
      el('strong', { textContent: c.fmt(best[1]) }),
    );
    tip.hidden = false;
    const left = (px / W) * box.width;
    tip.style.left = `${Math.min(Math.max(left, 70), box.width - 70)}px`;
    tip.style.top = `${(py / H) * box.height}px`;
  });
  hit.addEventListener('pointerleave', hide);
  return wrap;
}

function openTrend(c) {
  const dlg = el('dialog', { className: 'row-editor trend-dialog' });
  const body = el('div');
  const tabs = el('div', { className: 'trend-periods', role: 'tablist' });

  const draw = () => {
    // Re-read the card so the chart ends on the latest live figure.
    const all = cardSeries(c);
    const days = TREND_PERIODS.find(([p]) => p === trendPeriod)[1];
    const from = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
    const pts = all.filter(([d]) => d >= from);

    tabs.replaceChildren(...TREND_PERIODS.map(([p]) => {
      const b = el('button', { type: 'button', className: `btn ghost${p === trendPeriod ? ' on' : ''}`, textContent: p, onclick: () => { trendPeriod = p; draw(); } });
      b.setAttribute('aria-selected', String(p === trendPeriod));
      return b;
    }));

    if (pts.length < 2) {
      body.replaceChildren(el('p', { className: 'muted trend-empty', textContent: market.history
        ? 'Not enough history for this period yet.'
        : 'The price history appears after the next scheduled price fetch.' }));
      return;
    }
    const first = pts[0][1]; const last = pts[pts.length - 1][1];
    const vals = pts.map((p) => p[1]);
    const lo = Math.min(...vals); const hi = Math.max(...vals);
    const dir = last > first ? 'Rising' : last < first ? 'Falling' : 'Flat';
    body.replaceChildren(
      el('div', { className: 'trend-summary' }, [
        el('div', {}, [el('span', { className: 'k', textContent: `${dir} over ${trendPeriod}` }), changeBadge(last, first, c.plain, '')]),
        el('div', {}, [el('span', { className: 'k', textContent: 'From → to' }), el('span', { textContent: `${c.fmt(first)} → ${c.fmt(last)}` })]),
        el('div', {}, [el('span', { className: 'k', textContent: 'Low · high' }), el('span', { textContent: `${c.fmt(lo)} · ${c.fmt(hi)}` })]),
      ]),
      trendChart(pts, c),
      el('p', { className: 'hint', textContent: `${asDate(pts[0][0])} to ${asDate(pts[pts.length - 1][0])}, one close a day; the last point is today's live figure. ${pts[0][0] > from ? `History starts ${asDate(all[0][0])}. ` : ''}${(market.history && market.history.source) || ''}.` }),
    );
  };

  const close = el('button', { className: 'btn ghost', textContent: 'Close', type: 'button', onclick: () => dlg.close() });
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.append(
    el('div', { className: 'trend-top' }, [el('h2', { textContent: `${c.label} — trend` }), tabs]),
    body,
    el('div', { className: 'dialog-actions' }, close),
  );
  document.body.append(dlg);
  draw();
  dlg.showModal();
}

function pricesBody() {
  if (!market.at) return [el('p', { className: 'muted', textContent: 'Loading prices…' })];

  const v = marketView();
  const usdEgp = v.fx && v.fx.rates ? v.fx.rates.usd : null;
  const ounceUsd = v.gold ? v.gold.usd : null;
  const gram24 = isNum(ounceUsd) && isNum(usdEgp) ? (ounceUsd / OUNCE) * usdEgp : null;
  const karat = (k) => (isNum(gram24) ? gram24 * (k / 24) : null);
  const brent = v.oil && v.oil.brent;

  const out = [];

  out.push(el('div', { className: 'prices-bar' }, [
    el('span', {
      className: 'muted',
      textContent: market.updating
        ? 'Updating prices from the stores and markets, about a minute…'
        : `Checked ${stamp(new Date(market.at).toISOString())} · refreshes every 10 minutes while this tab is open`,
    }),
    el('button', {
      type: 'button',
      className: 'btn ghost',
      textContent: market.updating || market.loading ? 'Refreshing…' : 'Refresh',
      disabled: Boolean(market.updating),
      onclick: () => { updatePrices(); },
    }),
  ]));

  const fxPrev = (c) => (v.fx && v.fx.previous && isNum(v.fx.previous[c]) ? v.fx.previous[c] : null);
  const num = (dp) => (x) => (isNum(x) ? x.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }) : '—');
  const goldCard = (k) => ({
    label: `Gold ${k}K / gram`, series: 'gold24', scale: k / 24, now: karat(k),
    fmt: (x) => egp(x), plain: num(0), axis: num(0),
  });
  const fxCard = (c, label) => ({
    label, series: c, scale: 1, now: v.fx && v.fx.rates ? v.fx.rates[c] : null, date: v.fx ? v.fx.date : null,
    previous: fxPrev(c), fmt: (x) => egp(x, 2), plain: num(2), axis: num(2),
  });
  out.push(el('div', { className: 'cards' }, [
    goldCard(24),
    goldCard(21),
    goldCard(18),
    fxCard('usd', 'US dollar'),
    fxCard('eur', 'Euro'),
    {
      label: 'Brent crude', series: 'brent', scale: 1, now: brent ? brent.usd : null,
      date: brent && brent.at ? String(brent.at).slice(0, 10) : null, previous: brent ? brent.previous : null,
      fmt: (x) => usd(x), plain: (x) => usd(x), axis: (x) => usd(x, Number.isInteger(x) ? 0 : 1),
    },
  ].map(trendCard)));

  const cols = [];

  // Silver in Egypt: world spot per gram × the dollar rate, by fineness.
  const silverOz = v.silver ? v.silver.usd : null;
  const silverGram = isNum(silverOz) && isNum(usdEgp) ? (silverOz / OUNCE) * usdEgp : null;
  const silverOf = (fine) => (isNum(silverGram) ? silverGram * (fine / 1000) : null);

  cols.push(priceTable('Gold & silver prices', ['Item', 'Price'], [
    ['24K — per gram', egp(karat(24))],
    ['22K — per gram', egp(karat(22))],
    ['21K — per gram', egp(karat(21))],
    ['18K — per gram', egp(karat(18))],
    ['Gold pound (8 g of 21K)', egp(isNum(karat(21)) ? karat(21) * 8 : null)],
    ['Silver 999 — per gram', egp(silverOf(999), 2)],
    ['Silver 925 — per gram', egp(silverOf(925), 2)],
    ['Silver 800 — per gram', egp(silverOf(800), 2)],
  ], v.gold
    ? `World spot × the market dollar rate, before workmanship and stamp, so shop prices run a little different. Gold spot as of ${stamp(v.gold.at)}${v.silver ? `, silver ${stamp(v.silver.at)}` : ''}.`
    : 'Gold price unavailable right now.'));

  cols.push(priceTable('Exchange rates', ['Currency', 'EGP'], [
    ...FX_CODES.map(([c, name]) => {
      const now = v.fx && v.fx.rates ? v.fx.rates[c] : null;
      return [`${name} (${c.toUpperCase()})`, egp(now, c === 'kwd' ? 2 : 4).replace(' EGP', '')];
    }),
    ['EUR / USD', v.fx && v.fx.rates ? (v.fx.rates.eur / v.fx.rates.usd).toFixed(4) : '—'],
  ], v.fx
    ? `${v.fx.source}, ${asDate(v.fx.date)}. Bank buy and sell prices sit either side of this.`
    : 'Exchange rates unavailable right now.'));

  // The day's move, from the previous close each source publishes.
  const dayMove = (now, prev) => {
    if (!isNum(now) || !isNum(prev) || !prev) return '';
    const p = ((now - prev) / prev) * 100;
    return el('span', { className: `chg ${p > 0 ? 'up' : p < 0 ? 'down' : ''}`, textContent: `${p > 0 ? '+' : ''}${p.toFixed(2)}%` });
  };
  const WORLD = [
    ['brent', 2], ['wti', 2], ['natgas', 3], ['gold', 2], ['silver', 2], ['copper', 3],
  ];
  const oilRows = v.oil
    ? WORLD.filter(([k]) => v.oil[k]).flatMap(([k, dp]) => {
      const o = v.oil[k];
      const row = (unit, per) => [
        [o.label, el('span', { className: 'muted unit', textContent: ` / ${unit}` })],
        usd(isNum(o.usd) ? o.usd / per : null, dp),
        dayMove(o.usd, o.previous),
      ];
      // Gold is quoted by the ounce; the same quote by the gram goes under it.
      return k === 'gold' ? [row(o.unit, 1), row('gram', OUNCE)] : [row(o.unit, 1)];
    })
    : [];
  if (v.btc) oilRows.push(['Bitcoin', usd(v.btc.usd, 0), '']);
  const worldSources = v.oil ? [...new Set(WORLD.map(([k]) => v.oil[k] && v.oil[k].source).filter(Boolean))].join(', ') : '';
  cols.push(priceTable('Oil & world markets', ['Market', 'USD', 'Day'], oilRows.length ? oilRows : [['Not published yet', '—', '']],
    v.oil
      ? `From ${worldSources || 'the markets'}, as of ${stamp((v.oil.brent || {}).at)}; refreshed every two hours. Oil, gas and copper are futures; gold and silver are spot.${v.oil.stale || Object.values(v.oil).some((o) => o && o.stale) ? ' The last fetch failed for some of these, so they may be old.' : ''}`
      : 'Oil prices appear once the scheduled price fetch has run.'));

  if (v.stocks && v.stocks.items && v.stocks.items.length) {
    const { items } = v.stocks;
    const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
    cols.push(priceTable('Stock markets', ['Index', 'Points', 'Day'], items.map((i) => [
      [
        el('strong', { textContent: `${i.country} · ` }),
        i.label,
        el('span', { className: 'muted unit', textContent: ` · ${day(i.at)}` }),
      ],
      isNum(i.value) ? i.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—',
      dayMove(i.value, i.previous),
    ]), `From ${[...new Set(items.map((i) => i.source))].join(', ')}; refreshed every two hours, at sign-in and on Refresh. The date is each index's last trading day, and Day is the move from the close before it. EGX 70 and 100 are equal-weighted.${v.stocks.stale || items.some((i) => i.stale) ? ' The last fetch failed for some of these, so they may be old.' : ''}`));
  }

  if (v.macro && v.macro.items && v.macro.items.length) {
    const sources = [...new Set(v.macro.items.map((m) => m.source))].join(', ');
    cols.push(priceTable('Inflation & interest rates', ['Measure', 'Rate', 'Was'], v.macro.items.map((m) => [
      [
        el('strong', { textContent: `${m.country} · ` }),
        m.label,
        el('span', { className: 'muted unit', textContent: ` · ${m.period}` }),
      ],
      pct(m.value),
      el('span', { className: 'muted', textContent: pct(m.previous, '') }),
    ]), `From the official releases: ${sources}.${v.macro.note ? ` ${v.macro.note}.` : ''}`));
  }

  if (v.deposits && v.deposits.items && v.deposits.items.length) {
    const BANKS = { NBE: 'National Bank of Egypt', BM: 'Banque Misr' };
    const two = (x) => (isNum(x) ? `${x.toFixed(2)}%` : '—');
    // A step-down certificate pays a lower rate each year: 21% then 16.25%
    // then 12% reads as one line per year.
    const rate = (r) => (Array.isArray(r)
      ? r.map((x, i) => el('div', { className: i ? 'muted' : '', textContent: two(x) }))
      : two(r));
    for (const currency of ['EGP', 'USD']) {
      const items = v.deposits.items.filter((d) => d.currency === currency);
      if (!items.length) continue;
      cols.push(priceTable(`Deposit rates · ${currency}`, ['Certificate', 'Rate'], items.map((d) => [
        [
          el('strong', { textContent: `${d.bank} · `, title: BANKS[d.bank] || d.bank }),
          d.label,
          d.follows
            ? el('span', { className: 'muted unit', textContent: ` · CBE rate${d.margin ? ` +${d.margin.toFixed(2)}` : ''}` })
            : '',
          el('div', { className: 'muted unit', textContent: [d.term, d.paid].filter((t) => t && t !== '—').join(' · ').toLowerCase() }),
        ],
        rate(d.rate),
      ]), `${items.some((d) => Array.isArray(d.rate)) ? 'Step-down certificates show the rate for years 1, 2 and 3. ' : ''}NBE is the National Bank of Egypt, BM Banque Misr. Annual rates for new certificates, checked ${asDate(v.deposits.checked)}. ${v.deposits.note}.`));
    }
  }

  if (v.commodities && v.commodities.items && v.commodities.items.length) {
    const price = (x) => {
      const f = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      if (Array.isArray(x) && x.length === 2 && x.every(isNum)) return `${f(x[0])}–${f(x[1])}`;
      return isNum(x) ? f(x) : '—';
    };
    cols.push(priceTable('Commodities prices', ['Item', 'EGP'], v.commodities.items.map((c) => [
      [c.label, el('div', { className: 'muted unit', textContent: `per ${c.unit}` })],
      price(c.price),
    ]), `${v.commodities.note}. Checked ${asDate(v.commodities.checked)}.`));
  }

  if (v.fuel) {
    cols.push(priceTable('Fuel prices in Egypt', ['Product', 'EGP', 'Was'], v.fuel.items.map((f) => [
      [f.label, el('span', { className: 'muted unit', textContent: ` / ${f.unit}` })],
      isNum(f.price) ? f.price.toFixed(2) : '—',
      el('span', { className: 'muted', textContent: isNum(f.previous) ? f.previous.toFixed(2) : '' }),
    ]), `Official prices since ${asDate(v.fuel.effective)}. ${v.fuel.note}.`));
  }

  // Utility tariffs come last, one table each. A group's unit follows each
  // bracket; `per` is a unit that only the heading carries.
  for (const t of (v.tariffs && v.tariffs.tables) || []) {
    const money = (x, g) => (isNum(x) ? `${g.currency === 'USD' ? '$' : ''}${x.toFixed(2)}` : '');
    const extras = t.extras || [];
    const extra = (x, dp) => (Array.isArray(x) ? x.map((n) => n.toFixed(dp)).join('–') : isNum(x) ? x.toFixed(dp) : '');
    const row = (label, now, was, more) => [
      label, now, ...(t.hidePrevious ? [] : [el('span', { className: 'muted', textContent: was })]), ...more,
    ];
    cols.push(priceTable(
      `Egypt tariffs · ${t.label}`,
      row('Monthly use', 'Price', 'Was', extras.map((x) => x.label)).map((c) => (c && c.textContent) || c),
      t.groups.flatMap((g) => [
        row([
          el('strong', { textContent: g.label }),
          el('span', { className: 'muted unit', textContent: ` / ${g.per || g.unit}${g.since ? ` · since ${g.since}` : ''}` }),
        ], '', '', extras.map(() => '')),
        ...g.items.map((i) => row(
          g.unit && /\d$/.test(i.label) ? `${i.label} ${g.unit}` : i.label,
          money(i.price, g) || '—',
          money(i.previous, g),
          extras.map((x) => extra(i[x.key], x.dp)),
        )),
      ]),
      `${t.note}. Checked ${asDate(v.tariffs.checked)}.`,
    ));
  }

  out.push(el('div', { className: 'columns prices-grid' }, cols));
  return out;
}

// --- 2014-2026 from live prices ---------------------------------------------

const TROY_OUNCES_PER_TON = 1e6 / OUNCE;
const MACRO_YEARS = 2026 - 2014;

/**
 * Figures in the 2014-2026 table that are worked out, by the row's Metric.
 *
 * `both` applies to 2014 and 2026 alike, from the typed figures of that
 * year; `live` is 2026 only, from the Live Prices feeds. Each rule reads the
 * same year's column so far, so a row builds on the rows above it: reserves
 * in dollars need the price per ton, the reserve split needs reserves.
 * A rule that has nothing to go on leaves the typed figure.
 */
const MACRO_RULES = {
  'gold price (m usd) per ton': { live: ({ ounce }) => ounce && (ounce * TROY_OUNCES_PER_TON) / 1e6 },
  'gold reserves (b usd)': { both: ({ y }) => y('gold reserves (tons)') * y('gold price (m usd) per ton') / 1000 },
  'foreign reserves (b usd)': { both: ({ y }) => y('national reserves (b usd)') - y('gold reserves (b usd)') },
  'gold reserves (%)': { percent: true, both: ({ y }) => y('gold reserves (b usd)') / y('national reserves (b usd)') },
  'ex. rate': { live: ({ usdEgp }) => usdEgp },
  // A million dollars a ton is a dollar a gram, so this is $/g × EGP/$.
  'gold price 24k (egp) per gram': { both: ({ y }) => y('gold price (m usd) per ton') * y('ex. rate') },
  'min salary (usd)': { both: ({ y }) => y('min salary (egp)') / y('ex. rate') },
  'gdp (b usd)': {
    both: ({ y }) => y('gdp (b egp)') / y('ex. rate'),
    remarks: (r) => {
      const a = Number(r.y2014);
      const b = Number(r.y2026);
      if (!(a > 0 && b > 0)) return undefined;
      const cagr = (b / a) ** (1 / MACRO_YEARS) - 1;
      return `CAGR ${(cagr * 100).toFixed(2)}% a year over ${MACRO_YEARS} years`;
    },
  },
  'gasoline 80 price (egp)': { live: ({ fuel }) => fuel('b80') },
  'gasoline 92 price (egp)': { live: ({ fuel }) => fuel('b92') },
  'gasoline 95 price (egp)': { live: ({ fuel }) => fuel('b95') },
  'diesel price (egp)': { live: ({ fuel }) => fuel('diesel') },
  'car natural gas price (egp/m³)': { live: ({ fuel }) => fuel('cng') },
};

/** The Macro rows with their worked-out figures and Change worked out again. */
function liveMacro(rows) {
  if (!market.at && !market.loading) refreshMarket();
  const v = marketView();
  const fuelItems = (v.fuel && v.fuel.items) || [];
  const out = rows.map((r) => ({ ...r, worked: new Set() }));
  const byMetric = new Map(out.map((r) => [String(r.metric || '').trim().toLowerCase(), r]));
  const ruleOf = (r) => MACRO_RULES[String(r.metric || '').trim().toLowerCase()];
  const feeds = {
    ounce: v.gold ? v.gold.usd : null,
    usdEgp: v.fx && v.fx.rates ? v.fx.rates.usd : null,
    fuel: (id) => (fuelItems.find((f) => f.id === id) || {}).price,
  };

  for (const year of ['y2014', 'y2026']) {
    const y = (metric) => { const r = byMetric.get(metric); return r ? Number(r[year]) : NaN; };
    // In table order, so a row reads the worked figures of the rows above it.
    for (const r of out) {
      const rule = ruleOf(r);
      if (!rule) continue;
      const fn = rule.both || (year === 'y2026' && rule.live);
      if (!fn) continue;
      const value = fn({ ...feeds, y });
      if (!isNum(value)) continue;
      r[year] = value;
      r.worked.add(year);
    }
  }

  for (const r of out) {
    const rule = ruleOf(r);
    if (!rule) continue;
    if (rule.percent) r.percent = true;
    if (rule.remarks) {
      const text = rule.remarks(r);
      if (text !== undefined) { r.remarks = text; r.worked.add('remarks'); }
    }
    const base = Number(r.y2014);
    r.multiplier = base ? (Number(r.y2026) - base) / base : null;
  }
  return out;
}

function renderPrices() {
  const host = el('div', { id: 'prices-host' }, pricesBody());
  if (Date.now() - market.at > PRICE_REFRESH - 5000) refreshMarket();
  return host;
}

// --- Shell ------------------------------------------------------------------

function render({ toTop = false } = {}) {
  const scroll = window.scrollY;
  const active = document.activeElement;
  const cell = active && active.dataset ? active.dataset.cell : null;
  const caret = active && typeof active.selectionStart === 'number' ? active.selectionStart : null;

  $('#as-of').textContent = `as of ${asDate(state.balance.asOf)}`;

  const tabsBar = $('#tabs');
  tabsBar.replaceChildren();
  for (const tab of state.tabs) {
    const b = el('button', { type: 'button', textContent: tab.label, role: 'tab' });
    b.setAttribute('aria-selected', String(tab.id === activeTab));
    b.addEventListener('click', () => { activeTab = tab.id; render({ toTop: true }); });
    tabsBar.append(b);
  }

  const tab = state.tabs.find((t) => t.id === activeTab) || state.tabs[0];
  const content = $('#content');
  content.replaceChildren();

  if (tab.view === 'balance') {
    content.append(renderBalance());
  } else if (tab.view === 'prices') {
    content.append(renderPrices());
  } else {
    if (tab.summary === 'deposits') content.append(renderDepositsSummary());
    for (const name of tab.tables) content.append(renderTablePanel(name));
  }
  for (const row of content.querySelectorAll('tr.filter-row')) {
    const heading = row.previousElementSibling;
    if (!heading) continue;
    for (const th of row.children) th.style.top = `${heading.offsetHeight}px`;
  }

  if (toTop) {
    window.scrollTo({ top: 0 });
    return;
  }

  const again = cell ? document.querySelector(`[data-cell="${cell}"]`) : null;
  if (again) {
    // preventScroll matters: focusing an off-screen cell would scroll to it
    // and undo the position we are restoring on the next line.
    again.focus({ preventScroll: true });
    if (caret !== null && typeof again.setSelectionRange === 'function') {
      // Not every input type allows a selection range; losing the caret is
      // better than throwing here.
      try { again.setSelectionRange(caret, caret); } catch { /* ignore */ }
    }
  }
  window.scrollTo({ top: scroll });
}

// --- Keyboard navigation ----------------------------------------------------

/** The editable control in a cell, if it has one. */
const editorIn = (td) => (td ? td.querySelector('input, select') : null);

/**
 * Up and Down move to the same column in the row above or below, in the
 * order the rows are drawn, so a sorted or filtered table walks as it reads.
 * Calculated cells have nothing to focus, so the move skips past them.
 *
 * Without this a select changes its value and a date steps its day, which
 * quietly edits a figure when all that was meant was to move.
 */
function moveRow(e) {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
  // Alt+Down opens a select's list; Shift and Ctrl keep their own meanings.
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;

  const from = e.target;
  if (!from.matches || !from.matches('input, select')) return;
  const td = from.closest('td');
  const tr = td && td.parentElement;
  if (!tr || !tr.parentElement || tr.parentElement.tagName !== 'TBODY') return;

  e.preventDefault();
  const col = td.cellIndex;
  const step = e.key === 'ArrowUp' ? 'previousElementSibling' : 'nextElementSibling';
  for (let row = tr[step]; row; row = row[step]) {
    const to = editorIn(row.cells[col]);
    if (to) {
      to.focus();
      return;
    }
  }
}

// One listener for every table, in the capture phase so it runs before a
// select or date box acts on the key itself.
$('#content').addEventListener('keydown', moveRow, true);

function showLogin() {
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#password').value = '';
  $('#password').focus();
}

async function start() {
  state = await api('GET', '/api/data');
  // Every sign-in lands on the first tab, Live Prices.
  activeTab = state.tabs[0].id;
  // Every sign-in fetches prices afresh, even when the last load was moments
  // ago in this same page (an idle sign-out does not reload it). Until they
  // arrive the tab says "Loading prices…" rather than showing old figures.
  market.at = 0;
  refreshMarket();
  $('#login').hidden = true;
  $('#app').hidden = false;
  render({ toTop: true });
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#login-error').textContent = '';
  try {
    await api('POST', '/api/login', { password: $('#password').value });
    await start();
    // Not awaited: the page is usable while GitHub fetches. Only a real
    // sign-in does this, so reloading the page does not start another run.
    updatePrices({ atSignIn: true });
  } catch (err) {
    $('#login-error').textContent = err.message;
  }
});

$('#logout').addEventListener('click', async () => {
  await api('POST', '/api/logout').catch(() => {});
  showLogin();
});

(async () => {
  const { authed } = await api('GET', '/api/session').catch(() => ({ authed: false }));
  if (authed) await start().catch(showLogin);
  else showLogin();
})();
