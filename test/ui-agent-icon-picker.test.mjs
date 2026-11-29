// test/ui-agent-icon-picker.test.mjs — the Agents form's icon picker (agent-icon plan §4.5), standalone on a bare jsdom:
// selection, upload / paste staging, the gallery routes through an injected fetch, removal, the legacy value, teardown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createAgentIconPicker } from '../ui/public/agent-icon-picker.mjs';
import { USER_AGENT_ICON } from '../ui/public/graph/view.mjs';
import { imageDataUrl } from '../src/shared/graph/agent-icon.mjs';
import { buildGallery, GENERAL_ICONS } from '../src/shared/graph/icon-gallery.mjs';

const win = new JSDOM('<!doctype html><body></body>').window;
const doc = win.document;
const q = (root, sel) => root.querySelector(sel);
const qa = (root, sel) => [...root.querySelectorAll(sel)];
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };

const AGENTS = [
  { key: 'planner', displayName: 'Planner', origin: 'builtin', icon: '<path d="M2 2h20v20H2z"/>' },
  { key: 'coder', displayName: 'Coder', origin: 'builtin', icon: '<circle cx="12" cy="12" r="5"/>' },
  { key: 'coder2', displayName: 'Coder twin', origin: 'builtin', icon: '<circle cx="12" cy="12" r="5"/>' },
  { key: 'mine', displayName: 'Mine', origin: 'user', icon: '<path d="M1 1"/>' },
];
const PNG_URL = (() => {
  const chunk = (type, data) => {
    const out = new Uint8Array(12 + data.length);
    new DataView(out.buffer).setUint32(0, data.length);
    out.set([...type].map((c) => c.charCodeAt(0)), 4);
    out.set(data, 8);
    return out;
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, 1);
  new DataView(ihdr.buffer).setUint32(4, 1);
  const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk('IHDR', ihdr), chunk('IDAT', Uint8Array.of(1, 2, 3)), chunk('IEND', new Uint8Array(0))];
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { bytes.set(p, at); at += p.length; }
  return { bytes, url: imageDataUrl('image/png', bytes) };
})();
const PNG_BYTES = PNG_URL.bytes;
const PNG_DATA_URL = PNG_URL.url;
const CUSTOM_GLYPH = { id: 'ci_aaaaaaaaaaaa', name: 'My glyph', kind: 'glyph', svg: '<path d="M3 3l18 18"/>', usedBy: 0 };
const CUSTOM_IMAGE = { id: 'ci_bbbbbbbbbbbb', name: 'My logo', kind: 'image', dataUrl: PNG_DATA_URL, usedBy: 2 };

/** A fake fetch: routes by method + path; `icons` is the live custom list; `calls` records every request. */
function makeFetch({ icons = [], post, del, failList = false } = {}) {
  const calls = [];
  const state = { icons: [...icons] };
  const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  const fetchImpl = async (url, init = {}) => {
    const method = init.method || 'GET';
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined });
    if (method === 'GET') return failList ? reply(500, { error: 'boom' }) : reply(200, { icons: state.icons });
    if (method === 'POST') return post ? post(state) : reply(500, { error: 'no post' });
    return del ? del(state) : reply(200, { removed: true });
  };
  return { fetchImpl, calls, state };
}

async function mount(opts = {}) {
  const f = opts.fetch || makeFetch();
  const changes = [];
  const confirms = [];
  const picker = createAgentIconPicker({
    doc, value: opts.value || { icon: '', iconImage: '' }, getColor: () => opts.color || 'amber', agents: AGENTS,
    fetchImpl: f.fetchImpl,
    confirm: async (o) => { confirms.push(o); return opts.confirmAnswer ?? true; },
    onChange: (v) => changes.push(v),
  });
  doc.body.appendChild(picker.el);
  await settle();
  return { picker, el: picker.el, f, changes, confirms };
}
const tile = (el, id) => q(el, `button[data-icon-id="${id}"]`);
const tiles = (el) => qa(el, '.aip-gallery button[data-icon-id]');
const status = (el) => q(el, '[role="status"]').textContent;
const hidden = (el, cls) => q(el, `input[type="hidden"].${cls}`);
const pngFile = (name = 'logo.png', bytes = PNG_BYTES) => new win.File([bytes], name, { type: 'image/png' });
async function choose(el, file) {
  const input = q(el, 'input[type="file"]');
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new win.Event('change', { bubbles: true }));
  await settle();
}
const typeInto = (input, text) => { input.value = text; input.dispatchEvent(new win.Event('input', { bubbles: true })); };
const nameInput = (el) => q(el, '.aip-stage-name');
const clickByText = (el, text) => {
  const b = qa(el, 'button').find((x) => x.textContent.trim() === text);
  assert.ok(b, `a "${text}" button`);
  b.click();
  return b;
};
const previewImg = (el) => q(el, '.aip-preview img');

test('renders the layout: a tile per built-in (deduped by fragment) and general icon, a search, the controls (R-po-1)', async () => {
  const { el } = await mount();
  assert.ok(el.classList.contains('aip-root'));
  const expected = buildGallery({ agents: AGENTS, custom: [] });
  assert.equal(tiles(el).length, expected.length);
  assert.ok(tile(el, 'agent:planner') && tile(el, 'agent:coder'), 'built-ins present');
  assert.equal(tile(el, 'agent:coder2'), null, 'one tile per distinct built-in fragment');
  assert.ok(tile(el, `gen:${GENERAL_ICONS[0].name}`), 'general present');
  assert.equal(tile(el, 'agent:mine'), null, 'a user agent is not a built-in tile');
  const search = q(el, 'input[type="search"]');
  assert.ok(search);
  assert.match(el.textContent, /Search icons/);
  assert.equal(tile(el, 'agent:planner').title, 'Planner');
  assert.equal(tile(el, 'agent:planner').getAttribute('aria-pressed'), 'false');
  assert.equal(q(el, 'input[type="file"]').accept, 'image/png,image/svg+xml,.png,.svg');
  for (const t of ['Upload image', 'Paste markup', 'Remove icon']) assert.ok(qa(el, 'button').some((b) => b.textContent.trim() === t), t);
  assert.equal(q(el, '.aip-remove').disabled, true, 'nothing chosen: nothing to remove');
  assert.ok(q(el, '.aip-preview .wfl-ic.h-amber'));
  assert.ok(q(el, '[role="status"]'));
});

test('clicking a tile selects it: aria-pressed, preview, hidden inputs, onChange (R-po-2)', async () => {
  const { el, picker, changes } = await mount();
  tile(el, 'agent:planner').click();
  assert.equal(tile(el, 'agent:planner').getAttribute('aria-pressed'), 'true');
  assert.equal(qa(el, 'button[aria-pressed="true"]').length, 1);
  assert.equal(hidden(el, 'agent-f-icon').value, '<path d="M2 2h20v20H2z"/>');
  assert.equal(hidden(el, 'agent-f-iconimage').value, '');
  assert.ok(q(el, '.aip-preview svg path'));
  assert.equal(q(el, '.aip-preview-name').textContent, 'Planner');
  assert.deepEqual(picker.read(), { icon: '<path d="M2 2h20v20H2z"/>', iconImage: '' });
  assert.deepEqual(changes, [{ icon: '<path d="M2 2h20v20H2z"/>', iconImage: '' }]);
  assert.equal(q(el, '.aip-remove').disabled, false);
});

test('upload: an accepted PNG previews before Add, is staged with its name pre-filled, and counts as unsaved (R-po-4, R-po-9, D8)', async () => {
  const { el, picker, f, changes } = await mount();
  await choose(el, pngFile('Company Logo.png'));
  assert.equal(previewImg(el).src, PNG_DATA_URL, 'the preview is the staged image');
  assert.equal(nameInput(el).value, 'Company Logo');
  assert.equal(hidden(el, 'agent-f-iconstaged').value, '1');
  assert.deepEqual(picker.read(), { icon: '', iconImage: '' }, 'staging is not a selection');
  assert.equal(changes.length, 0);
  assert.equal(f.calls.filter((c) => c.method === 'POST').length, 0, 'nothing sent before Add');
  assert.equal(q(el, '.aip-preview .wfl-ic').classList.contains('is-img'), true);
  assert.equal(/\bh-/.test(q(el, '.aip-preview .wfl-ic').className), false, 'an image tile has no tint class');
});

test('upload refusals stage nothing: a JPG, a 101 KB file, JPEG bytes named .png (R-po-11)', async () => {
  const { el } = await mount();
  await choose(el, new win.File([Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 0x10)], 'photo.jpg', { type: 'image/jpeg' }));
  assert.equal(status(el), 'Only PNG and SVG images can be used as icons.');
  assert.equal(hidden(el, 'agent-f-iconstaged').value, '');
  await choose(el, new win.File([new Uint8Array(102401)], 'big.png', { type: 'image/png' }));
  assert.equal(status(el), 'That file is larger than 100 KB. Choose a smaller image.');
  assert.equal(hidden(el, 'agent-f-iconstaged').value, '');
  await choose(el, new win.File([Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 0x10)], 'sneaky.png', { type: 'image/png' }));
  assert.equal(status(el), 'Only PNG and SVG images can be used as icons.', 'refused by content, not by name');
  assert.equal(previewImg(el), null);
  assert.equal(hidden(el, 'agent-f-iconstaged').value, '');
});

test('the size is checked before the file is read', async () => {
  const { el } = await mount();
  let read = false;
  const OrigFR = win.FileReader;
  win.FileReader = class extends OrigFR { readAsArrayBuffer(...a) { read = true; return super.readAsArrayBuffer(...a); } };
  try {
    await choose(el, new win.File([new Uint8Array(102401)], 'big.png'));
  } finally { win.FileReader = OrigFR; }
  assert.equal(read, false);
});

test('Add posts the file body, selects the returned entry, reloads the gallery, clears staging — the edited name is the one searched (R-po-24, R-po-17)', async () => {
  const f = makeFetch({
    post: (state) => { state.icons.push(CUSTOM_IMAGE); return { ok: true, status: 201, json: async () => ({ icon: CUSTOM_IMAGE, duplicate: false }) }; },
  });
  const { el, picker, changes } = await mount({ fetch: f });
  await choose(el, pngFile('logo.png'));
  typeInto(nameInput(el), 'My logo');
  clickByText(el, 'Add to gallery');
  await settle();
  const post = f.calls.find((c) => c.method === 'POST');
  assert.equal(post.url, '/api/agent-icons');
  assert.deepEqual(post.body, { name: 'My logo', fileName: 'logo.png', mime: 'image/png', dataBase64: PNG_DATA_URL.split(',')[1] });
  assert.equal(f.calls.filter((c) => c.method === 'GET').length, 2, 'the gallery was reloaded');
  assert.equal(tile(el, CUSTOM_IMAGE.id).getAttribute('aria-pressed'), 'true', 'the new icon is selectable and selected');
  assert.deepEqual(picker.read(), { icon: '', iconImage: PNG_DATA_URL });
  assert.equal(hidden(el, 'agent-f-iconimage').value, PNG_DATA_URL);
  assert.equal(hidden(el, 'agent-f-iconstaged').value, '');
  assert.equal(changes.at(-1).iconImage, PNG_DATA_URL);
  typeInto(q(el, 'input[type="search"]'), 'my logo');
  assert.deepEqual(tiles(el).map((t) => t.dataset.iconId), [CUSTOM_IMAGE.id], 'found by the name that was typed');
});

test('Add with an empty name sends nothing and says so', async () => {
  const f = makeFetch();
  const { el } = await mount({ fetch: f });
  typeInto(q(el, '.aip-paste'), '<svg viewBox="0 0 24 24"><path d="M1 1h4"/></svg>');
  assert.equal(nameInput(el).value, '', 'a pasted icon starts unnamed (A-9)');
  clickByText(el, 'Add to gallery');
  await settle();
  assert.equal(status(el), 'Give the icon a name before adding it.');
  assert.equal(f.calls.filter((c) => c.method === 'POST').length, 0);
  assert.equal(hidden(el, 'agent-f-iconstaged').value, '1', 'still staged');
});

test('Add of pasted markup posts { name, markup } with the normalised glyph the preview showed', async () => {
  const f = makeFetch({
    post: () => ({ ok: true, status: 201, json: async () => ({ icon: CUSTOM_GLYPH, duplicate: false }) }),
  });
  const { el } = await mount({ fetch: f });
  const markup = '<svg viewBox="0 0 24 24"><path d="M1 1h4"/></svg>';
  typeInto(q(el, '.aip-paste'), markup);
  typeInto(nameInput(el), 'Slash');
  clickByText(el, 'Add to gallery');
  await settle();
  assert.deepEqual(f.calls.find((c) => c.method === 'POST').body, { name: 'Slash', markup: '<g fill="currentColor" stroke="none"><path d="M1 1h4"/></g>' });
});

test('a duplicate response says so and selects the existing entry', async () => {
  const f = makeFetch({
    icons: [CUSTOM_GLYPH],
    post: () => ({ ok: true, status: 200, json: async () => ({ icon: CUSTOM_GLYPH, duplicate: true, source: 'custom' }) }),
  });
  const { el, picker } = await mount({ fetch: f });
  typeInto(q(el, '.aip-paste'), '<svg viewBox="0 0 24 24"><path d="M3 3l18 18"/></svg>');
  typeInto(nameInput(el), 'Again');
  clickByText(el, 'Add to gallery');
  await settle();
  assert.equal(status(el), 'That icon is already in the gallery.');
  assert.equal(tile(el, CUSTOM_GLYPH.id).getAttribute('aria-pressed'), 'true');
  assert.equal(picker.read().icon, CUSTOM_GLYPH.svg);
  assert.equal(hidden(el, 'agent-f-iconstaged').value, '');
});

test('a server refusal shows its text and the staged state stays', async () => {
  const f = makeFetch({ post: () => ({ ok: false, status: 400, json: async () => ({ error: 'This icon contains something that is not allowed (<script>), so it was not added.' }) }) });
  const { el } = await mount({ fetch: f });
  await choose(el, pngFile());
  clickByText(el, 'Add to gallery');
  await settle();
  assert.match(status(el), /not allowed/);
  assert.equal(hidden(el, 'agent-f-iconstaged').value, '1');
  assert.equal(previewImg(el).src, PNG_DATA_URL);
});

test('Cancel clears the staging', async () => {
  const { el } = await mount();
  await choose(el, pngFile());
  assert.equal(hidden(el, 'agent-f-iconstaged').value, '1');
  clickByText(el, 'Cancel');
  assert.equal(hidden(el, 'agent-f-iconstaged').value, '');
  assert.equal(previewImg(el), null);
  assert.equal(nameInput(el).value, '');
});

test('paste: valid markup previews as a tinted glyph; broken markup gives the placeholder and a message (R-po-10)', async () => {
  const { el } = await mount({ color: 'teal' });
  const paste = q(el, '.aip-paste');
  typeInto(paste, '<svg viewBox="0 0 24 24"><path d="M1 1h4" fill="red"/></svg>');
  assert.ok(q(el, '.aip-preview .wfl-ic.h-teal svg path[fill="currentColor"]'), 'normalised and tinted');
  assert.equal(hidden(el, 'agent-f-iconstaged').value, '1');
  typeInto(paste, '<svg><path d="M1 1"');
  assert.equal(status(el), 'The markup could not be read.');
  assert.equal(previewImg(el), null);
  assert.equal(q(el, '.aip-preview svg').innerHTML.includes('r="3.4"'), true, 'the placeholder glyph');
  assert.equal(hidden(el, 'agent-f-iconstaged').value, '', 'nothing valid is staged');
});

test('search narrows live and clearing restores; no match offers Clear search (R-po-15, R-po-16)', async () => {
  const { el } = await mount();
  const total = tiles(el).length;
  const search = q(el, 'input[type="search"]');
  typeInto(search, 'plan');
  assert.deepEqual(tiles(el).map((t) => t.dataset.iconId), ['agent:planner']);
  typeInto(search, '');
  assert.equal(tiles(el).length, total);
  typeInto(search, 'zzzz');
  assert.equal(tiles(el).length, 0);
  assert.match(q(el, '.aip-gallery').textContent, /No icons found for "zzzz"\./);
  clickByText(el, 'Clear search');
  assert.equal(search.value, '');
  assert.equal(tiles(el).length, total);
});

test('a custom icon appears after the load and is selectable (R-po-17); an image tile is an <img> that is never tinted (R-po-14)', async () => {
  const f = makeFetch({ icons: [CUSTOM_GLYPH, CUSTOM_IMAGE] });
  const { el, picker } = await mount({ fetch: f, color: 'blue' });
  tile(el, CUSTOM_IMAGE.id).click();
  assert.equal(picker.read().iconImage, PNG_DATA_URL);
  assert.equal(picker.read().icon, '');
  const imgTile = q(tile(el, CUSTOM_IMAGE.id), '.wfl-ic');
  assert.equal(q(imgTile, 'img').src, PNG_DATA_URL);
  tile(el, CUSTOM_GLYPH.id).click();
  assert.deepEqual(picker.read(), { icon: CUSTOM_GLYPH.svg, iconImage: '' });
});

test('setColor re-tints glyph tiles and the preview but never an image (R-po-14)', async () => {
  const f = makeFetch({ icons: [CUSTOM_GLYPH, CUSTOM_IMAGE] });
  const { el, picker } = await mount({ fetch: f, color: 'amber' });
  tile(el, CUSTOM_GLYPH.id).click();
  const glyphTile = q(tile(el, CUSTOM_GLYPH.id), '.wfl-ic');
  const imageTile = q(tile(el, CUSTOM_IMAGE.id), '.wfl-ic');
  const imageClass = imageTile.className;
  assert.ok(glyphTile.classList.contains('h-amber'));
  picker.setColor('pink');
  assert.ok(glyphTile.classList.contains('h-pink') && !glyphTile.classList.contains('h-amber'));
  assert.ok(q(el, '.aip-preview .wfl-ic').classList.contains('h-pink'));
  assert.ok(q(tile(el, 'agent:planner'), '.wfl-ic').classList.contains('h-pink'));
  assert.equal(imageTile.className, imageClass, 'an image keeps its own colours');
  tile(el, CUSTOM_IMAGE.id).click();
  picker.setColor('teal');
  assert.equal(/\bh-/.test(q(el, '.aip-preview .wfl-ic').className), false);
});

test('removing a custom icon asks first, names the agents still using it, and leaves the selection alone (R-po-22)', async () => {
  const f = makeFetch({ icons: [CUSTOM_GLYPH, CUSTOM_IMAGE] });
  const { el, picker, confirms } = await mount({ fetch: f, value: { icon: '', iconImage: PNG_DATA_URL } });
  assert.equal(tile(el, CUSTOM_IMAGE.id).getAttribute('aria-pressed'), 'true');
  f.state.icons = [CUSTOM_GLYPH];
  q(el, `button[aria-label="Remove ${CUSTOM_IMAGE.name} from the gallery"]`).click();
  await settle();
  assert.equal(confirms.length, 1);
  assert.equal(confirms[0].danger, true);
  assert.equal(confirms[0].message, '2 agents still use this icon; they will keep showing it.');
  assert.ok(f.calls.some((c) => c.method === 'DELETE' && c.url === `/api/agent-icons/${CUSTOM_IMAGE.id}`));
  assert.equal(tile(el, CUSTOM_IMAGE.id), null, 'gone from the gallery');
  assert.deepEqual(picker.read(), { icon: '', iconImage: PNG_DATA_URL }, 'the form keeps its icon');
  assert.equal(tile(el, 'current').getAttribute('aria-pressed'), 'true', 'it stays chosen as "Current icon"');
});

test('declining the removal sends nothing; an unused icon gets a plain question', async () => {
  const f = makeFetch({ icons: [CUSTOM_GLYPH] });
  const { el, confirms } = await mount({ fetch: f, confirmAnswer: false });
  q(el, `button[aria-label="Remove ${CUSTOM_GLYPH.name} from the gallery"]`).click();
  await settle();
  assert.equal(confirms.length, 1);
  assert.equal(/still use/.test(confirms[0].message), false);
  assert.equal(f.calls.filter((c) => c.method === 'DELETE').length, 0);
  assert.ok(tile(el, CUSTOM_GLYPH.id));
});

test('built-in and general tiles have no remove control (R-po-23)', async () => {
  const f = makeFetch({ icons: [CUSTOM_GLYPH] });
  const { el } = await mount({ fetch: f });
  const removers = qa(el, 'button[aria-label^="Remove "][aria-label$="from the gallery"]');
  assert.equal(removers.length, 1);
  assert.equal(removers[0].getAttribute('aria-label'), 'Remove My glyph from the gallery');
});

test('Remove icon clears the selection: placeholder preview, empty inputs, onChange (R-po-19)', async () => {
  const { el, picker, changes } = await mount({ value: { icon: '<path d="M2 2h20v20H2z"/>', iconImage: '' } });
  assert.equal(tile(el, 'agent:planner').getAttribute('aria-pressed'), 'true', 'a matching value starts selected');
  clickByText(el, 'Remove icon');
  assert.deepEqual(picker.read(), { icon: '', iconImage: '' });
  assert.equal(hidden(el, 'agent-f-icon').value, '');
  assert.equal(hidden(el, 'agent-f-iconimage').value, '');
  assert.ok(q(el, '.aip-preview svg').innerHTML.includes('r="3.4"'));
  assert.equal(qa(el, 'button[aria-pressed="true"]').length, 0);
  assert.equal(q(el, '.aip-remove').disabled, true);
  assert.deepEqual(changes, [{ icon: '', iconImage: '' }]);
});

test('a value outside the gallery stays selected as the pinned "Current icon" until another is picked (R-po-7)', async () => {
  const legacy = '<path d="M9 9h6v6H9z"/>';
  const { el, picker } = await mount({ value: { icon: legacy, iconImage: '' } });
  const pinned = tile(el, 'current');
  assert.equal(tiles(el)[0], pinned, 'first');
  assert.equal(pinned.title, 'Current icon');
  assert.equal(pinned.getAttribute('aria-pressed'), 'true');
  assert.equal(picker.read().icon, legacy);
  const unsafe = await mount({ value: { icon: '<script>alert(1)</script>', iconImage: '' } });
  assert.equal(q(tile(unsafe.el, 'current'), 'script'), null, 'rendered through agentIconOf: the placeholder');
  assert.ok(q(tile(unsafe.el, 'current'), 'svg').innerHTML.includes('r="3.4"'));
  tile(el, 'agent:planner').click();
  assert.equal(tile(el, 'current'), null, 'replaced by the pick');
  assert.equal(tile(el, 'agent:planner').getAttribute('aria-pressed'), 'true');
});

test('a gallery load failure keeps the built-in and general tiles and says so; upload and paste still work', async () => {
  const f = makeFetch({ failList: true });
  const { el } = await mount({ fetch: f });
  assert.equal(status(el), 'Custom icons could not be loaded.');
  assert.ok(tile(el, 'agent:planner') && tile(el, `gen:${GENERAL_ICONS[0].name}`));
  await choose(el, pngFile());
  assert.equal(hidden(el, 'agent-f-iconstaged').value, '1');
  const rejecting = await mount({ fetch: { fetchImpl: async () => { throw new Error('offline'); }, calls: [] } });
  assert.equal(status(rejecting.el), 'Custom icons could not be loaded.');
  assert.ok(tile(rejecting.el, 'agent:planner'));
});

test('reload() refetches the gallery', async () => {
  const f = makeFetch();
  const { el, picker } = await mount({ fetch: f });
  assert.equal(tile(el, CUSTOM_GLYPH.id), null);
  f.state.icons = [CUSTOM_GLYPH];
  await picker.reload();
  assert.ok(tile(el, CUSTOM_GLYPH.id));
});

test('an image preview is an <img> whose src is the data URL; a hostile value is the placeholder with no <img> (m5)', async () => {
  const good = await mount({ value: { icon: '', iconImage: PNG_DATA_URL } });
  assert.equal(previewImg(good.el).src, PNG_DATA_URL);
  assert.equal(previewImg(good.el).alt, '');
  assert.equal(q(good.el, '.aip-preview .wfl-ic').classList.contains('is-img'), true);
  assert.equal(tile(good.el, 'current').getAttribute('aria-pressed'), 'true');
  const hostile = await mount({ value: { icon: '', iconImage: 'javascript:alert(1)' } });
  assert.equal(qa(hostile.el, 'img').length, 0);
  assert.ok(q(hostile.el, '.aip-preview svg').innerHTML.includes('r="3.4"'));
  assert.ok(USER_AGENT_ICON.includes('r="3.4"'));
});

test('every transient control sits under .aip-transient; the three snapshot-visible inputs do not (D8)', async () => {
  const { el } = await mount();
  const visible = ['agent-f-icon', 'agent-f-iconimage', 'agent-f-iconstaged'];
  for (const cls of visible) {
    const inp = hidden(el, cls);
    assert.ok(inp, cls);
    assert.equal(inp.closest('.aip-transient'), null, `${cls} is read by the form's snapshot`);
  }
  const controls = qa(el, 'input, textarea').filter((c) => !visible.some((cls) => c.classList.contains(cls)));
  assert.ok(controls.length >= 4, 'search, name, paste, file');
  for (const c of controls) assert.ok(c.closest('.aip-transient'), c.outerHTML.slice(0, 80));
  assert.equal(qa(el, 'input[type="hidden"]').length, 3, 'exactly three hidden inputs');
});

test('the staged marker is the only thing staging writes into the form; the icon inputs stay as they were', async () => {
  const { el } = await mount({ value: { icon: '<path d="M2 2h20v20H2z"/>', iconImage: '' } });
  await choose(el, pngFile());
  assert.equal(hidden(el, 'agent-f-icon').value, '<path d="M2 2h20v20H2z"/>');
  assert.equal(hidden(el, 'agent-f-iconimage').value, '');
});

test('destroy(): a late fetch or FileReader resolution writes nothing and never calls onChange (m4)', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const f = makeFetch();
  const slow = { ...f, fetchImpl: async (url, init) => { if ((init?.method || 'GET') === 'GET' && f.calls.length) await gate; return f.fetchImpl(url, init); } };
  const { el, picker, changes } = await mount({ fetch: slow });
  const before = el.innerHTML;
  f.state.icons = [CUSTOM_GLYPH];
  const pending = picker.reload();
  picker.destroy();
  release();
  await pending;
  await settle();
  assert.equal(el.innerHTML, before, 'the late gallery response touched nothing');

  const second = await mount();
  const input = q(second.el, 'input[type="file"]');
  Object.defineProperty(input, 'files', { value: [pngFile()], configurable: true });
  input.dispatchEvent(new win.Event('change', { bubbles: true }));
  second.picker.destroy();
  await settle();
  assert.equal(hidden(second.el, 'agent-f-iconstaged').value, '', 'a late FileReader completion stages nothing');
  assert.equal(second.changes.length, 0);
  tile(second.el, 'agent:planner').click();
  assert.equal(second.changes.length, 0, 'listeners are removed');
  assert.equal(changes.length, 0);
  assert.equal(second.el.__picker, second.picker);
});

test('el.__picker is the picker itself', async () => {
  const { el, picker } = await mount();
  assert.equal(el.__picker, picker);
});

test('a late Add response does not override a newer pick, but the gallery still reloads (M1a)', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const f = makeFetch({
    post: async (state) => { await gate; state.icons.push(CUSTOM_GLYPH); return { ok: true, status: 201, json: async () => ({ icon: CUSTOM_GLYPH, duplicate: false }) }; },
  });
  const { el, picker, changes } = await mount({ fetch: f });
  typeInto(q(el, '.aip-paste'), '<svg viewBox="0 0 24 24"><path d="M1 1h4"/></svg>');
  typeInto(nameInput(el), 'Slash');
  clickByText(el, 'Add to gallery');
  await settle();
  clickByText(el, 'Cancel');
  tile(el, 'agent:planner').click();
  release();
  await settle();
  assert.deepEqual(picker.read(), { icon: '<path d="M2 2h20v20H2z"/>', iconImage: '' }, 'the newer pick stands');
  assert.equal(changes.length, 1, 'onChange fired for the pick only');
  assert.ok(tile(el, CUSTOM_GLYPH.id), 'the added icon is in the gallery');
  assert.equal(tile(el, CUSTOM_GLYPH.id).getAttribute('aria-pressed'), 'false');
});

test('a late file read does not restage after Cancel or a paste (M1b)', async () => {
  const OrigFR = win.FileReader;
  const finishers = [];
  win.FileReader = class extends OrigFR {
    readAsArrayBuffer(file) { finishers.push(() => super.readAsArrayBuffer(file)); }
  };
  try {
    const { el } = await mount();
    const input = q(el, 'input[type="file"]');
    const pick = () => {
      Object.defineProperty(input, 'files', { value: [pngFile()], configurable: true });
      input.dispatchEvent(new win.Event('change', { bubbles: true }));
    };
    pick();
    clickByText(el, 'Cancel');
    finishers.pop()();
    await settle();
    assert.equal(hidden(el, 'agent-f-iconstaged').value, '', 'Cancel wins over the pending read');

    pick();
    typeInto(q(el, '.aip-paste'), '<svg viewBox="0 0 24 24"><path d="M1 1h4"/></svg>');
    finishers.pop()();
    await settle();
    assert.equal(previewImg(el), null, 'the paste is not replaced by the late file');
    assert.equal(q(el, '.aip-paste').value, '<svg viewBox="0 0 24 24"><path d="M1 1h4"/></svg>');
  } finally { win.FileReader = OrigFR; }
});

test('a refused file pick still supersedes a pending read: the older file is not staged over the refusal (M1c)', async () => {
  const OrigFR = win.FileReader;
  const finishers = [];
  win.FileReader = class extends OrigFR {
    readAsArrayBuffer(file) { finishers.push(() => super.readAsArrayBuffer(file)); }
  };
  try {
    const { el } = await mount();
    const input = q(el, 'input[type="file"]');
    const pick = (file) => {
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new win.Event('change', { bubbles: true }));
    };
    pick(pngFile('a.png'));
    pick(pngFile('b.png', new Uint8Array(110 * 1024)));
    assert.match(status(el), /larger than 100 KB/);
    finishers.pop()();
    await settle();
    assert.equal(hidden(el, 'agent-f-iconstaged').value, '', 'the older read stages nothing');
    assert.match(status(el), /larger than 100 KB/, 'the refusal is still shown');
  } finally { win.FileReader = OrigFR; }
});

test('a file picked during a pending Add is not dropped when the Add response arrives (M1d)', async () => {
  const OrigFR = win.FileReader;
  const finishers = [];
  win.FileReader = class extends OrigFR {
    readAsArrayBuffer(file) { finishers.push(() => super.readAsArrayBuffer(file)); }
  };
  try {
    let release;
    const gate = new Promise((r) => { release = r; });
    const f = makeFetch({
      post: async (state) => { await gate; state.icons.push(CUSTOM_GLYPH); return { ok: true, status: 201, json: async () => ({ icon: CUSTOM_GLYPH, duplicate: false }) }; },
    });
    const { el, picker, changes } = await mount({ fetch: f });
    typeInto(q(el, '.aip-paste'), '<svg viewBox="0 0 24 24"><path d="M1 1h4"/></svg>');
    typeInto(nameInput(el), 'Slash');
    clickByText(el, 'Add to gallery');
    await settle();
    const input = q(el, 'input[type="file"]');
    Object.defineProperty(input, 'files', { value: [pngFile('c.png')], configurable: true });
    input.dispatchEvent(new win.Event('change', { bubbles: true }));
    release();
    await settle();
    assert.equal(changes.length, 0, 'the late Add does not select its icon over the newer pick');
    assert.deepEqual(picker.read(), { icon: '', iconImage: '' });
    assert.ok(tile(el, CUSTOM_GLYPH.id), 'the added icon is in the gallery');
    finishers.pop()();
    await settle();
    assert.equal(hidden(el, 'agent-f-iconstaged').value, '1', 'the newer pick is staged');
    assert.equal(nameInput(el).value, 'c');
  } finally { win.FileReader = OrigFR; }
});

test('the "could not be loaded" message goes away once a reload succeeds (m7)', async () => {
  let failing = true;
  const f = makeFetch({ icons: [CUSTOM_GLYPH] });
  const fetchImpl = async (url, init) => (failing && !init ? { ok: false, status: 500, json: async () => ({}) } : f.fetchImpl(url, init));
  const { el, picker } = await mount({ fetch: { ...f, fetchImpl } });
  assert.match(status(el), /could not be loaded/);
  failing = false;
  await picker.reload();
  assert.equal(status(el), '');
  assert.ok(tile(el, CUSTOM_GLYPH.id));
});

test('the remove control stays focusable: hidden by opacity, revealed on hover and focus-within, never display:none (M3)', () => {
  const css = readFileSync(new URL('../ui/public/agent-icon-picker.css', import.meta.url), 'utf8');
  const hidden = css.match(/\.aip-tile-x\{[^}]*\}/)[0];
  assert.doesNotMatch(hidden, /display:none/);
  assert.match(hidden, /opacity:0/);
  assert.match(css, /\.aip-cell:focus-within \.aip-tile-x/);
});
