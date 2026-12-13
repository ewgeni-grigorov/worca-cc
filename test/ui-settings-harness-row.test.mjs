// test/ui-settings-harness-row.test.mjs — Settings › General › Harness (the default harness and "Use only this one"), and the
// design gate card's "Use Claude" while Claude is off. jsdom, no server.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { renderHarnessRow, harnessDefaultBody, harnessUseOnlyBody } from '../ui/public/engine-settings-view.mjs';
import { CARDS } from '../ui/public/settings-index.mjs';
import { ENGINE_NAMES } from '../src/shared/engine-switch.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';
import { buildDesignGateCard } from '../ui/public/design/gate-card.mjs';
import { setEngineLocks } from '../ui/public/engine-locks.mjs';

const trackDom = useDomRelease(afterEach);
const hostOf = () => trackDom(new JSDOM('<div id="h"></div>'));

test('harnessDefaultBody / harnessUseOnlyBody: one POST body each; "only" turns every other harness off', () => {
  assert.deepEqual(harnessDefaultBody('opencode'), { runEngine: 'opencode' });
  const only = harnessUseOnlyBody('opencode');
  assert.equal(only.runEngine, 'opencode');
  assert.deepEqual(only.enginesOff, ENGINE_NAMES.filter((e) => e !== 'opencode'));
  assert.ok(!only.enginesOff.includes('opencode'), 'the default is never in the off list');
});

test('renderHarnessRow: a default select over every harness, an off one marked and not pickable; the default is selected', () => {
  const dom = hostOf();
  const host = dom.window.document.getElementById('h');
  renderHarnessRow(host, { defaultEngine: 'codex', enginesOff: ['gemini'], onSave: () => {} });
  const select = host.querySelector('select.harness-default');
  assert.deepEqual([...select.options].map((o) => o.value), ENGINE_NAMES);
  assert.equal(select.value, 'codex');
  const gemini = select.querySelector('option[value="gemini"]');
  assert.equal(gemini.disabled, true);
  assert.match(gemini.textContent, /off/i);
  assert.equal(select.querySelector('option[value="claude"]').disabled, false);
});

test('renderHarnessRow: changing the default saves { runEngine }; "Use only this one" saves runEngine plus every other harness off, once', () => {
  const dom = hostOf();
  const host = dom.window.document.getElementById('h');
  const saves = [];
  renderHarnessRow(host, { defaultEngine: 'claude', enginesOff: [], onSave: (body) => saves.push(body) });
  const select = host.querySelector('select.harness-default');
  select.value = 'opencode';
  select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.deepEqual(saves, [{ runEngine: 'opencode' }]);
  host.querySelector('button.harness-only').click();
  assert.equal(saves.length, 2, 'one POST for the button');
  assert.deepEqual(saves[1], { runEngine: 'opencode', enginesOff: ENGINE_NAMES.filter((e) => e !== 'opencode') });
});

test('renderHarnessRow: with onUseOnly the button hands the harness to the host (its confirm and Undo) and posts nothing itself (M12)', () => {
  const dom = hostOf();
  const host = dom.window.document.getElementById('h');
  const saves = []; const only = [];
  renderHarnessRow(host, { defaultEngine: 'claude', enginesOff: [], onSave: (b) => saves.push(b), onUseOnly: (e) => only.push(e) });
  const select = host.querySelector('select.harness-default');
  select.value = 'codex';
  select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  host.querySelector('button.harness-only').click();
  assert.deepEqual(only, ['codex']);
  assert.deepEqual(saves, [{ runEngine: 'codex' }], 'only the default change saved; the button saved nothing');
});

test('renderHarnessRow: "Use only this one" is off while this harness already is the only one on', () => {
  const dom = hostOf();
  const host = dom.window.document.getElementById('h');
  renderHarnessRow(host, { defaultEngine: 'opencode', enginesOff: ENGINE_NAMES.filter((e) => e !== 'opencode'), onSave: () => {} });
  assert.equal(host.querySelector('button.harness-only').disabled, true);
});

test('Settings › General carries the Harness card at Simple, catalogued with its words', () => {
  const doc = new JSDOM(readIndexHtml()).window.document;
  const card = doc.getElementById('harness-settings-card');
  assert.ok(card, 'the card');
  assert.equal(card.closest('.settings-pane').dataset.tab, 'general');
  assert.equal(card.dataset.minLevel, 'simple');
  assert.equal(card.querySelector('h2').textContent.trim(), 'Harness');
  assert.ok(card.querySelector('#harness-root'));
  const entry = CARDS.find((c) => c.id === 'harness-settings-card');
  assert.equal(entry.tab, 'general');
  assert.equal(entry.min, 'simple');
  assert.ok(entry.alts.includes('engine') && entry.alts.includes('default harness'));
});

// ---- the design gate card -------------------------------------------------------------------------------------------
function gateRig({ claudeOff } = {}) {
  const dom = trackDom(new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' }));
  const doc = dom.window.document;
  const ctx = { doc, postCard: async () => ({}), ...(claudeOff === undefined ? {} : { claudeOff: () => claudeOff }) };
  const block = { id: 'card_00000001', state: 'gated', card: { type: 'design-gate', kind: 'pitch', engine: 'codex', label: 'OpenAI Codex', overridable: true, reasons: ['r'], notes: [] } };
  const built = buildDesignGateCard(block, ctx);
  doc.body.append(built.el);
  doc.querySelector('[data-ds-gate-review]').click();
  return [...doc.querySelectorAll('.dz-gate-modal button')].map((b) => b.textContent);
}

test('design gate card: "Use Claude" shows while Claude is on, and is hidden while Claude is off', () => {
  assert.ok(gateRig({ claudeOff: false }).includes('Use Claude'));
  const off = gateRig({ claudeOff: true });
  assert.ok(!off.includes('Use Claude'));
  assert.ok(off.includes('Allow unguarded'), 'the rest of the dialog is unchanged');
});

test('design gate card: with no claudeOff in the context and no lock on Claude, "Use Claude" shows', () => {
  setEngineLocks([]);
  assert.ok(gateRig().includes('Use Claude'));
});
