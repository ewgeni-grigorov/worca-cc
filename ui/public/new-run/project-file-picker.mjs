// ui/public/new-run/project-file-picker.mjs — New run › Plan › From the project › Browse…: a small folder browser that
// settles with the path of a .md file in the project. It reads GET /api/tools/files (the Files tab's route), which
// already keeps every path inside the project, so no server code is new. Folders open, .md files pick, every other
// entry is shown but cannot be picked. A workspace names its member first; its pick is "<projectKey>:<path>", the form
// the server takes (docs/runs.md "Build from a plan"). The rows are the run picker's own classes.
import { h } from '../script-forms.mjs';
import { openPickerShell } from '../artifact-picker.mjs';

const isMarkdown = (name) => /\.md$/i.test(name);
const join = (dir, name) => (dir ? `${dir}/${name}` : name);

/**
 * Resolves the picked path, or `null` on the shell's own Close (no Cancel: it would only repeat Close). `api.files(projectKey, path)` answers
 * `{ ok, status, data: { entries: [{ name, type, size }], truncated } }`. Pass `projectKey` for one project, or
 * `members` (the workspace's project keys) for a workspace.
 */
export function openProjectFilePicker({ doc = globalThis.document, api, modal, projectKey = '', members = null } = {}) {
  const keys = Array.isArray(members) && members.length ? members : null;
  return openPickerShell({ doc, modal, title: 'Pick a plan file', cancel: false, setup: ({ body, done, failed, isSettled }) => {
    let member = keys ? keys[0] : projectKey;
    let dir = '';
    let seq = 0;

    const seg = keys ? h(doc, 'div', 'seg') : null;
    if (seg) {
      seg.setAttribute('role', 'group');
      seg.setAttribute('aria-label', 'Project');
      for (const k of keys) {
        const b = h(doc, 'button', '', k);
        b.type = 'button';
        b.dataset.member = k;
        seg.appendChild(b);
      }
    }
    const crumbs = h(doc, 'nav', 'apick-crumbs');
    crumbs.setAttribute('aria-label', 'Folder');
    const list = h(doc, 'div', 'apick');
    body.append(...(seg ? [seg] : []), crumbs, list);

    function paintSeg() {
      if (!seg) return;
      for (const b of seg.querySelectorAll('button')) {
        const on = b.dataset.member === member;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      }
    }

    function paintCrumbs() {
      crumbs.replaceChildren();
      const parts = dir ? dir.split('/') : [];
      const add = (label, path) => {
        const b = h(doc, 'button', 'btn btn-sm apick-crumb', label);
        b.type = 'button';
        b.dataset.path = path;
        b.disabled = path === dir;
        crumbs.appendChild(b);
      };
      add(keys ? member : 'Project', '');
      parts.forEach((seg1, i) => add(seg1, parts.slice(0, i + 1).join('/')));
    }

    function row(cls, name, kind, { disabled = false } = {}) {
      const r = h(doc, 'button', cls);
      r.type = 'button';
      r.dataset.name = name;
      r.disabled = disabled;
      // A row that cannot be picked reads as a hint (the library's muted text), not as a link.
      r.append(h(doc, 'span', `${cls === 'apick-run' ? 'apick-run-title' : 'apick-art-name'}${disabled ? ' hint' : ''}`, name),
        ...(kind ? [h(doc, 'span', 'apick-run-meta', kind)] : []));
      return r;
    }

    function paintList(entries, truncated) {
      list.replaceChildren();
      if (dir) {
        const up = h(doc, 'button', 'apick-run apick-up');
        up.type = 'button';
        up.append(h(doc, 'span', 'apick-run-title', '↑ Up'));
        list.appendChild(up);
      }
      const rows = Array.isArray(entries) ? entries : [];
      for (const e of rows) {
        if (!e || typeof e.name !== 'string') continue;
        if (e.type === 'dir') list.appendChild(row('apick-run', e.name, 'folder'));
        else if (e.type === 'file') list.appendChild(row('apick-art', e.name, isMarkdown(e.name) ? '' : 'not a .md file', { disabled: !isMarkdown(e.name) }));
        else list.appendChild(row('apick-art', e.name, 'not a .md file', { disabled: true }));
      }
      if (!rows.length) list.appendChild(h(doc, 'div', 'apick-empty', 'This folder is empty.'));
      if (truncated) list.appendChild(h(doc, 'div', 'apick-empty', 'Only the first entries are shown. Type the path instead.'));
    }

    // Every move bumps `seq`: a folder that answers after a newer click is dropped, not painted over it. `member` and
    // `dir` are what is painted, so they change together, only once a listing has arrived: a click on a row that is
    // still on screen (or after a failed load) resolves against that row's own member and folder.
    async function go(path, next = member) {
      const my = ++seq;
      const old = body.querySelector('.apick-err');
      if (old) old.remove();
      const r = await api.files(next, path);
      if (isSettled() || my !== seq) return;
      if (!r.ok) return failed(r);
      member = next;
      dir = path;
      paintSeg();
      paintCrumbs();
      paintList(r.data && r.data.entries, r.data && r.data.truncated);
    }

    body.addEventListener('click', (e) => {
      const t = e.target;
      if (!t.closest) return;
      const m = t.closest('[data-member]');
      if (m) { void go('', m.dataset.member); return; }
      const crumb = t.closest('.apick-crumb');
      if (crumb) { void go(crumb.dataset.path); return; }
      if (t.closest('.apick-up')) { void go(dir.split('/').slice(0, -1).join('/')); return; }
      const folder = t.closest('.apick-run');
      if (folder) { void go(join(dir, folder.dataset.name)); return; }
      const file = t.closest('.apick-art');
      if (file && !file.disabled) done(keys ? `${member}:${join(dir, file.dataset.name)}` : join(dir, file.dataset.name));
    });
    return () => go('');
  } });
}
