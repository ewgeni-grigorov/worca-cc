// src/core/pr-template.mjs
// The repository's own pull request template, read from git (not from a worktree that may be gone).
// Locations follow what each host recognises; Bitbucket has no file convention, so it gets none.
// A PULL_REQUEST_TEMPLATE/ directory of several templates is deliberately ignored: which one applies
// is the author's choice on the host, so the default three-section draft is the honest fallback.
import { execFile } from 'node:child_process';

/** The longest template handed to the model; a longer one is cut at a line break. */
export const PR_TEMPLATE_CAP = 8_000;

const NAME = 'pull_request_template.md';
const DIRS = {
  github: ['.github', '', 'docs'],
  azure: ['.azuredevops', '.vsts', 'docs', ''],
};

/** Directories ('' = repo root) searched for `forge`, in priority order; [] when the host has no convention. */
export function templateDirs(forge = 'github') {
  if (forge === 'azure') return DIRS.azure;
  if (forge === 'bitbucket' || forge === 'bitbucket-server') return [];
  return DIRS.github;
}

function defaultGit(args, cwd) {
  return new Promise((done) => {
    execFile('git', args, { cwd, timeout: 10_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
      done(err ? null : stdout);
    });
  });
}

/** Cut `text` to PR_TEMPLATE_CAP at a line break (pure). */
export function capTemplate(text) {
  const t = String(text ?? '');
  if (t.length <= PR_TEMPLATE_CAP) return t;
  const cut = t.slice(0, PR_TEMPLATE_CAP);
  const nl = cut.lastIndexOf('\n');
  return (nl >= PR_TEMPLATE_CAP * 0.8 ? cut.slice(0, nl) : cut).trimEnd();
}

/**
 * The repo's PR template text for `forge`, or null. Reads at the first of `refs` that resolves
 * (the PR's base branch, then the run's feature branch / HEAD). `git` is injectable for tests:
 * (args, cwd) -> stdout string, or null on failure.
 * @returns {Promise<string|null>}
 */
export async function findPrTemplate(projectDir, { forge = 'github', refs = ['HEAD'], git = defaultGit } = {}) {
  const dirs = templateDirs(forge);
  if (!projectDir || !dirs.length) return null;
  for (const ref of refs.filter(Boolean)) {
    for (const dir of dirs) {
      const listing = await git(['ls-tree', '--full-tree', '--name-only', ref, ...(dir ? [`${dir}/`] : [])], projectDir);
      if (listing == null) break;   // this ref does not resolve: try the next one
      const path = listing.split('\n').map((l) => l.trim()).find((l) => (dir ? l.slice(dir.length + 1) : l).toLowerCase() === NAME
        && (!dir || l.toLowerCase().startsWith(`${dir.toLowerCase()}/`)));
      if (!path) continue;
      const text = await git(['show', `${ref}:${path}`], projectDir);
      if (text != null && text.trim()) return capTemplate(text.replace(/\r\n/g, '\n'));
    }
  }
  return null;
}

// A template's bare `Closes #` placeholder: with nothing after the number sign it would reach the PR as a
// broken empty reference beside worca's own Closes/Refs line (added on create), so the empty line is dropped.
const EMPTY_ISSUE_LINE = /^[ \t]*(?:[-*][ \t]+)?(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?)(?:[ \t]*:[ \t]*#?|[ \t]*#)[ \t]*(?:<!--.*?-->)?[ \t]*$/i;

/** Drop lines that are only an empty issue reference, and the blank line that was left doubled (pure). */
export function dropEmptyIssueRefs(text) {
  const lines = String(text ?? '').split('\n');
  const kept = lines.filter((l) => !EMPTY_ISSUE_LINE.test(l));
  return kept.length === lines.length ? kept.join('\n') : kept.join('\n').replace(/\n{3,}/g, '\n\n');
}
