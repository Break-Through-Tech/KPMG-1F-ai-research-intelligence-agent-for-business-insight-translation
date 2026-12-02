/* Regression tests for the human review workflow audit (2026-12-01), browser half.
 * Run: node --test tests/ui/review_workflow.test.cjs
 * Pure helpers are executed directly; the app.js wiring is checked structurally, and the full
 * flow is exercised in the fixture-mode browser audit (reports/human-review-fix-2026-12-01). */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const ui = path.join(root, 'onboarding/frontend/ui-consult');
const Guards = require(path.join(ui, 'async-guards.js'));
const EM = require(path.join(ui, 'evidence.js'));
const app = fs.readFileSync(path.join(ui, 'design/merge-with-codex/app.js'), 'utf8');

const shown = (number, versionId) => ({number, demo: {library: {version: {id: versionId}}}});

test('stale drawer: a review form only submits for the answer and version on screen', () => {
  assert.equal(Guards.reviewMatchesScreen({number: 2, versionId: 'v2'}, shown(2, 'v2')), true);
  // Audit failure: v2's form still open after "Open this version" showed v1 in a new answer.
  assert.equal(Guards.reviewMatchesScreen({number: 2, versionId: 'v2'}, shown(3, 'v1')), false);
  // Same answer slot, different version of the brief.
  assert.equal(Guards.reviewMatchesScreen({number: 2, versionId: 'v2'}, shown(2, 'v1')), false);
  assert.equal(Guards.reviewMatchesScreen({number: 2, versionId: 'v2'}, {number: 2, demo: {}}), false);
  assert.equal(Guards.reviewMatchesScreen({number: 2, versionId: 'v2'}, null), false);
  assert.equal(Guards.reviewMatchesScreen({number: 2, versionId: null}, shown(2, null)), false);
});

test('stale drawer: app.js checks the screen before posting a review and keeps the drawer in sync', () => {
  const submit = app.slice(app.indexOf("const reviewForm = h('form'"));
  const guard = submit.indexOf('AsyncGuards.reviewMatchesScreen({number, versionId: version.id}, activeTurn?.demoState)');
  const post = submit.indexOf('/api/briefs/${brief.id}/reviews');
  assert.ok(guard > 0 && post > guard, 'the screen check must run before the review request');
  assert.match(app, /function activateTurn[\s\S]*?syncReviewDrawer\(\{loading: !turnDemo\}\)/);
  assert.match(app, /function openReview[\s\S]*?if \(turn && turn !== activeTurn\) \{ syncReviewDrawer\(\); return; \}/);
  assert.match(app, /Approve version \$\{version\.number\}/);
});

test('snapshot import: the file text reaches the server byte for byte', () => {
  const text = '{"mode":"saved-real-result","result":{"provenance":{"timings_seconds":{"context":0.0,"total":3.50}}}}';
  const body = Guards.rawJsonBody('envelope', text, {brief_id: 'b'.repeat(32), expected_version: 'v1'});
  assert.ok(body.includes('"context":0.0') && body.includes('"total":3.50'), 'numbers keep their original text');
  assert.ok(!JSON.stringify(JSON.parse(text)).includes('0.0'), 'the old parse+stringify path loses 0.0');
  const parsed = JSON.parse(body);
  assert.deepEqual(Object.keys(parsed), ['envelope', 'brief_id', 'expected_version']);
  assert.equal(parsed.expected_version, 'v1');
  assert.equal(Guards.rawJsonBody('result', ' [1] '), '{"result": [1] }');
});

test('snapshot import: file text cannot add or override request fields', () => {
  assert.throws(() => Guards.rawJsonBody('envelope', '{}, "brief_id": "x"'), SyntaxError);
  assert.throws(() => Guards.rawJsonBody('envelope', '{} {}'), SyntaxError);
  assert.throws(() => Guards.rawJsonBody('envelope', ''), SyntaxError);
  // A caller-supplied field with the same name as the raw field is dropped, not duplicated.
  assert.deepEqual(Object.keys(JSON.parse(Guards.rawJsonBody('envelope', '{}', {envelope: 1, title: 't'}))), ['envelope', 'title']);
  assert.match(app, /api\('\/api\/briefs', AsyncGuards\.rawJsonBody\(/);
  assert.match(app, /fetch\(`\/api\/briefs\/\$\{brief\.id\}\?version=\$\{version\.id\}`/);
});

const demo = {
  result: {summary: {support_check: 'exact_quote_membership', quality_review: {reviewer: 'model_not_independent_human'}},
    business_insight: {implications: [{text: 'x'}]}, regulatory_checkpoint: {status: 'failed'}},
  plain_language: {status: 'available', claims: [{text: 'y'}]},
  library: {reviews: [], checks: {'quote-support': {checked: true}, 'model-review': {checked: false}, stale: {checked: true}}},
};
const tables = [{key: '2401.00001#T1', table_id: 'Table 1', paper_title: 'P', headerStatus: {verified: false}, fidelity: 'mismatch'}];

test('checklist items have stable, unique keys and plain explanations', () => {
  const items = EM.verificationItems(demo, tables);
  const keys = items.map(item => item.key);
  assert.deepEqual(keys, ['quote-support', 'model-review', 'table-headings:2401.00001#T1', 'table-cells:2401.00001#T1',
    'plain-language', 'regulatory', 'business-assumptions']);
  assert.deepEqual(EM.verificationItems(demo, tables).map(item => item.key), keys, 'keys are deterministic');
  for (const item of items) {
    // Short, actionable title; one-line instruction; technical reason kept for the collapsed details.
    assert.ok(item.title && item.title.length <= 40, `${item.key} has a short title`);
    assert.ok(item.detail && item.detail.length <= 100, `${item.key} has a one-line instruction`);
    assert.ok(item.why && item.why.length > 40, `${item.key} keeps its technical reason`);
    // The audit found "Check origin" showing internal field paths such as summary.quality_review.reviewer = ...
    assert.doesNotMatch(`${item.title} ${item.detail} ${item.why}`, /[a-z_]+\.[a-z_]+|=|model_not_independent_human|exact_quote_membership|round-trip/);
    assert.equal('origin' in item, false);
  }
  assert.deepEqual(items.slice(0, 2).map(item => [item.title, item.target?.kind]),
    [['Verify claims and citations', 'sources'], ['Inspect the AI review', 'notes']]);
  assert.equal(items[2].title, 'Verify table accuracy');
  assert.deepEqual(items.find(item => item.key === 'table-cells:2401.00001#T1').target, {kind: 'table', table: tables[0]});
});

test('checklist completion is separate from approval', () => {
  const items = EM.verificationItems(demo, tables);
  assert.ok(!items.some(item => /approv/i.test(`${item.title} ${item.detail}`) || /review history/.test(item.key)), 'approval is not a checklist item');
  assert.deepEqual(EM.checklistProgress(items, demo.library.checks), {done: 1, total: items.length});
  assert.deepEqual(EM.checklistProgress(items, undefined), {done: 0, total: items.length});
  const all = Object.fromEntries(items.map(item => [item.key, {checked: true}]));
  assert.deepEqual(EM.checklistProgress(items, all), {done: items.length, total: items.length});
  // Every check ticked still leaves the recorded human review untouched.
  assert.deepEqual(demo.library.reviews, []);
  assert.match(app, /Ticking items does not approve this version\./);
  assert.match(app, /h\('summary', \{text: 'Details'\}\)/, 'technical detail is collapsed by default');
  assert.match(app, /\/api\/briefs\/\$\{library\.brief\.id\}\/checks/);
});

test('answer view states the recorded human review', () => {
  const footer = app.slice(app.indexOf("paneAnswer.append(h('footer', {class: 'answer-footer'}"));
  assert.match(footer.slice(0, 800), /class: `act-btn review-state state \$\{review\.tone\}`[\s\S]*?h\('span', \{text: review\.short\}\)/);
});

test('citation preview: short excerpt, capped height, scrollable body, header and buttons outside the scroll', () => {
  const start = app.indexOf('  const PREVIEW_CHARS');
  const end = app.indexOf('  function showQuote(');
  const excerptOf = new Function(`${app.slice(start, end)}; return excerptOf;`)();
  assert.deepEqual(excerptOf('short  passage\n text'), {text: 'short passage text', cut: false});
  const long = excerptOf('word '.repeat(400));
  assert.ok(long.cut && long.text.length <= 301 && long.text.endsWith('…'));
  const css = fs.readFileSync(path.join(ui, 'design/merge-with-codex/consult.css'), 'utf8');
  assert.match(css, /#citation-preview \{[^}]*max-height: min\(340px, calc\(100vh - 24px\)\)[^}]*overflow: hidden/);
  assert.match(css, /#citation-preview:popover-open \{ display: flex; flex-direction: column; \}/);
  assert.match(css, /\.quote-body \{[^}]*overflow-y: auto/);
  assert.match(css, /\.quote-head \{[^}]*flex: none/);
  assert.match(css, /\.quote-foot \{[^}]*flex: none/);
  const show = app.slice(app.indexOf('  function showQuote('), app.indexOf("  quotePreview.addEventListener('pointerenter'"));
  assert.ok(show.indexOf("class: 'quote-head'") < show.indexOf("class: 'quote-body'") && show.indexOf("class: 'quote-body'") < show.indexOf("class: 'quote-foot'"));
  assert.match(show, /side = 'beside'/);
  assert.match(show, /document\.documentElement\.clientWidth/);
});

test('answer view: one Export HTML button replaces the More actions menu', () => {
  const footer = app.slice(app.indexOf('/* Reading footer.'), app.indexOf('/* ---- Workspace: Business insight'));
  assert.match(footer, /Export HTML/);
  assert.doesNotMatch(footer, /More actions|listenPanel|snapshotButton|explanationSwitch|Markdown/);
  assert.match(app, /AnswerExport\.build\(demo, 'html'\)/);
  assert.match(app, /current && importControl\('Import a new version JSON'[\s\S]{0,200}snapshotButton\(demo\)/, 'snapshot export stays in the brief Manage tab');
});
