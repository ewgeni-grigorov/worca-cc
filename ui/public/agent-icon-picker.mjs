// ui/public/agent-icon-picker.mjs — the Agents form's icon picker (agent-icon plan §4.5): a live preview, a searchable
// gallery (the built-in agents' icons, a general set, the shared custom icons), "Upload image", "Paste markup" and
// "Remove icon". Plain DOM, no framework: text goes in through textContent, only vetted SVG fragments through
// innerHTML, and an image only ever as an <img> whose `src` passed `isIconImageUrl` — never as markup, never filtered
// or recoloured. The picker owns three snapshot-visible hidden inputs (.agent-f-icon, .agent-f-iconimage,
// .agent-f-iconstaged); every other control carries `aip-transient` so the form's unsaved-changes snapshot skips it.
import { agentIconOf } from './graph/view.mjs';
import { icon } from './icons.mjs';
import {
  ICON_IMAGE_MAX_BYTES, checkIconFile, checkIconName, checkPastedMarkup, fileNameToIconName, imageDataUrl, isIconImageUrl,
} from '../../src/shared/graph/agent-icon.mjs';
import { buildGallery, filterGallery } from '../../src/shared/graph/icon-gallery.mjs';

const ICONS_URL = '/api/agent-icons';
const SVG_NS = 'http://www.w3.org/2000/svg';
const PINNED_ID = 'current';
const MSG_TOO_BIG = 'That file is larger than 100 KB. Choose a smaller image.';
const MSG_UNREADABLE_FILE = 'That file could not be read as an image.';
const MSG_LOAD_FAILED = 'Custom icons could not be loaded.';
const MSG_DUPLICATE = 'That icon is already in the gallery.';
const MSG_ADD_FAILED = 'The icon could not be added.';
const MSG_REMOVE_FAILED = 'The icon could not be removed.';

const trim = (v) => (typeof v === 'string' ? v.trim() : '');

/** A gallery entry as the picker holds it: the store's `{kind:'glyph'|'image', svg|dataUrl}` becomes `{svg|image}`. */
function normaliseCustom(e) {
  const out = { id: e.id, name: e.name };
  if (typeof e.svg === 'string') out.svg = e.svg;
  const image = e.image !== undefined ? e.image : e.dataUrl;
  if (typeof image === 'string') out.image = image;
  if (e.usedBy !== undefined) out.usedBy = e.usedBy;
  return out;
}

function selectionOf(entry) {
  return entry.image !== undefined ? { icon: '', iconImage: entry.image } : { icon: entry.svg || '', iconImage: '' };
}

export function createAgentIconPicker({
  doc, value = {}, getColor, agents = [], fetchImpl = (...a) => globalThis.fetch(...a), confirm, onChange,
} = {}) {
  const win = doc.defaultView;
  const askConfirm = confirm || (async ({ message }) => win.confirm(message));
  let sel = { icon: typeof value.icon === 'string' ? value.icon : '', iconImage: typeof value.iconImage === 'string' ? value.iconImage : '' };
  let selectedId = null;
  let custom = [];
  let query = '';
  let color = trim(typeof getColor === 'function' ? getColor() : '') || 'amber';
  let draft = null;           // null | { kind:'glyph', svg } | { kind:'image', fileName, mime, dataUrl } | { kind:'broken' }
  let busy = false;
  let loadToken = 0;
  let readToken = 0;          // bumped by every action that supersedes a pending file read
  let destroyed = false;
  const readers = new Set();
  const listeners = [];

  // ── tiny DOM helpers ───────────────────────────────────────────────────────
  const h = (tag, cls, txt) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined) e.textContent = txt;
    return e;
  };
  const on = (target, type, fn) => {
    target.addEventListener(type, fn);
    listeners.push(() => target.removeEventListener(type, fn));
  };
  const button = (cls, label) => {
    const b = h('button', `btn btn-sm ${cls}`, label);
    b.type = 'button';
    return b;
  };
  const hiddenInput = (cls) => {
    const i = h('input', cls);
    i.type = 'hidden';
    return i;
  };
  const glyphSvg = (body) => {
    const s = doc.createElementNS(SVG_NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('fill', 'none');
    s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '2');
    s.setAttribute('stroke-linecap', 'round');
    s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true');
    s.innerHTML = body;                                  // agentIconOf output: sanitised, or the shipped placeholder
    return s;
  };

  /** The tile for what `agentIconOf` says to draw: a tinted glyph, or an untinted <img> fitted inside. */
  function pictureTile(pic) {
    if (pic.kind === 'image') {
      const t = h('span', 'wfl-ic is-img');
      const img = doc.createElement('img');             // never markup: the URL passed isIconImageUrl
      img.src = pic.src;
      img.alt = '';
      t.appendChild(img);
      return t;
    }
    const t = h('span', `wfl-ic h-${color}`);
    t.dataset.glyph = '1';
    t.appendChild(glyphSvg(pic.svg));
    return t;
  }
  /** Built-in and general fragments ship with the app; a custom or legacy one is vetted by agentIconOf. */
  const picOf = (entry, trusted) => agentIconOf({
    icon: entry.svg || '', iconImage: entry.image || '', origin: trusted ? 'builtin' : 'user',
  });

  // ── layout ─────────────────────────────────────────────────────────────────
  const root = h('div', 'aip-root');
  const iconInput = hiddenInput('agent-f-icon');
  const imageInput = hiddenInput('agent-f-iconimage');
  const stagedInput = hiddenInput('agent-f-iconstaged');

  const previewBox = h('div', 'aip-preview');
  const previewTile = h('div', 'aip-preview-tile');
  const previewName = h('div', 'aip-preview-name');
  previewBox.append(previewTile, previewName);
  const removeBtn = button('aip-remove', 'Remove icon');
  const head = h('div', 'aip-head');
  head.append(previewBox, removeBtn);

  const searchWrap = h('label', 'aip-search aip-transient');
  const searchInput = h('input', 'aip-search-input');
  searchInput.type = 'search';
  searchInput.placeholder = 'Search icons';
  searchWrap.append(h('span', 'aip-search-label', 'Search icons'), searchInput);

  const gallery = h('div', 'aip-gallery');
  gallery.setAttribute('role', 'group');
  gallery.setAttribute('aria-label', 'Icon gallery');

  const fileInput = h('input', 'aip-file aip-transient');
  fileInput.type = 'file';
  fileInput.accept = 'image/png,image/svg+xml,.png,.svg';
  fileInput.hidden = true;
  const uploadBtn = button('aip-upload', 'Upload image');
  const pasteBtn = button('aip-paste-toggle', 'Paste markup');
  pasteBtn.setAttribute('aria-expanded', 'false');
  const actions = h('div', 'aip-actions');
  actions.append(uploadBtn, pasteBtn, fileInput);

  const pasteWrap = h('div', 'aip-paste-wrap aip-transient');
  pasteWrap.hidden = true;
  const pasteArea = h('textarea', 'aip-paste');
  pasteArea.rows = 4;
  pasteArea.placeholder = '<svg viewBox="0 0 24 24">…</svg>';
  pasteArea.setAttribute('aria-label', 'SVG markup');
  pasteWrap.appendChild(pasteArea);

  const stage = h('div', 'aip-stage aip-transient');
  stage.hidden = true;
  const nameInput = h('input', 'aip-stage-name');
  nameInput.type = 'text';
  nameInput.maxLength = 40;
  nameInput.placeholder = 'Name this icon';
  nameInput.setAttribute('aria-label', 'Icon name');
  const addBtn = button('btn-primary aip-add', 'Add to gallery');
  const cancelBtn = button('aip-cancel', 'Cancel');
  stage.append(nameInput, addBtn, cancelBtn);

  const statusLine = h('p', 'aip-status');
  statusLine.setAttribute('role', 'status');

  root.append(iconInput, imageInput, stagedInput, head, searchWrap, gallery, actions, pasteWrap, stage, statusLine);

  // ── state → DOM ────────────────────────────────────────────────────────────
  const say = (msg) => { statusLine.textContent = msg || ''; };
  const hasSelection = () => Boolean(sel.icon || sel.iconImage);
  const staged = () => draft && draft.kind !== 'broken';

  function allEntries() {
    return buildGallery({ agents, custom });
  }
  const matches = (entry) => (entry.image !== undefined
    ? Boolean(sel.iconImage) && sel.iconImage === entry.image
    : !sel.iconImage && Boolean(sel.icon) && trim(entry.svg) === trim(sel.icon));
  /** The one gallery entry that is "the" selection: the picked id while it still matches, else the first match. */
  function selectedEntry(entries) {
    const picked = entries.find((e) => e.id === selectedId);
    return picked && matches(picked) ? picked : entries.find(matches) || null;
  }

  function renderPreview(entries) {
    previewTile.textContent = '';
    let pic;
    let name;
    if (draft) {
      pic = draft.kind === 'image' ? agentIconOf({ iconImage: draft.dataUrl }) : agentIconOf({ icon: draft.kind === 'glyph' ? draft.svg : '', origin: 'builtin' });
      name = trim(nameInput.value) || (draft.kind === 'broken' ? '' : 'New icon');
    } else if (hasSelection()) {
      const entry = selectedEntry(entries);
      pic = entry ? picOf(entry, entry.kind !== 'custom') : agentIconOf({ icon: sel.icon, iconImage: sel.iconImage });
      name = entry ? entry.name : 'Current icon';
    } else {
      pic = agentIconOf({});
      name = 'No icon';
    }
    previewTile.appendChild(pictureTile(pic));
    previewName.textContent = name;
  }

  function galleryCell(entry, pressed) {
    const cell = h('div', 'aip-cell');
    const b = h('button', 'aip-tile');
    b.type = 'button';
    b.dataset.iconId = entry.id;
    b.title = entry.name;
    b.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    b.appendChild(pictureTile(picOf(entry, entry.kind !== 'custom')));
    cell.appendChild(b);
    if (entry.removable) {
      const x = h('button', 'aip-tile-x');
      x.appendChild(icon(doc, 'x', 10));
      x.type = 'button';
      x.dataset.removeId = entry.id;
      x.setAttribute('aria-label', `Remove ${entry.name} from the gallery`);
      cell.appendChild(x);
    }
    return cell;
  }

  function renderGallery(entries) {
    gallery.textContent = '';
    const current = selectedEntry(entries);
    if (hasSelection() && !current) {
      const pinned = h('div', 'aip-cell');
      const b = h('button', 'aip-tile');
      b.type = 'button';
      b.dataset.iconId = PINNED_ID;
      b.title = 'Current icon';
      b.setAttribute('aria-pressed', 'true');
      b.appendChild(pictureTile(agentIconOf({ icon: sel.icon, iconImage: sel.iconImage })));
      pinned.appendChild(b);
      gallery.appendChild(pinned);
    }
    const shown = filterGallery(entries, query);
    for (const entry of shown) gallery.appendChild(galleryCell(entry, current !== null && entry.id === current.id));
    if (!shown.length) {
      const empty = h('div', 'aip-empty');
      empty.append(h('span', '', `No icons found for "${trim(query)}".`));
      const clear = button('aip-clear', 'Clear search');
      empty.appendChild(clear);
      gallery.appendChild(empty);
    }
  }

  function render() {
    const entries = allEntries();
    iconInput.value = sel.icon;
    imageInput.value = sel.iconImage;
    stagedInput.value = staged() ? '1' : '';
    removeBtn.disabled = !hasSelection();
    stage.hidden = !staged();
    renderPreview(entries);
    renderGallery(entries);
  }

  function notify() {
    if (typeof onChange === 'function') onChange(read());
  }
  function read() {
    return { icon: sel.icon, iconImage: sel.iconImage };
  }

  function clearStaging() {
    readToken++;
    draft = null;
    nameInput.value = '';
    pasteArea.value = '';
    pasteWrap.hidden = true;
    pasteBtn.setAttribute('aria-expanded', 'false');
  }

  function choose(entry) {
    clearStaging();
    sel = selectionOf(entry);
    selectedId = entry.id;
    say('');
    render();
    notify();
  }

  // ── the shared gallery ─────────────────────────────────────────────────────
  async function reload() {
    const token = ++loadToken;
    let list = null;
    try {
      const res = await fetchImpl(ICONS_URL);
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.icons)) list = data.icons.filter((e) => e && typeof e.id === 'string').map(normaliseCustom);
      }
    } catch {
      list = null;
    }
    if (destroyed || token !== loadToken) return;
    if (list) {
      custom = list;
      if (statusLine.textContent === MSG_LOAD_FAILED) say('');
    } else {
      custom = [];
      say(MSG_LOAD_FAILED);
    }
    render();
  }

  async function failureText(res, fallback) {
    try {
      const body = await res.json();
      return trim(body && body.error) || fallback;
    } catch {
      return fallback;
    }
  }

  async function addToGallery() {
    if (busy || !staged()) return;
    const named = checkIconName(nameInput.value);
    if (!named.ok) { say(named.message); return; }
    const body = draft.kind === 'glyph'
      ? { name: named.name, markup: draft.svg }
      : { name: named.name, fileName: draft.fileName, mime: draft.mime, dataBase64: draft.dataUrl.slice(draft.dataUrl.indexOf(',') + 1) };
    const sent = draft;                                  // a Cancel, paste or pick meanwhile makes this stale
    const sentRead = readToken;
    const current = () => draft === sent && readToken === sentRead;
    busy = true;
    addBtn.disabled = true;
    try {
      const res = await fetchImpl(ICONS_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) {
        const msg = await failureText(res, MSG_ADD_FAILED);
        if (!destroyed && current()) say(msg);
        return;
      }
      const data = await res.json();
      if (destroyed) return;
      const raw = data && data.icon;
      if (!raw || typeof raw.id !== 'string') { if (current()) say(MSG_ADD_FAILED); return; }
      if (current()) {
        const entry = raw.kind === 'builtin' || raw.kind === 'general' ? { id: raw.id, name: raw.name, svg: raw.svg } : normaliseCustom(raw);
        choose(entry);
        if (data.duplicate) say(MSG_DUPLICATE);
      }
      await reload();
    } catch {
      if (!destroyed && current()) say(MSG_ADD_FAILED);
    } finally {
      busy = false;
      addBtn.disabled = false;
    }
  }

  async function removeCustom(entry) {
    const n = Number(entry.usedBy) || 0;
    const message = n > 0
      ? `${n} ${n === 1 ? 'agent still uses' : 'agents still use'} this icon; ${n === 1 ? 'it' : 'they'} will keep showing it.`
      : `Remove "${entry.name}" from the gallery?`;
    const ok = await askConfirm({ title: 'Remove icon from the gallery', message, danger: true, confirmLabel: 'Remove' });
    if (destroyed || !ok) return;
    try {
      const res = await fetchImpl(`${ICONS_URL}/${encodeURIComponent(entry.id)}`, { method: 'DELETE' });
      if (!res.ok) {
        const msg = await failureText(res, MSG_REMOVE_FAILED);
        if (!destroyed) say(msg);
        return;
      }
    } catch {
      if (!destroyed) say(MSG_REMOVE_FAILED);
      return;
    }
    if (destroyed) return;
    say('');
    await reload();                                      // the form's own selection is left as it is
  }

  // ── upload and paste ───────────────────────────────────────────────────────
  function stageImage(file, bytes) {
    const checked = checkIconFile({ bytes });
    if (!checked.ok) { say(checked.message); return; }
    pasteArea.value = '';
    pasteWrap.hidden = true;
    pasteBtn.setAttribute('aria-expanded', 'false');
    draft = { kind: 'image', fileName: file.name, mime: checked.mime, dataUrl: imageDataUrl(checked.mime, bytes) };
    nameInput.value = fileNameToIconName(file.name);
    say('');
    render();
  }

  function onFileChosen() {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    try { fileInput.value = ''; } catch { /* a file input can only be reset to '' */ }
    const mine = ++readToken;                            // every pick, even a refused one, supersedes an older read
    if (file.size > ICON_IMAGE_MAX_BYTES) { say(MSG_TOO_BIG); return; }
    const reader = new win.FileReader();
    readers.add(reader);
    reader.onload = () => {
      readers.delete(reader);
      if (destroyed || mine !== readToken) return;
      stageImage(file, new Uint8Array(reader.result));
    };
    reader.onerror = () => {
      readers.delete(reader);
      if (!destroyed && mine === readToken) say(MSG_UNREADABLE_FILE);
    };
    reader.readAsArrayBuffer(file);
  }

  function onPaste() {
    readToken++;
    const markup = pasteArea.value;
    if (!markup.trim()) {
      draft = null;
      say('');
      render();
      return;
    }
    const checked = checkPastedMarkup(markup);
    if (!checked.ok) {
      draft = { kind: 'broken' };
      say(checked.message);
    } else {
      if (!staged() || draft.kind === 'image') nameInput.value = '';
      draft = { kind: 'glyph', svg: checked.svg };
      say('');
    }
    render();
  }

  // ── events ─────────────────────────────────────────────────────────────────
  on(gallery, 'click', (ev) => {
    const target = ev.target && ev.target.closest ? ev.target : null;
    if (!target) return;
    const x = target.closest('[data-remove-id]');
    if (x) {
      const entry = custom.map((c) => ({ ...c, removable: true })).find((c) => c.id === x.dataset.removeId);
      if (entry) removeCustom(entry);
      return;
    }
    if (target.closest('.aip-clear')) {
      query = '';
      searchInput.value = '';
      render();
      return;
    }
    const tile = target.closest('button[data-icon-id]');
    if (!tile || tile.dataset.iconId === PINNED_ID) return;
    const entry = allEntries().find((e) => e.id === tile.dataset.iconId);
    if (entry) choose(entry);
  });
  on(searchInput, 'input', () => { query = searchInput.value; renderGallery(allEntries()); });
  on(removeBtn, 'click', () => {
    sel = { icon: '', iconImage: '' };
    selectedId = null;
    say('');
    render();
    notify();
  });
  on(uploadBtn, 'click', () => fileInput.click());
  on(fileInput, 'change', onFileChosen);
  on(pasteBtn, 'click', () => {
    pasteWrap.hidden = !pasteWrap.hidden;
    pasteBtn.setAttribute('aria-expanded', pasteWrap.hidden ? 'false' : 'true');
    if (!pasteWrap.hidden) pasteArea.focus();
  });
  on(pasteArea, 'input', onPaste);
  on(nameInput, 'input', () => renderPreview(allEntries()));
  on(addBtn, 'click', addToGallery);
  on(cancelBtn, 'click', () => { clearStaging(); say(''); render(); });

  const picker = {
    el: root,
    read,
    setColor(c) {
      const next = trim(c);
      if (!next || next === color) return;
      color = next;
      for (const t of root.querySelectorAll('.wfl-ic[data-glyph]')) {
        t.className = `wfl-ic h-${color}`;
      }
    },
    reload,
    destroy() {
      destroyed = true;
      for (const r of readers) { try { r.abort(); } catch { /* already done */ } }
      readers.clear();
      for (const off of listeners.splice(0)) off();
    },
  };
  root.__picker = picker;

  render();
  reload();
  return picker;
}
