/* Evidence charts drawn with Apache ECharts 6.

   Principles
   - A chart appears only beside a finding that cites rows of a complete, verified table, and only
     when the table's shape supports a clear comparison. Numbers alone are not a reason to chart.
   - One primary chart per finding paragraph; a table is charted at most once per answer.
   - The form is chosen from the data:
       two conditions per row, stated % with a meaningful zero, <= 8 rows -> paired columns
       two conditions per row, same direction   -> dumbbell (the size of each gap)
       two conditions per row, mixed directions -> slope (who moved which way)
       a quality metric and a cost/latency metric -> scatter with the efficient frontier
       several systems over the same rows (same unit) -> grouped columns (or dot rows / heatmap)
       one metric over rows -> sorted bars from zero (stated %) or a dot plot
   - Other suitable forms sit behind a quiet view menu; the default view is the chart only.
   - Values are exactly as printed; every item opens its source cell. EvidenceModel.chartPlan
     remains the safety gate (completeness, round-trip fidelity, units, merged cells).

   Minimal presentation
   - The card says one thing in words: a short takeaway computed from the table. No caption, subtitle or
     instructions; the data, legend, axes and units carry the rest.
   - A soft band marks the item the headline names (none when the headline counts rows); hover uses one
     neutral band over the whole item, its axis label included. Bands and marks are both hit targets.
   - Point series differ by marker shape as well as colour.
   - Restrained gradients on bars and columns only; dots stay solid. Columns under 8% of the axis are
     solid so they never vanish.
   - A compact tooltip names the item and lists its values exactly as printed (the value under the
     pointer is emphasised), placed clear of the item and its label. A single-metric bar list prints
     every name and value already, so it has no tooltip. Clicking a mark opens that exact source cell; clicking elsewhere on the item
     opens its primary cell. Arrow keys move the tooltip, Enter opens, Esc clears.
   - A single citation in the footer opens the table in the original paper.
   - Direction ("Lower is better") is stated only when every compared column header is an unambiguous
     lower-is-better measure. Attack or jailbreak success is not one: an attack paper may want it high. */
(function (root, factory) {
  root.EvidenceCharts = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const COST = /latenc|\btime\b|\(s\)|seconds?\b|\bms\b|cost|price|\$|tokens?\b|memory|gpu.?hours?/i;
  const COUNT = /number of|^#|\bcount\b|\bsize\b|^n$|samples|questions$/i;
  const LOWER_BETTER = /halluc|error|loss|latenc|\btime\b|cost|perplex|toxicity|\bwer\b/i;
  const QUALITY = /f1|accuracy|\bacc\b|score|success|exact|\bem\b|bleu|rouge|recall|precision|pass@/i;
  const STATE_LOWER = /\berror|\bloss\b|halluc|latenc|perplex|toxic|\bwer\b|\bcost\b/i;
  const HIGHER_WORDS = /accura|\bf1\b|precision|recall|detect|score|success|pass@/i;
  const SUMMARY = /^(?:avg\.?|average|mean|total|overall)\b/i;
  const MAX_PER_ANSWER = 3;
  const MAX_COLUMN_ROWS = 8;

  const esc = text => String(text).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const plain = text => String(text || '').replace(/\s*\/\s*/g, ' ').replace(/\s+/g, ' ').trim();
  const captionOf = table => (table.caption || '').replace(/^Table\s*[A-Za-z]?(?:\d+|[IVXL]+)[a-z]?\s*[:.]\s*/i, '').replace(/\.\s*$/, '');
  // Short paper name for the citation: the part before a colon, else the first words of the title.
  const shortTitle = title => { const t = plain(title); const head = t.split(':')[0].trim();
    const short = head && head.length <= 40 && head !== t ? head : t;
    return short.length <= 48 ? short : `${short.slice(0, short.lastIndexOf(' ', 47)).replace(/[\s,;:-]+$/, '')}…`; };
  const tableName = table => { const m = /^Table\s*([A-Za-z]?(?:\d+|[IVXL]+)[a-z]?)\b/i.exec(table.caption || ''); return m ? `Table ${m[1]}` : `Table ${table.table_id}`; };

  /* ---------- Choosing the form ---------- */

  // Repeated labels (e.g. one architecture under Std and Ctx chunking) become "label · variant".
  function compositeTable(EM, table) {
    const labels = table.rows.map(row => row.cells[0].text);
    if (new Set(labels).size === labels.length) return null;
    for (let column = 1; column < table.headers.length; column += 1) {
      const values = table.rows.map(row => row.cells[column]?.text || '');
      if (values.some(value => !value || EM.parseNumber(value))) continue;
      const joined = labels.map((label, i) => `${label} · ${values[i]}`);
      if (new Set(joined).size !== joined.length) continue;
      const variants = [...new Set(values)];
      if (variants.length > 4) continue;
      return {column, header: plain(table.headers[column].text), variants, table: {...table,
        rows: table.rows.map((row, i) => ({...row, baseLabel: labels[i], variant: values[i],
          cells: row.cells.map((cell, c) => c === 0 ? {...cell, text: joined[i]} : cell)}))}};
    }
    return null;
  }

  function decide(EM, table) {
    const none = reason => ({kind: null, reason, views: []});
    if (table.fidelity !== 'round_trip_ok') return none('The structured cells did not match the source text.');
    if (table.completeness !== 'complete_from_index') return none('Only some rows of the table are available.');
    let plan = EM.chartPlan(table), composite = null;
    if (!plan.eligible && /Row labels repeat/.test(plan.reason)) {
      composite = compositeTable(EM, table);
      if (composite) { table = composite.table; plan = EM.chartPlan(table); }
    }
    if (!plan.eligible) return none(plan.reason);
    // chartPlan keeps six value columns; a cost or latency column past them would be lost, so keep it.
    const costColumn = table.headers.findIndex((header, c) => c > 0 && COST.test(header.text) && !COUNT.test(plain(header.text)));
    if (plan.truncatedPanels && costColumn > 0 && !plan.panels.some(panel => panel.column === costColumn)) {
      const keep = [0, ...plan.panels.slice(0, 5).map(panel => panel.column), costColumn];
      table = {...table, headers: keep.map(c => table.headers[c]), rows: table.rows.map(row => ({...row, cells: keep.map(c => row.cells[c])}))};
      plan = EM.chartPlan(table);
      if (!plan.eligible) return none(plan.reason);
    }
    const rows = table.rows;
    const panels = plan.panels.map(panel => ({...panel, header: plain(panel.header),
      cost: COST.test(panel.header), count: COUNT.test(plain(panel.header)), lower: LOWER_BETTER.test(panel.header)}));
    let metrics = panels.filter(panel => !panel.count && !panel.cost);
    const costs = panels.filter(panel => panel.cost && !panel.count);
    const views = [];
    const add = (kind, label, ok, reason, data) => views.push({kind, label, eligible: Boolean(ok), reason, data});
    const base = {table, plan, composite, panels};
    const result = auto => ({...base, kind: auto, views, why: views.find(v => v.kind === auto).reason});

    // 1. Two conditions per row: exactly two comparable metric columns with the same unit.
    const sameUnit = metrics.length === 2 && metrics[0].percent === metrics[1].percent && !plan.category;
    if (sameUnit && rows.length >= 2 && rows.length <= 15) {
      const [A, B] = metrics;
      const values = rows.map(row => [row.cells[A.column].parsed.value, row.cells[B.column].parsed.value]);
      const deltas = values.map(([a, b]) => b - a);
      const ups = deltas.filter(d => d > 0).length, downs = deltas.filter(d => d < 0).length;
      const mixed = ups > 0 && downs > 0;
      const rank = list => list.map((v, i) => [v, i]).sort((x, y) => y[0] - x[0]).map(([, i]) => i);
      const rA = rank(values.map(v => v[0])), rB = rank(values.map(v => v[1]));
      const moved = rA.filter((index, position) => rB[position] !== index).length;
      const zero = A.unit?.zero && B.unit?.zero;
      const direction = ups && !downs ? `${B.header} is at least as high as ${A.header} on every row`
        : downs && !ups ? `${B.header} is at most ${A.header} on every row` : '';
      const data = {A, B};
      const columns = zero && rows.length <= MAX_COLUMN_ROWS;
      add('bars', 'Columns', zero, !zero ? 'No unit with a meaningful zero is stated, so bars from zero could mislead.'
        : rows.length > MAX_COLUMN_ROWS ? `Both columns state a percentage with a meaningful zero, but ${rows.length} rows make paired columns crowded.`
          : `Both columns state a percentage with a meaningful zero, so paired columns from zero compare each row's two values directly.`, data);
      add('dumbbell', 'Dumbbell', true, mixed
        ? 'Shows each gap, but rows move in different directions, which a slope chart shows more directly.'
        : `${direction}, so the question is how big each gap is. A dumbbell puts each row's two values on one line and sorts the rows, so every gap reads at a glance.`, data);
      add('slope', 'Slope', rows.length <= 10, rows.length > 10 ? 'Too many rows for a legible slope chart.'
        : mixed ? 'Rows move in different directions; a slope chart makes each direction visible.'
          : moved ? `Shows ${moved} rows swapping rank, but every row moves the same way, so gap size matters more than crossings.`
            : 'The lines would run nearly parallel, so a slope chart adds little.', data);
      return result(columns ? 'bars' : mixed ? 'slope' : 'dumbbell');
    }

    // 2. Quality against cost or latency: scatter with the efficient frontier.
    if (costs.length === 1 && metrics.length >= 1 && rows.length >= 4) {
      const y = metrics.find(panel => /f1/i.test(panel.header)) || metrics.find(panel => QUALITY.test(panel.header) && !panel.lower) || metrics[0];
      const x = costs[0];
      add('scatter', 'Trade-off scatter', true, `The table reports ${y.header} and ${x.header} for the same ${rows.length} configurations, so the finding is a trade-off. The line joins the configurations that no other beats on both; names appear on hover, not on the chart.`, {x, y, metrics});
      add('bars', `${y.header} only`, true, `Ranks configurations on ${y.header} alone, without the ${x.header} trade-off.`, {panel: y});
      return result('scatter');
    }

    // 3. Several systems over the same rows, same unit.
    // A summary column (Average, Total) repeats the others; leave it out when enough columns remain.
    if (metrics.filter(panel => !SUMMARY.test(panel.header)).length >= 3) metrics = metrics.filter(panel => !SUMMARY.test(panel.header));
    const groupUnit = metrics.length >= 3 && new Set(metrics.map(panel => panel.percent)).size === 1;
    if (groupUnit && rows.length <= 10) {
      const zero = metrics.every(panel => panel.unit?.zero);
      const data = {series: metrics};
      const noun = plain(table.headers[0].text).toLowerCase() || 'row';
      add('grouped', 'Grouped columns', zero && rows.length * metrics.length <= 40, zero
        ? `${metrics.length} columns share a stated percentage scale with a meaningful zero, so columns grouped by ${noun} compare them directly.`
        : 'No shared unit with a meaningful zero, so bars from zero could mislead.', data);
      add('multidot', 'Dot plot', true, zero
        ? `Places each ${noun}'s ${metrics.length} values on one line, which separates close values better than bars.`
        : `The ${metrics.length} columns share a scale but state no unit with a meaningful zero, so each ${noun} shows its values as dots on one line instead of bars from zero.`, data);
      add('heatmap', 'Heatmap', true, 'Shows every value at once as shaded cells; useful for scanning the whole grid.', data);
      return result(views[0].eligible ? 'grouped' : 'multidot');
    }

    // 4. One metric over rows.
    if (metrics.length >= 1 && rows.length >= 3) {
      const panel = metrics[0];
      add('bars', 'Sorted bars', panel.unit?.zero, panel.unit?.zero ? `${panel.header} is a stated percentage, so sorted bars from zero rank the rows honestly.`
        : 'No unit with a meaningful zero is stated, so bars could exaggerate differences.', {panel});
      add('dots', 'Dot plot', true, 'Places each row on a common scale without implying a zero.', {panel});
      return result(views[0].eligible ? 'bars' : 'dots');
    }
    return none(metrics.length ? 'Too few rows to compare.' : 'The numeric columns are counts or costs only, which do not support a finding on their own.');
  }

  /* ---------- Tokens ---------- */

  // Series colours validated with the data-viz palette checks: light on white, dark on the app's blue surface.
  function palette(width) {
    const css = getComputedStyle(document.documentElement);
    const bg = css.getPropertyValue('--surface').trim() || '#ffffff';
    const m = /#([0-9a-f]{6})/i.exec(bg);
    const n = m ? parseInt(m[1], 16) : 0xffffff;
    const dark = ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 < 128;
    const width_ = width || 700;
    return dark ? {dark, width: width_, surface: bg, text: '#ffffff', text2: 'rgba(255,255,255,.88)', muted: 'rgba(255,255,255,.72)',
      grid: 'rgba(255,255,255,.10)', axis: 'rgba(255,255,255,.26)', track: 'rgba(255,255,255,.12)', quiet: 'rgba(255,255,255,.42)',
      series: ['#6d8cfd', '#059eb1', '#c480d4', '#1ea28f'], tints: ['#9fb2fb', '#5fbccb', '#d6aee2', '#6cc2b4'],
      pairA: {top: '#3fd0f2', base: '#059eb1'}, pairB: {top: '#b8c8ff', mid: '#6d8cfd', base: '#6d8cfd'},
      feature: 'rgba(255,255,255,.10)', featureHover: 'rgba(255,255,255,.15)', hover: 'rgba(255,255,255,.06)', halo: 'rgba(255,255,255,.16)', haloRing: 'rgba(255,255,255,.45)'}
      : {dark, width: width_, surface: '#ffffff', text: '#101a2a', text2: '#26364c', muted: '#536882',
        grid: 'rgba(16,26,42,.09)', axis: 'rgba(16,26,42,.18)', track: '#eef2f7', quiet: '#aab6c8',
        series: ['#174cba', '#0878a5', '#354576', '#4e708b'],
        tints: ['#7b95d0', '#71a9c1', '#8493b9', '#7f9aad'],
        columnTints: ['#94b6f2', '#8dcde9', '#8a9ac1', '#b3cbdc'],
        pairA: {top: '#0878a5', base: '#0878a5', soft: '#93d3ef'},
        pairB: {top: '#174cba', base: '#174cba', soft: '#91b2f0'},
        feature: 'rgba(30,73,226,.07)', featureHover: 'rgba(30,73,226,.11)', hover: 'rgba(15,23,42,.045)', halo: 'rgba(30,73,226,.07)', haloRing: 'rgba(30,73,226,.35)'};
  }
  const FONT = 'Inter, "RI Sans Fallback", "Segoe UI", system-ui, sans-serif';
  const CLEAR = 'rgba(255,255,255,0)';
  const SOLID_BELOW = 0.08; // columns shorter than 8% of the axis are solid so they stay visible
  const rgba = (hex, a) => { const m = /^#([0-9a-f]{6})$/i.exec(hex); if (!m) return hex; const v = parseInt(m[1], 16); return `rgba(${v >> 16},${(v >> 8) & 255},${v & 255},${a})`; };
  const grad = (stops, horizontal) => new echarts.graphic.LinearGradient(0, 0, horizontal ? 1 : 0, horizontal ? 0 : 1, stops.map(([offset, color]) => ({offset, color})));
  const columnFill = (value, max, c) => {
    if (value < max * SOLID_BELOW) return c.mid || c.top;
    if (c.soft) return grad([[0, c.base], [1, c.soft]]);  // deepest at the value end
    return grad(c.mid ? [[0, c.top], [0.45, c.mid], [1, rgba(c.base, 0.3)]] : [[0, c.top], [1, rgba(c.base, 0.3)]]);
  };
  const columnStyle = (P, value, max, c, radius) => {
    const color = columnFill(value, max, c);
    if (P.dark) return {color, borderRadius: [radius, radius, 0, 0]};
    const edge = value >= max * SOLID_BELOW ? {borderWidth: 1, borderColor: rgba(c.base, 0.32)} : {};
    return {color, borderRadius: [3, 3, 0, 0], ...edge};
  };
  const seriesColumn = (P, k) => ({top: P.series[k % 4], base: P.series[k % 4], soft: P.columnTints?.[k % 4]});
  const swatch = (c, shape) => (['dot', 'line', 'sq', 'dia', 'tri'].includes(shape) ? {shape, css: `background:${c.top || c}`}
    : {shape: 'square', css: `background:linear-gradient(180deg, ${c.soft ? c.base : c.top || c}, ${c.soft || rgba(c.base || c, 0.35)})`});
  // Point series differ by shape as well as colour, so identity never rests on colour alone.
  const SHAPES = [{symbol: 'circle', css: 'dot', size: 13}, {symbol: 'rect', css: 'sq', size: 11}, {symbol: 'diamond', css: 'dia', size: 16}, {symbol: 'triangle', css: 'tri', size: 15}];
  const shapeOf = k => SHAPES[k % SHAPES.length];

  /* ---------- Words and numbers (all computed from the table) ---------- */

  const NUMW = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  const numWord = n => NUMW[n] || String(n);
  const plural = w => { const s = plain(w).toLowerCase() || 'row'; return /s$/.test(s) ? s : /[^aeiou]y$/.test(s) ? `${s.slice(0, -1)}ies` : `${s}s`; };
  const singular = w => plain(w) || 'Row';
  const noUnit = s => plain(s).replace(/\s*\([^)]*\)\s*$/, '').trim();
  const lowerWords = s => (s.split(' ').every(w => /^[A-Z][a-z]+$/.test(w)) ? s.toLowerCase() : s);
  const listText = xs => (xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
  const stated = panels => panels.length > 0 && panels.every(p => STATE_LOWER.test(p.header) && !HIGHER_WORDS.test(p.header));
  const decimalsOf = cells => Math.max(0, ...cells.map(cell => cell.parsed?.decimals ?? 0));
  const gapText = (v, cells, percent) => `${Math.abs(v).toFixed(decimalsOf(cells))}${percent ? ' percentage points' : ''}`;
  const value = (row, panel) => row.cells[panel.column].parsed.value;
  const cellOf = (row, panel) => row.cells[panel.column];
  // Axis range: 0..100 for stated percentages, from zero for other zero units, otherwise nice bounds around the data.
  function niceRange(values, zero, percent) {
    const max = Math.max(...values), min = Math.min(...values);
    const step = x => { const p = 10 ** Math.floor(Math.log10(x || 1)); const f = x / p; return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p; };
    if (zero && percent && max > 60) return {min: 0, max: 100, interval: 25};
    if (zero) { const s = step(max / 4); return {min: 0, max: Math.ceil(max / s) * s, interval: s}; }
    const s = step((max - min || Math.abs(max) || 1) / 5); const dp = Math.max(0, -Math.floor(Math.log10(s)));
    let lo = +(Math.floor(min / s) * s).toFixed(dp), hi = +(Math.ceil(max / s) * s).toFixed(dp);
    if (lo === hi) { lo -= s; hi += s; }
    return {min: lo, max: hi, interval: s, startsAt: lo};
  }

  /* ---------- Shared pieces ---------- */

  const valueAxis = (P, extra = {}) => ({type: 'value', z: 1, axisLine: {show: false}, axisTick: {show: false},
    splitLine: {lineStyle: {color: P.grid}}, axisLabel: {color: P.muted, fontSize: 11.5, fontFamily: FONT}, ...extra});
  // One band per item covering its whole slot, its axis label included: a large hit target, the same for every
  // row or column chart. Marks above it are hit targets too, so a click on a mark opens that exact cell.
  function bandSeries(P, dim, n, featured, valueAt) {
    return {type: 'custom', z: 0, cursor: 'pointer', data: Array.from({length: n}, (_, i) => (dim === 'x' ? [i, valueAt] : [valueAt, i])), encode: {x: 0, y: 1},
      renderItem: (params, api) => {
        const i = dim === 'x' ? api.value(0) : api.value(1); const c = api.coord([api.value(0), api.value(1)]);
        const bw = dim === 'x' ? api.size([1, 0])[0] : api.size([0, 1])[1];
        const shape = dim === 'x' ? {x: c[0] - bw / 2 + 4, y: 2, width: bw - 8, height: api.getHeight() - 4, r: 10}
          : {x: 0, y: c[1] - bw / 2 + 2, width: api.getWidth(), height: bw - 4, r: 10};
        const on = i === featured;
        return {type: 'rect', shape, style: {fill: on ? P.feature : CLEAR}, emphasis: {style: {fill: on ? P.featureHover : P.hover}}};
      }};
  }
  const bold = (P, size = 12.5) => ({b: {color: P.text, fontWeight: 650, fontSize: size, fontFamily: FONT}, m: {color: P.muted, fontSize: size, fontFamily: FONT}});
  const columnAxis = (P, labels, featured, isSummary) => ({type: 'category', z: 1, data: labels, axisLine: {lineStyle: {color: P.axis}}, axisTick: {show: false},
    axisLabel: {color: P.text2, fontSize: 12.5, fontFamily: FONT, margin: 12, interval: 0, width: Math.max(60, (P.width - 60) / labels.length - 10), overflow: 'break', rich: bold(P),
      formatter: (v, i) => (i === featured ? `{b|${v}}` : isSummary && isSummary(i) ? `{m|${v} (paper)}` : v)}});
  const rowAxis = (P, labels, featured) => ({type: 'category', z: 1, data: labels, inverse: true, axisLine: {show: false}, axisTick: {show: false},
    axisLabel: {color: P.text2, fontSize: 12.5, fontFamily: FONT, margin: 14, interval: 0, width: Math.min(200, P.width * 0.28), overflow: 'truncate', rich: bold(P),
      formatter: (v, i) => (i === featured ? `{b|${v}}` : v)}});

  // Many-measure tables: the row that is strictly highest on every measure, else the row with the most wins.
  function leaderOf(rows, series, isSummary) {
    const body = rows.map((row, i) => i).filter(i => !isSummary(i));
    const wins = body.map(i => series.filter(p => body.every(j => j === i || value(rows[i], p) > value(rows[j], p))).length);
    const best = wins.indexOf(Math.max(...wins));
    return {index: body[best], wins: wins[best], all: wins[best] === series.length};
  }

  /* ---------- Views: each returns an ECharts option plus the story that the figure tells around it ---------- */

  function optionFor(decision, viewKind, P) {
    const {table} = decision;
    const view = decision.views.find(v => v.kind === viewKind);
    const label = row => row.cells[0].text;
    const noun = plural(table.headers[0]?.text);
    const rowWord = singular(table.headers[0]?.text);
    const base = {animationDuration: 450, animationEasing: 'cubicOut', animationDurationUpdate: 300, textStyle: {fontFamily: FONT}};
    // marks: {seriesIndex: panel} for series whose data index is the row; panel null = same row, primary cell.
    const bandHit = (rows, marks = {}) => ({rows,
      rowOf: p => (p.seriesIndex === 0 || p.seriesIndex in marks ? p.dataIndex : null),
      cellAt: p => (marks[p.seriesIndex] ? cellOf(rows[p.dataIndex], marks[p.seriesIndex]) : null),
      mark: i => [{type: 'highlight', seriesIndex: 0, dataIndex: i}], tipAt: i => ({type: 'showTip', seriesIndex: 0, dataIndex: i})});
    const quiet = {emphasis: {disabled: true}, cursor: 'pointer'};  // marks keep their look; the band shows hover

    // Two conditions per row: paired columns (default), dumbbell or slope share one story.
    if (view.data.A) {
      const {A, B} = view.data;
      const percent = Boolean(A.percent || A.unit?.zero);
      const ordered = [...table.rows].sort((x, y) => value(y, B) - value(x, B) || value(y, A) - value(x, A));
      const gaps = ordered.map(row => value(row, B) - value(row, A));
      const featured = -1;  // the headline counts rows, so no single row is singled out
      const ups = gaps.filter(g => g > 0).length, downs = gaps.filter(g => g < 0).length, n = ordered.length;
      const headline = ups && downs ? `${B.header} is higher than ${A.header} for ${ups} of ${n} ${noun}, lower for ${downs}`
        : ups ? `${B.header} is higher than ${A.header} for ${ups} of ${n} ${noun}`
          : downs ? `${B.header} is lower than ${A.header} for ${downs} of ${n} ${noun}` : `${B.header} and ${A.header} are equal for all ${n} ${noun}`;
      const cA = viewKind === 'bars' ? P.pairA : {top: P.series[1], base: P.series[1]};
      const cB = viewKind === 'bars' ? P.pairB : {top: P.series[0], base: P.series[0]};
      const dots = viewKind === 'dumbbell';
      const story = {headline, featured, lowerBetter: stated([A, B]),
        legend: [{name: A.header, ...swatch(cA, viewKind === 'bars' ? 'square' : 'dot')}, {name: B.header, ...swatch(cB, viewKind === 'bars' ? 'square' : dots ? 'dia' : 'dot')}],
        name: i => label(ordered[i]),
        stats: i => [[cA.top, A, cellOf(ordered[i], A), viewKind === 'bars' ? 'sq' : 'dot'], [viewKind === 'bars' ? cB.mid : cB.top, B, cellOf(ordered[i], B), viewKind === 'bars' ? 'sq' : dots ? 'dia' : 'dot']],
        primary: i => cellOf(ordered[i], B), order: ordered, peak: j => Math.max(value(ordered[j], A), value(ordered[j], B)), ...bandHit(ordered, viewKind === 'bars' ? {1: A, 2: B} : {2: A, 3: B})};
      const range = niceRange(ordered.flatMap(row => [value(row, A), value(row, B)]), A.unit?.zero && B.unit?.zero, percent);
      const fmt = v => `${v}${percent ? '%' : ''}`;

      if (viewKind === 'bars') {
        const max = range.max;
        return {story, height: 300, option: {...base,
          grid: {left: 44, right: 8, top: 16, bottom: 34},
          xAxis: columnAxis(P, ordered.map(label), featured), yAxis: valueAxis(P, {...range, axisLabel: {color: P.muted, fontSize: 11.5, fontFamily: FONT, formatter: fmt}}),
          series: [
            bandSeries(P, 'x', n, featured, range.min),
            {type: 'bar', name: A.header, ...quiet, z: 2, barMaxWidth: 20, barGap: '20%', barCategoryGap: '38%', itemStyle: {borderRadius: [6, 6, 0, 0]},
              data: ordered.map(row => ({value: value(row, A), itemStyle: columnStyle(P, value(row, A), max, cA, 6)}))},
            {type: 'bar', name: B.header, ...quiet, z: 2, barMaxWidth: 20, itemStyle: {borderRadius: [6, 6, 0, 0]},
              data: ordered.map(row => (value(row, A) === 0 && value(row, B) === 0
                ? {value: 0, label: {show: true, position: 'top', distance: 6, offset: [-12, 0], formatter: `${cellOf(row, B).text.replace(/\s+/g, '')} both`, color: P.muted, fontSize: 11.5, fontFamily: FONT}}
                : {value: value(row, B), itemStyle: columnStyle(P, value(row, B), max, cB, 6)}))},
          ]}};
      }
      if (viewKind === 'dumbbell') {
        return {story, height: Math.max(220, n * 44 + 50), option: {...base,
          grid: {left: 8, right: 24, top: 4, bottom: 28, containLabel: true},
          xAxis: valueAxis(P, {...range, axisLabel: {color: P.muted, fontSize: 11.5, fontFamily: FONT, formatter: fmt}}),
          yAxis: rowAxis(P, ordered.map(label), featured),
          series: [
            bandSeries(P, 'y', n, featured, range.min),
            {type: 'custom', silent: true, z: 1, data: ordered.map((row, i) => [value(row, A), value(row, B), i]), encode: {x: [0, 1], y: 2},
              renderItem: (params, api) => {
                const p1 = api.coord([api.value(0), api.value(2)]), p2 = api.coord([api.value(1), api.value(2)]);
                if (Math.abs(p2[0] - p1[0]) < 1) return {type: 'group', children: []};
                return {type: 'line', shape: {x1: p1[0], y1: p1[1], x2: p2[0], y2: p2[1]}, style: {lineWidth: 5, lineCap: 'round',
                  stroke: new echarts.graphic.LinearGradient(p1[0], 0, p2[0], 0, [{offset: 0, color: rgba(cA.top, 0.35)}, {offset: 1, color: rgba(cB.top, 0.55)}], true)}};
              }},
            // Equal values: the first marker becomes a ring around the second, so neither is hidden.
            {type: 'scatter', ...quiet, z: 3, symbolSize: 12, itemStyle: {color: cA.top, borderColor: P.surface, borderWidth: 2},
              data: ordered.map((row, i) => (value(row, A) === value(row, B) ? {value: [value(row, A), i], symbolSize: 24, itemStyle: {color: CLEAR, borderColor: cA.top, borderWidth: 2}} : [value(row, A), i]))},
            {type: 'scatter', ...quiet, z: 4, symbol: 'diamond', symbolSize: 16, itemStyle: {color: cB.top, borderColor: P.surface, borderWidth: 2}, data: ordered.map((row, i) => [value(row, B), i])},
          ]}};
      }
      // Slope: one line per row; the line is the hit target.
      const rows = table.rows;
      const slopeStory = {...story, featured: rows.indexOf(ordered[featured]), order: rows,
        name: i => label(rows[i]), stats: i => story.stats(ordered.indexOf(rows[i])), primary: i => cellOf(rows[i], B),
        rowOf: p => (p.seriesIndex >= 0 && p.seriesIndex < rows.length ? p.seriesIndex : null),
        cellAt: p => (p.dataIndex === 0 ? cellOf(rows[p.seriesIndex], A) : p.dataIndex === 1 ? cellOf(rows[p.seriesIndex], B) : null),
        mark: i => [{type: 'highlight', seriesIndex: i}], tipAt: i => ({type: 'showTip', seriesIndex: i, dataIndex: 1}), rows};
      const all = rows.flatMap(row => [value(row, A), value(row, B)]);
      return {story: slopeStory, height: Math.max(300, rows.length * 36 + 80), option: {...base,
        grid: {left: 70, right: 70, top: 36, bottom: 16},
        xAxis: {type: 'category', z: 1, data: [A.header, B.header], boundaryGap: false, position: 'top', axisLine: {show: false}, axisTick: {show: false},
          axisLabel: {color: P.muted, fontSize: 12, fontWeight: 600, margin: 14, fontFamily: FONT}},
        yAxis: valueAxis(P, {...niceRange(all, false), show: false}),
        series: rows.map(row => {
          const on = row === ordered[featured];
          return {type: 'line', cursor: 'pointer', triggerLineEvent: true, symbol: 'circle', symbolSize: on ? 10 : 8, z: on ? 3 : 2, lineStyle: {width: on ? 3 : 1.8, color: on ? cB.top : rgba(cB.top, 0.45)},
            itemStyle: {color: on ? cB.top : rgba(cB.top, 0.6), borderColor: P.surface, borderWidth: 1.5},
            emphasis: {lineStyle: {width: 3.4, color: cB.top}, itemStyle: {color: cB.top}},
            data: [value(row, A), value(row, B)]};
        })}};
    }

    if (viewKind === 'scatter') {
      const {x, y} = view.data;
      const comp = decision.composite;
      const rows = table.rows;
      const pts = rows.map((row, i) => ({i, row, x: value(row, x), y: value(row, y)}));
      const yBetter = (a, b) => (y.lower ? a < b : a > b);
      // Efficient frontier: no other configuration is both at least as low on x and at least as good on y (and better on one).
      const beats = (q, p) => q.x <= p.x && (y.lower ? q.y <= p.y : q.y >= p.y) && (q.x < p.x || q.y !== p.y);
      const frontier = pts.filter(p => !pts.some(q => q !== p && beats(q, p))).sort((p, q) => p.x - q.x);
      const onFrontier = new Set(frontier.map(p => p.i));
      const best = pts.reduce((m, p) => (yBetter(p.y, m.y) ? p : m), pts[0]);
      const tol = Math.abs(best.y) * 0.025;
      const balance = frontier.find(p => Math.abs(best.y - p.y) <= tol) || best;
      const name = p => (comp ? `${p.row.baseLabel} · ${p.row.variant}` : label(p.row));
      const variants = comp ? comp.variants : [null];
      const colorOf = p => { const k = Math.max(0, variants.indexOf(comp ? p.row.variant : null)); return onFrontier.has(p.i) ? P.series[k % 4] : P.tints[k % 4]; };
      const unitM = /\(([^)]{1,4})\)\s*$/.exec(x.header); const unit = unitM ? unitM[1] : '';
      const xDec = decimalsOf(rows.map(row => cellOf(row, x))), yDec = decimalsOf(rows.map(row => cellOf(row, y)));
      const dy = Math.abs(best.y - balance.y).toFixed(yDec), dx = Math.abs(best.x - balance.x).toFixed(xDec);
      const amount = unit === '$' ? `$${dx}` : `${dx}${unit ? ` ${unit}` : ''}`;
      const yPoints = y.percent || y.unit?.zero ? 'percentage points' : 'points';
      const headline = balance !== best ? `Giving up ${dy} ${yPoints} of ${y.header} saves ${amount} of ${lowerWords(noUnit(x.header))}`
        : `${name(best).length <= 48 ? name(best) : 'The top setup'} has the best ${y.header} and nothing beats it on both measures`;
      const xRange = niceRange(pts.map(p => p.x), false), yRange = niceRange(pts.map(p => p.y), false);
      const kOf = p => Math.max(0, variants.indexOf(comp ? p.row.variant : null));
      const story = {headline, featured: balance.i, lowerBetter: false,
        legendTitle: comp ? comp.header : '',
        legend: [...(comp ? comp.variants.map((v, k) => ({name: v, group: true, ...swatch(P.series[k % 4], shapeOf(k).css)})) : [{name: 'Efficient option', ...swatch(P.series[0], 'dot')}]),
          {name: 'Best trade-offs', ...swatch(rgba(P.series[0], 0.55), 'line')}],
        name: i => (comp ? pts[i].row.baseLabel : label(pts[i].row)),
        detail: i => (comp ? `${comp.header}: ${pts[i].row.variant}` : ''),
        stats: i => [[colorOf(pts[i]), y, cellOf(pts[i].row, y), shapeOf(kOf(pts[i])).css], [null, x, cellOf(pts[i].row, x)]],
        primary: i => cellOf(pts[i].row, y), order: rows, rows, keyOrder: [...pts].sort((a, b) => a.x - b.x).map(p => p.i),
        rowOf: p => (p.seriesIndex === 2 ? p.dataIndex : null), mark: i => [{type: 'highlight', seriesIndex: 2, dataIndex: i}],
        tipAt: i => ({type: 'showTip', seriesIndex: 2, dataIndex: i})};
      // Tooltip placement: of four spots around the point, take the one hiding the least. The hovered point
      // and the two ringed points weigh most; points along the trade-off line count too.
      let chartRef = null;
      const place = (point, params, dom, rect, size) => {
        const [w, h] = size.contentSize, [W, H] = size.viewSize, g = 14;
        const px = q => chartRef.convertToPixel({seriesIndex: 2}, [q.x, q.y]);
        const marks = !chartRef ? [] : [...pts.map(q => [...px(q), q.i === params.dataIndex ? 20 : q === best || q === balance ? 6 : 1]),
          ...frontier.slice(1).flatMap((q, j) => { const a = px(frontier[j]), b = px(q); return [0.25, 0.5, 0.75].map(t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, 1]); })];
        const near = [[point[0] + g, point[1] - h / 2], [point[0] - w - g, point[1] - h / 2], [point[0] - w / 2, point[1] - h - g], [point[0] - w / 2, point[1] + g]];
        // Keep it inside the plot, clear of the axes and their labels, when it fits there.
        const [x0, y0] = chartRef ? chartRef.convertToPixel({seriesIndex: 2}, [xRange.min, yRange.max]) : [4, 4];
        const [x1, y1] = chartRef ? chartRef.convertToPixel({seriesIndex: 2}, [xRange.max, yRange.min]) : [W - 4, H - 4];
        const box = x1 - x0 > w + 8 && y1 - y0 > h + 8 ? [x0 + 4, y0 + 4, x1 - w - 4, y1 - h - 4] : [4, 4, W - w - 4, H - h - 4];
        const grid = Array.from({length: 13}, (_, a) => a).flatMap(a => Array.from({length: 9}, (_, b) => [box[0] + a * (box[2] - box[0]) / 12, box[1] + b * (box[3] - box[1]) / 8]));
        const spots = [...near, ...grid].map(([sx, sy]) => [Math.max(box[0], Math.min(box[2], sx)), Math.max(box[1], Math.min(box[3], sy))]);
        const hides = ([sx, sy]) => marks.reduce((sum, [mx, my, wt]) => sum + (mx > sx - 14 && mx < sx + w + 14 && my > sy - 14 && my < sy + h + 14 ? wt : 0), 0);
        const far = ([sx, sy]) => Math.hypot(sx + w / 2 - point[0], sy + h / 2 - point[1]);
        const cover = spot => hides(spot) * 1000 + far(spot);
        return spots.reduce((bestSpot, s) => (cover(s) < cover(bestSpot) ? s : bestSpot), spots[0]);
      };
      return {story, height: 380, place, bind: chart => { chartRef = chart; }, option: {...base,
        grid: {left: 8, right: 28, top: 40, bottom: 40, containLabel: true},
        xAxis: valueAxis(P, {...xRange, name: `${x.header}${x.lower ? '  ·  lower is better' : ''}`, nameLocation: 'middle', nameGap: 28, nameTextStyle: {color: P.muted, fontSize: 11.5, fontFamily: FONT}}),
        yAxis: valueAxis(P, {...yRange, name: `${y.lower ? '↓ Lower' : '↑ Higher'} ${y.header}`, nameLocation: 'end', nameGap: 14, nameTextStyle: {color: P.muted, fontSize: 11.5, fontFamily: FONT, align: 'left'}}),
        series: [
          {type: 'line', silent: true, z: 1, symbol: 'none', data: frontier.map(p => [p.x, p.y]),
            lineStyle: {width: 2, color: grad([[0, rgba(P.series[1], 0.5)], [1, rgba(P.series[0], 0.5)]], true)}},
          // Both ends of the headline's comparison carry a ring.
          {type: 'scatter', silent: true, z: 2, symbolSize: 36, data: (balance === best ? [best] : [balance, best]).map(p => [p.x, p.y]), itemStyle: {color: P.halo, borderColor: P.haloRing, borderWidth: 1}},
          {type: 'scatter', z: 3, cursor: 'pointer', emphasis: {scale: 1.3},
            data: pts.map(p => { const s = shapeOf(kOf(p)); return {value: [p.x, p.y], symbol: s.symbol, symbolSize: s.size + (onFrontier.has(p.i) ? 5 : 1), itemStyle: {color: colorOf(p), borderColor: P.surface, borderWidth: 2}}; })},
        ]}};
    }

    if (viewKind === 'grouped' || viewKind === 'multidot' || viewKind === 'heatmap') {
      const series = view.data.series;
      const rows = table.rows;
      const isSummary = i => SUMMARY.test(label(rows[i]));
      const lead = leaderOf(rows, series, isSummary);
      const featured = lead.index;
      const zero = series.every(p => p.unit?.zero), percent = series.every(p => p.percent || p.unit?.zero);
      const lowerBetter = stated(series);
      const headline = lead.all ? `${label(rows[featured])} is highest across all ${numWord(series.length)} measures${lowerBetter ? ', where lower is better' : ''}`
        : lead.wins > 0 ? `${label(rows[featured])} is highest on ${lead.wins} of ${series.length} measures${lowerBetter ? ', where lower is better' : ''}` : captionOf(table) || tableName(table);
      const topOf = row => series.reduce((a, p) => (value(row, p) > value(row, a) ? p : a));
      const story = {headline, featured, lowerBetter,
        legend: series.map((p, k) => ({name: p.header, ...swatch(viewKind === 'grouped' ? seriesColumn(P, k) : P.series[k % 4], viewKind === 'grouped' ? 'square' : viewKind === 'multidot' ? shapeOf(k).css : 'dot')})),
        name: i => label(rows[i]), detail: i => (isSummary(i) ? 'The paper’s own summary row' : ''),
        stats: i => series.map((p, k) => [P.series[k % 4], p, cellOf(rows[i], p), viewKind === 'grouped' ? 'sq' : viewKind === 'multidot' ? shapeOf(k).css : 'dot']),
        primary: i => cellOf(rows[i], topOf(rows[i])), order: rows, peak: j => Math.max(...series.map(p => value(rows[j], p))),
        ...bandHit(rows, Object.fromEntries(series.map((p, k) => [k + (viewKind === 'multidot' ? 2 : 1), p])))};
      const all = rows.flatMap(row => series.map(p => value(row, p)));
      const range = niceRange(all, zero, percent);
      const fmt = v => `${v}${percent && zero ? '%' : ''}`;
      if (viewKind === 'grouped') {
        return {story, height: 320, option: {...base,
          grid: {left: 44, right: 8, top: 16, bottom: 34},
          xAxis: columnAxis(P, rows.map(label), featured, isSummary), yAxis: valueAxis(P, {...range, axisLabel: {color: P.muted, fontSize: 11.5, fontFamily: FONT, formatter: fmt}}),
          series: [
            bandSeries(P, 'x', rows.length, featured, range.min),
            ...series.map((p, k) => ({type: 'bar', name: p.header, ...quiet, z: 2, barMaxWidth: 16, barGap: '25%',
              data: rows.map((row, i) => ({value: value(row, p), itemStyle: {...columnStyle(P, value(row, p), range.max, seriesColumn(P, k), 5), opacity: isSummary(i) ? (P.dark ? 0.5 : 0.78) : 1}}))})),
          ]}};
      }
      if (viewKind === 'multidot') {
        return {story, height: Math.max(220, rows.length * 46 + 60), option: {...base,
          grid: {left: 8, right: 24, top: 4, bottom: 28, containLabel: true},
          xAxis: valueAxis(P, {...range, axisLabel: {color: P.muted, fontSize: 11.5, fontFamily: FONT, formatter: fmt}}),
          yAxis: rowAxis(P, rows.map(label), featured),
          series: [
            bandSeries(P, 'y', rows.length, featured, range.min),
            {type: 'custom', silent: true, z: 1, data: rows.map((row, i) => [range.min, i]), encode: {x: 0, y: 1}, renderItem: (params, api) => {
              const yy = api.coord([api.value(0), api.value(1)])[1]; const cs = params.coordSys;
              return {type: 'line', shape: {x1: cs.x, y1: yy, x2: cs.x + cs.width, y2: yy}, style: {stroke: P.grid, lineWidth: 1}};
            }},
            ...series.map((p, k) => ({type: 'scatter', name: p.header, ...quiet, z: 3 + k, symbol: shapeOf(k).symbol, symbolSize: shapeOf(k).size, itemStyle: {color: P.series[k % 4], borderColor: P.surface, borderWidth: 2},
              data: rows.map((row, i) => [value(row, p), i])})),
          ]}};
      }
      // Heatmap: a cell is the hit target; hovering inspects its row and clicking opens that exact cell.
      const data = [];
      rows.forEach((row, r) => series.forEach((p, c) => data.push({value: [c, r, value(row, p)]})));
      const k = series.length;
      return {story: {...story, legend: [], noTip: true, rowOf: p => (p.seriesIndex === 0 ? Math.floor(p.dataIndex / k) : null), cellAt: p => cellOf(rows[Math.floor(p.dataIndex / k)], series[p.dataIndex % k]),
        mark: i => [{type: 'highlight', seriesIndex: 0, dataIndex: series.map((_, c) => i * k + c)}], tipAt: i => ({type: 'showTip', seriesIndex: 0, dataIndex: i * k + k - 1})},
      height: Math.max(220, rows.length * 46 + 70), option: {...base,
        grid: {left: 8, right: 12, top: 8, bottom: 8, containLabel: true},
        xAxis: {type: 'category', data: series.map(p => p.header), position: 'top', axisLine: {show: false}, axisTick: {show: false},
          axisLabel: {color: P.muted, fontSize: 11.5, fontFamily: FONT, interval: 0, width: 100, overflow: 'break'}},
        yAxis: rowAxis(P, rows.map(label), featured),
        visualMap: {show: false, min: Math.min(...all), max: Math.max(...all), inRange: {color: P.dark ? ['#1a4aa3', '#6d8cfd'] : ['#f1f5fb', '#7d97e8']}},
        series: [{type: 'heatmap', cursor: 'pointer', data, itemStyle: {borderColor: P.surface, borderWidth: 3, borderRadius: 6},
          emphasis: {itemStyle: {borderColor: P.text, borderWidth: 1.5}},
          label: {show: true, fontSize: 11.5, fontFamily: FONT, color: P.text, formatter: p => cellOf(rows[p.value[1]], series[p.value[0]]).text}}]}};
    }

    // Single metric: sorted bar list from zero (stated %) or dot rows.
    const panel = view.data.panel;
    const percent = Boolean(panel.percent || panel.unit?.zero);
    const ordered = [...table.rows].sort((x, y) => (value(y, panel) - value(x, panel)) * (panel.lower ? -1 : 1));
    const bars = viewKind === 'bars';
    const n = ordered.length;
    const top = ordered[0], next = ordered[1];
    const gap = value(top, panel) - value(next, panel);
    const metric = lowerWords(noUnit(panel.header));
    const gapWords = gapText(gap, [cellOf(top, panel), cellOf(next, panel)], percent);
    // The values are printed on the chart, so the headline states only the margin.
    const who = label(top).length <= 44 ? label(top) : `The ${panel.lower ? 'lowest' : 'top'} ${rowWord.toLowerCase()}`;
    const headline = gap === 0 ? `${who} ties for the ${panel.lower ? 'lowest' : 'highest'} ${metric}`
      : `${who} ${panel.lower ? 'is lowest' : 'leads'} on ${metric} by ${gapWords}`;
    const story = {headline, featured: 0, lowerBetter: stated([panel]), legend: [], noTip: true, name: i => label(ordered[i]),
      stats: i => [[null, panel, cellOf(ordered[i], panel)]], primary: i => cellOf(ordered[i], panel), order: ordered,
      ...bandHit(ordered, bars ? {2: panel} : {1: panel})};
    if (bars) {
      const XMAX = 118;
      return {story, height: n * 56 + 26, option: {...base,
        graphic: [{type: 'text', right: 2, top: 0, style: {text: panel.header, fill: P.muted, fontSize: 11.5, fontFamily: FONT, align: 'right'}}],
        grid: {left: 14, right: 2, top: 22, bottom: 4},
        xAxis: {type: 'value', min: 0, max: percent ? XMAX : Math.max(...ordered.map(row => value(row, panel))) * 1.18, show: false},
        yAxis: {type: 'category', z: 5, data: ordered.map(label), inverse: true, axisLine: {show: false}, axisTick: {show: false},
          axisLabel: {inside: true, align: 'left', verticalAlign: 'bottom', padding: [0, 0, 10, 0], color: P.text2, fontSize: 12.5, fontFamily: FONT, interval: 0,
            width: P.width - 110, overflow: 'truncate', rich: bold(P), formatter: (v, i) => (i === 0 ? `{b|${v}}` : v)}},
        series: [
          bandSeries(P, 'y', n, 0, 0),
          {type: 'bar', silent: true, barWidth: 10, z: 1, data: ordered.map(() => (percent ? 100 : Math.max(...ordered.map(row => value(row, panel))))), itemStyle: {color: P.track, borderRadius: 5}},
          {type: 'bar', ...quiet, barWidth: 10, barGap: '-100%', z: 2, data: ordered.map((row, i) => ({value: value(row, panel), itemStyle: {borderRadius: [0, 5, 5, 0],
            color: i === 0 ? grad([[0, P.columnTints?.[0] || rgba(P.series[0], 0.35)], [1, P.series[0]]], true)
              : grad([[0, P.dark ? rgba(P.quiet, 0.45) : '#c2d7ea'], [1, P.dark ? P.quiet : '#6b94bc']], true)}}))},
          {type: 'scatter', silent: true, symbolSize: 0, z: 4, data: ordered.map((row, i) => ({value: [percent ? XMAX : Math.max(...ordered.map(r => value(r, panel))) * 1.18, i],
            label: {show: true, position: 'left', distance: 12, formatter: cellOf(row, panel).text, color: P.text, fontSize: 13, fontWeight: i === 0 ? 650 : 500, fontFamily: FONT}}))},
        ]}};
    }
    // Dot rows share the bar list's layout: each full name sits above its row, so no name is cut off.
    const range = niceRange(ordered.map(row => value(row, panel)), false);
    return {story, height: n * 56 + 56, option: {...base,
      grid: {left: 14, right: 48, top: 8, bottom: 48},
      xAxis: valueAxis(P, {...range, name: panel.header, nameLocation: 'middle', nameGap: 30, nameTextStyle: {color: P.muted, fontSize: 11.5, fontFamily: FONT}}),
      yAxis: {type: 'category', z: 5, data: ordered.map(label), inverse: true, axisLine: {show: false}, axisTick: {show: false},
        axisLabel: {inside: true, align: 'left', verticalAlign: 'bottom', padding: [0, 0, 12, 0], color: P.text2, fontSize: 12.5, fontFamily: FONT, interval: 0,
          width: P.width - 90, overflow: 'truncate', rich: bold(P), formatter: (v, i) => (i === 0 ? `{b|${v}}` : v)}},
      series: [
        bandSeries(P, 'y', n, 0, range.min),
        {type: 'scatter', ...quiet, z: 3, symbolSize: 13, itemStyle: {borderColor: P.surface, borderWidth: 2},
          data: ordered.map((row, i) => ({value: [value(row, panel), i], itemStyle: {color: i === 0 ? P.series[0] : P.tints[0]},
            label: {show: true, position: 'right', distance: 10, color: P.text, fontSize: 12, fontWeight: i === 0 ? 650 : 500, fontFamily: FONT, formatter: cellOf(row, panel).text}}))},
      ]}};
  }

  /* ---------- One figure: takeaway, legend, chart, footer (controls + citation) ---------- */

  function externalIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 12 12'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'ec-cite-i');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M4.5 2.5h-2v7h7v-2M7 2.5h2.5V5M9.5 2.5 5.5 6.5');
    path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '1.3'); path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
    return svg;
  }

  // Height change without a jump: the frame clips while it eases between sizes; the chart is already drawn at its final size.
  function ease(node, from, to, extra = []) {
    node.style.overflow = 'hidden';
    const run = node.animate([{height: `${from}px`, ...extra[0]}, {height: `${to}px`, ...extra[1]}], {duration: 360, easing: 'cubic-bezier(.4, 0, .2, 1)'});  // even ease: a height change reads as motion, not a jump
    const done = () => { node.style.overflow = ''; };
    run.onfinish = done; run.oncancel = done;
  }

  function figure({h, decision, onOpen, onShowTable}) {
    const {table} = decision;
    let current = decision.kind, chart = null, story = null, inspected = -1, leaving = null, drawn = false, entry = null;
    const calm = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    const title = h('p', {class: 'ec-title'});
    const legendRow = h('div', {class: 'ec-legend-row'});
    const frame = h('div', {class: 'ec-frame', tabindex: '0', role: 'group'});
    const live = h('p', {class: 'ec-sr', 'aria-live': 'polite'});
    const eligible = decision.views.filter(v => v.eligible);
    const menuList = h('div', {class: 'ec-menu-list', role: 'group', 'aria-label': 'Chart views'});
    const menuLabel = h('span');
    const menuSummary = h('summary', {class: 'ec-quiet', title: 'Change chart type'}, menuLabel);
    const menu = h('details', {class: 'ec-menu'}, menuSummary, menuList);
    menu.hidden = eligible.length < 2;
    const href = [table.html_url, table.pdf_url].find(u => /^https?:\/\//.test(u || ''));
    // Citation: paper (short name, or the full title truncated by CSS) and table; the table name never truncates.
    const citeParts = [h('span', {class: 'ec-cite-t', text: shortTitle(table.paper_title)}), h('span', {text: `, ${tableName(table)}`})];
    const cite = href
      ? h('a', {class: 'ec-cite', href, target: '_blank', rel: 'noopener noreferrer', title: `${table.paper_title}, ${tableName(table)}`,
        'aria-label': `${table.paper_title}, ${tableName(table)} (opens the paper in a new tab)`}, ...citeParts, externalIcon())
      : h('cite', {class: 'ec-cite', title: table.paper_title}, ...citeParts);
    const fig = h('figure', {class: 'ec-figure ec-hy', 'data-table-key': table.key, 'data-kind': current},
      h('figcaption', {class: 'ec-cap'}, title, legendRow),
      frame, live,
      h('div', {class: 'ec-foot'}, menu,
        h('button', {type: 'button', class: 'ec-quiet', text: 'Show data', onclick: () => onShowTable(table)}), cite));
    document.addEventListener('click', event => { if (menu.open && !menu.contains(event.target)) menu.open = false; });

    // Tooltip: the item's name and its values exactly as printed; the value under the pointer is emphasised.
    const tipHTML = (i, cell) => {
      const detail = story.detail?.(i);
      return `<div class="ec-tip"><div class="ec-tip-h">${esc(story.name(i))}</div>${detail ? `<div class="ec-tip-d">${esc(detail)}</div>` : ''}${
        story.stats(i).map(([color, panel, c, shape]) => `<div class="ec-tip-r${cell === c ? ' on' : ''}"><i${color ? ` class="${shape || 'dot'}" style="background:${color}"` : ' class="none"'}></i><span>${esc(panel.header)}</span><b>${esc(c.text)}</b></div>`).join('')}</div>`;
    };
    // Placement keeps the hovered item and its label in view. Rows: the tooltip sits above (or below) the row's
    // slot, at the right, clear of the row labels. Columns: beside the column's slot, at the top of the plot.
    const follow = (point, params, dom, rect, size) => {
      const [w, hh] = size.contentSize, [W, H] = size.viewSize, g = 10;
      const i = story.rowOf(params);
      const clampX = x => Math.max(4, Math.min(W - w - 4, x)), clampY = y => Math.max(2, Math.min(H - hh - 2, y));
      if (story.rowsLayout && i != null) {
        const at = j => chart.convertToPixel({yAxisIndex: 0}, j);
        const half = story.order.length > 1 ? Math.abs(at(1) - at(0)) / 2 : 20;
        const cy = at(i);
        const y = cy - half - hh - 2 >= 2 ? cy - half - hh - 2 : cy + half + 2;
        return [clampX(W - w - 12), clampY(y)];
      }
      if (story.columnsLayout && i != null) {
        // Of three spots at the top of the plot (right of the slot, left of it, centred on it), take the one
        // that overlaps the fewest columns; overlapping the hovered column costs most.
        const at = j => chart.convertToPixel({xAxisIndex: 0}, j);
        const n = story.order.length, half = n > 1 ? Math.abs(at(1) - at(0)) / 2 : 30, cx = at(i), top = 8;
        const cost = x => story.order.reduce((sum, _, j) => {
          if (at(j) + half <= x || at(j) - half >= x + w) return sum;
          const hidden = Math.max(0, top + hh + 6 - chart.convertToPixel({yAxisIndex: 0}, story.peak(j)));
          return sum + hidden * (j === i ? 10 : 1) + (j === i ? 1 : 0);
        }, 0);
        const xs = [cx + half - 2, cx - half - w + 2, cx - w / 2].map(clampX);
        return [xs.reduce((b, x) => (cost(x) < cost(b) ? x : b), xs[0]), top];
      }
      const x = point[0] + g + w > W - 4 ? point[0] - g - w : point[0] + g;
      return [Math.max(4, x), clampY(point[1] - hh / 2)];
    };
    const mark = i => { chart.dispatchAction({type: 'downplay'}); if (i >= 0) story.mark(i).forEach(action => chart.dispatchAction(action)); };
    const announce = i => { live.textContent = `${story.name(i)}: ${story.stats(i).map(([, panel, c]) => `${panel.header} ${c.text}`).join(', ')}.`; };
    const inspect = (i, viaKey) => { inspected = i; mark(i); announce(i); if (viaKey && !story.noTip) chart.dispatchAction(story.tipAt(i)); fig.onInspect?.(story.order[i]); };
    const reset = () => { inspected = -1; if (chart) { mark(-1); chart.dispatchAction({type: 'hideTip'}); } fig.onInspect?.(null); };

    function draw(animate = false) {
      const P = palette(frame.clientWidth);
      const built = optionFor(decision, current, P);
      story = built.story;
      story.rowsLayout = ['dumbbell', 'multidot', 'heatmap', 'dots'].includes(current) || (current === 'bars' && !decision.views.find(v => v.kind === 'bars').data.A);
      story.columnsLayout = current === 'grouped' || (current === 'bars' && Boolean(decision.views.find(v => v.kind === 'bars').data.A));
      const fromHeight = fig.isConnected ? fig.offsetHeight : 0;  // the card's height before the change
      frame.style.height = `${built.height}px`;
      if (chart) chart.dispose();
      chart = echarts.init(frame, null, {renderer: 'svg'});
      // Entry motion is ECharts' own: bars and columns grow from the axis to their values (450 ms, cubicOut).
      // It runs on the first draw, on a change of chart type and on replay(); redraws on resize or theme appear at once.
      entry = {...built.option, tooltip: {show: !story.noTip, trigger: 'item', confine: true, backgroundColor: 'transparent', borderWidth: 0, padding: 0,
        extraCssText: 'box-shadow:none;', transitionDuration: 0.12, position: built.place || follow,
        formatter: p => { const i = story.rowOf(p); return i == null ? '' : tipHTML(i, story.cellAt?.(p)); }}};
      chart.setOption({...entry, ...((drawn && !animate) || calm() ? {animation: false} : {})});
      built.bind?.(chart);
      drawn = true;
      const view = decision.views.find(v => v.kind === current);
      title.textContent = story.headline;
      // A shared column name (e.g. a variant header) is said once before its values.
      const key = item => h('span', {}, h('i', {class: item.shape, style: item.css}), item.name);
      const grouped = story.legend.filter(item => item.group);
      legendRow.replaceChildren(
        h('div', {class: 'ec-legend'},
          ...(story.legendTitle && grouped.length ? [h('span', {class: 'ec-legend-g'}, h('span', {class: 'ec-legend-k', text: story.legendTitle}), ...grouped.map(key))] : grouped.map(key)),
          ...story.legend.filter(item => !item.group).map(key)),
        ...(story.lowerBetter ? [h('span', {class: 'ec-chip', text: 'Lower is better'})] : []));
      legendRow.hidden = !story.legend.length && !story.lowerBetter;
      frame.setAttribute('aria-label', `${view.label} chart of ${tableName(table)}: ${story.headline}. Arrow keys step through the items; Enter opens the source cell.`);
      inspected = -1;
      chart.on('mouseover', p => { const i = story.rowOf(p); if (i == null) return; clearTimeout(leaving); if (i !== inspected) inspect(i); else mark(i); });
      chart.on('mouseout', () => { clearTimeout(leaving); leaving = setTimeout(() => { if (chart) mark(inspected); }, 40); });
      chart.on('globalout', reset);
      chart.on('click', p => { const i = story.rowOf(p); if (i == null) return; onOpen(story.order[i], story.cellAt?.(p) || story.primary(i), frame); });
      menuLabel.textContent = view.label;
      menuSummary.setAttribute('aria-label', `Chart type: ${view.label}`);
      // The card (not the chart's own container) eases to its new height once headline, legend and chart are in place.
      if (animate && !calm() && fromHeight && Math.abs(fromHeight - fig.offsetHeight) > 2) ease(fig, fromHeight, fig.offsetHeight);
      menuList.replaceChildren(...eligible.map(v => h('button', {type: 'button', class: 'ec-menu-item', 'aria-pressed': String(v.kind === current), onclick: () => {
        current = v.kind; fig.dataset.kind = current; menu.open = false; draw(true);
      }}, h('span', {text: v.label}), v.kind === decision.kind ? h('span', {class: 'ec-menu-note', text: 'Suggested'}) : null)));
    }
    frame.addEventListener('keydown', event => {
      if (!story) return;
      const step = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[event.key];
      const order = story.keyOrder || story.order.map((_, i) => i);
      if (step) {
        event.preventDefault();
        const pos = order.indexOf(inspected);
        inspect(order[pos < 0 ? (step > 0 ? 0 : order.length - 1) : (pos + step + order.length) % order.length], true);
      } else if (event.key === 'Escape') reset();
      else if (event.key === 'Enter' && inspected >= 0) onOpen(story.order[inspected], story.primary(inspected), frame);
    });
    frame.addEventListener('blur', reset);
    fig.mount = () => {
      const fonts = document.fonts ? Promise.race([document.fonts.load('500 12px Inter').catch(() => null), new Promise(r => setTimeout(r, 1500))]) : Promise.resolve();
      return fonts.then(() => {
        draw();
        let width = frame.clientWidth, seen = width;
        // A hidden tab reports width 0, and showing it again at the same size is not a resize: leave the chart
        // alone (an instant resize there would cut short the entry motion replayed on return to Answer).
        new ResizeObserver(() => {
          if (!chart || !frame.clientWidth || frame.clientWidth === seen) return;
          seen = frame.clientWidth;
          if (Math.abs(frame.clientWidth - width) > 40) { width = frame.clientWidth; draw(); } else chart.resize({animation: {duration: 0}});
        }).observe(frame);
        new MutationObserver(() => draw()).observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme']});
      });
    };
    // Replays the entry motion on the same chart, in place: same figure, same size, same interactions.
    fig.replay = () => {
      if (!chart || !entry || calm() || !frame.clientWidth) return;
      reset(); chart.clear(); chart.setOption(entry);
    };
    // For linking numbers in the text: each plotted item's row and the value cells the chart shows for it.
    fig.plotted = () => (story ? story.order.map((row, i) => ({row, i, cells: story.stats(i).map(stat => stat[2]).filter(Boolean)})) : []);
    fig.point = i => { if (!chart || !story) return; if (i >= 0) inspect(i, true); else reset(); };
    fig.setView = kind => { if (eligible.some(v => v.kind === kind)) { current = kind; fig.dataset.kind = kind; draw(true); } };
    return fig;
  }

  /* Numbers in the text and the chart's items point at each other, only on an exact match: the number as
     written equals a value the chart plots, in a row the same finding cites, and in one row only. */
  const SINGLE = /^[+−-]?\d+(?:[.,]\d+)?/;
  const numberOf = text => {
    const value = String(text || '').trim();
    if (/\d\s?[–-]\s?\d/.test(value)) return null;  // ranges stay unlinked
    const m = value.match(SINGLE);
    return m ? m[0].replace('−', '-') : null;
  };
  function linkNumbers(fig, findings, scope) {
    const linksOf = item => {
      const cited = new Set(item.claim.chunk_ids || []);
      const plotted = fig.plotted().filter(p => cited.has(p.row.chunk_id));
      if (!plotted.length) return [];
      return [...item.node.querySelectorAll('.qty')].flatMap(span => {
        const n = numberOf(span.textContent);
        const hits = n == null ? [] : plotted.filter(p => p.cells.some(cell => numberOf(cell.text) === n));
        return hits.length === 1 ? [{span, row: hits[0].row}] : [];
      });
    };
    const links = () => findings.flatMap(linksOf);
    const tag = () => {
      scope.querySelectorAll('.qty-link').forEach(span => { if (span.dataset.links === fig.dataset.tableKey) span.classList.remove('qty-link'); });
      for (const {span} of links()) { span.classList.add('qty-link'); span.dataset.links = fig.dataset.tableKey; }
    };
    fig.onInspect = row => {
      const on = new Set(row ? links().filter(link => link.row.chunk_id === row.chunk_id).map(link => link.span) : []);
      scope.querySelectorAll('.qty-on').forEach(span => { if (!on.has(span) && span.dataset.links === fig.dataset.tableKey) span.classList.remove('qty-on'); });
      on.forEach(span => span.classList.add('qty-on'));
    };
    const indexOf = span => {
      const link = links().find(l => l.span === span);
      return link ? fig.plotted().findIndex(p => p.row.chunk_id === link.row.chunk_id) : -1;
    };
    scope.addEventListener('mouseover', event => {
      const span = event.target.closest?.('.qty-link');
      if (!span || span.dataset.links !== fig.dataset.tableKey || span.contains(event.relatedTarget)) return;
      const i = indexOf(span);
      if (i >= 0) fig.point(i);
    });
    scope.addEventListener('mouseout', event => {
      const span = event.target.closest?.('.qty-link');
      if (!span || span.dataset.links !== fig.dataset.tableKey || span.contains(event.relatedTarget)) return;
      fig.point(-1);
    });
    // The plain-language view swaps the finding text; tag the new numbers when it does.
    let pending = 0;
    const retag = new MutationObserver(() => { cancelAnimationFrame(pending); pending = requestAnimationFrame(tag); });
    new Set(findings.map(item => item.node.parentElement).filter(Boolean)).forEach(parent => retag.observe(parent, {childList: true}));
    tag();
  }

  /* Place at most one chart after each finding paragraph that cites a chartable table. */
  function attach({h, EM, claimNodes, tables, complete, onOpen, onShowTable, onDecision}) {
    const findings = claimNodes.filter(item => item.claim.kind !== 'interpretation');
    const candidates = [];
    for (const table of tables) {
      const ids = new Set(table.rows.map(row => row.chunk_id));
      const first = findings.find(item => (item.claim.chunk_ids || []).some(id => ids.has(id)));
      if (!first) { onDecision?.(table, {kind: null, reason: 'No finding in the answer cites this table.'}); continue; }
      const paragraph = first.node.closest('p') || first.node;
      const citedRows = findings.filter(item => (item.node.closest('p') || item.node) === paragraph)
        .reduce((n, item) => n + (item.claim.chunk_ids || []).filter(id => ids.has(id)).length, 0);
      candidates.push({table, paragraph, order: findings.indexOf(first), citedRows});
    }
    candidates.sort((a, b) => a.order - b.order || b.citedRows - a.citedRows);
    const used = new Set();
    let placed = 0;
    return candidates.reduce((chain, item) => chain.then(async () => {
      if (placed >= MAX_PER_ANSWER || used.has(item.paragraph)) {
        onDecision?.(item.table, {kind: null, reason: used.has(item.paragraph) ? 'Another table already illustrates this finding.' : 'Chart limit reached for this answer.'});
        return;
      }
      const full = await complete(item.table);
      const decision = decide(EM, full);
      onDecision?.(full, decision);
      if (!decision.kind) return;
      used.add(item.paragraph); placed += 1;
      const fig = figure({h, decision, onOpen: (row, cell, trigger) => onOpen(full, row, cell, trigger), onShowTable});
      // The card stays folded while the chart mounts (it has its width, so the chart draws at full size),
      // then unfolds once, so the text below moves a single time, smoothly.
      const unfold = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (unfold) Object.assign(fig.style, {height: '0px', overflow: 'hidden', opacity: '0', marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px', borderWidth: '0px'});
      item.paragraph.after(fig);
      await fig.mount();
      linkNumbers(fig, findings, item.paragraph.parentElement || item.paragraph);
      if (unfold) {
        // Start on a free frame (the page is busy right after rendering), with a short fallback for background tabs.
        await Promise.race([new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))), new Promise(r => setTimeout(r, 120))]);
        Object.assign(fig.style, {height: '', overflow: '', opacity: '', marginTop: '', marginBottom: '', paddingTop: '', paddingBottom: '', borderWidth: ''});
        if (fig.offsetHeight) {
          const full = fig.offsetHeight, cs = getComputedStyle(fig);
          ease(fig, 0, full, [{opacity: 0, marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px', borderWidth: '0px'},
            {opacity: 1, marginTop: cs.marginTop, marginBottom: cs.marginBottom, paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, borderWidth: cs.borderTopWidth}]);
          fig.replay?.();  // the bars rise as the card opens
        }
      }
    }).catch(() => {}), Promise.resolve());
  }

  return {decide, attach, figure, optionFor};
}));
