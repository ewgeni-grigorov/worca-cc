// test/pr-template.test.mjs — the repo's PR template: lookup per forge, size cap, empty `Closes #` handling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPrTemplate, templateDirs, capTemplate, dropEmptyIssueRefs, PR_TEMPLATE_CAP } from '../src/core/pr-template.mjs';

// A fake git over { ref: { path: text } }: ls-tree lists one directory level, show reads a blob.
function fakeGit(tree) {
  return async (args) => {
    const [cmd, a] = args.filter((x) => x !== '--name-only' && x !== '--full-tree');
    const files = tree[cmd === 'ls-tree' ? a : a.split(':')[0]];
    if (!files) return null;
    if (cmd === 'show') return files[a.slice(a.indexOf(':') + 1)] ?? null;
    const dir = args[args.length - 1].endsWith('/') ? args[args.length - 1] : '';
    return Object.keys(files).filter((p) => (dir ? p.startsWith(dir) && !p.slice(dir.length).includes('/') : !p.includes('/'))).join('\n');
  };
}

test('templateDirs: per host', () => {
  assert.deepEqual(templateDirs('github'), ['.github', '', 'docs']);
  assert.deepEqual(templateDirs('azure'), ['.azuredevops', '.vsts', 'docs', '']);
  assert.deepEqual(templateDirs('bitbucket'), []);
  assert.deepEqual(templateDirs('bitbucket-server'), []);
});

test('findPrTemplate: GitHub finds .github first, case-insensitively', async () => {
  const git = fakeGit({ main: { '.github/PULL_REQUEST_TEMPLATE.md': '## What\n', 'pull_request_template.md': 'root' } });
  assert.equal(await findPrTemplate('/p', { refs: ['main'], git }), '## What\n');
});

test('findPrTemplate: root and docs are found; a PULL_REQUEST_TEMPLATE/ directory is ignored', async () => {
  assert.equal(await findPrTemplate('/p', { refs: ['main'], git: fakeGit({ main: { 'pull_request_template.md': 'root' } }) }), 'root');
  assert.equal(await findPrTemplate('/p', { refs: ['main'], git: fakeGit({ main: { 'docs/pull_request_template.md': 'docs' } }) }), 'docs');
  assert.equal(await findPrTemplate('/p', { refs: ['main'], git: fakeGit({ main: { '.github/PULL_REQUEST_TEMPLATE/a.md': 'a' } }) }), null);
});

test('findPrTemplate: Azure looks in .azuredevops, not .github; Bitbucket looks nowhere', async () => {
  const git = fakeGit({ main: { '.github/pull_request_template.md': 'gh', '.azuredevops/pull_request_template.md': 'az' } });
  assert.equal(await findPrTemplate('/p', { forge: 'azure', refs: ['main'], git }), 'az');
  assert.equal(await findPrTemplate('/p', { forge: 'azure', refs: ['main'], git: fakeGit({ main: { '.github/pull_request_template.md': 'gh' } }) }), null);
  assert.equal(await findPrTemplate('/p', { forge: 'bitbucket', refs: ['main'], git }), null);
});

test('findPrTemplate: falls through unresolved refs to HEAD; none found is null', async () => {
  const git = fakeGit({ HEAD: { '.github/pull_request_template.md': 'head' } });
  assert.equal(await findPrTemplate('/p', { refs: ['gone', undefined, 'HEAD'], git }), 'head');
  assert.equal(await findPrTemplate('/p', { refs: ['HEAD'], git: fakeGit({ HEAD: { 'README.md': 'x' } }) }), null);
  assert.equal(await findPrTemplate('', { git }), null);
});

test('capTemplate: short text is untouched, long text is cut at a line break', () => {
  assert.equal(capTemplate('a\nb'), 'a\nb');
  const long = `${'x'.repeat(100)}\n`.repeat(200);
  const cut = capTemplate(long);
  assert.ok(cut.length <= PR_TEMPLATE_CAP);
  assert.ok(cut.endsWith('x'.repeat(100)));
});

test('dropEmptyIssueRefs: removes the bare placeholder, keeps a filled reference', () => {
  const t = '## What\nx\n- Fix\nResolved\n\nCloses #\n- Fixes #  \nRefs:\nCloses #12\nCloses owner/repo#3\n';
  assert.equal(dropEmptyIssueRefs(t), '## What\nx\n- Fix\nResolved\n\nCloses #12\nCloses owner/repo#3\n');
});

test('capTemplate: hard-cuts a long template with no late line break', () => {
  assert.equal(capTemplate('x'.repeat(9000)).length, PR_TEMPLATE_CAP);
});
