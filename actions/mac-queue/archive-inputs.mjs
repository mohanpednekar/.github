// Source-only observation for #44. No admission or delivery decision may consume
// this value as proof of archive equivalence: runtime configuration, signing,
// toolchain, resolved dependencies and actual signed receipt are separate.
import { createHash } from 'node:crypto';

const SCHEMA = 'archive-source-observation-v1';
const SHA = /^[a-f0-9]{40}$/;
const instructions = ['.github/copilot-instructions.md', 'AGENTS.md', 'CLAUDE.md', 'README.md'];
// These exact exclusions are intentionally narrow and versioned. They are advisory
// until archive jobs are constrained to a real input projection. Unknown paths
// always participate, including all package metadata, app assets and resources.
const exclusions = Object.freeze({
  'mohanpednekar/tens': Object.freeze([...instructions,
    '.github/workflows/ios-native-tests.yml',
    '.github/workflows/native-validation.yml',
    'graphify-out/.graphify_labels.json',
    'graphify-out/.graphify_labels.json.sig',
    'graphify-out/.graphify_labels.pending.json',
    'graphify-out/.graphify_partition_cache.json',
    'graphify-out/GRAPH_REPORT.md',
    'graphify-out/graph.html',
    'graphify-out/graph.json',
  ]),
  'mohanpednekar/sutark': Object.freeze([...instructions,
    '.github/workflows/native-tests.yml',
    '.github/workflows/native-validation.yml',
    'tools/native-queue.test.mjs',
  ]),
});

const compareBytes = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
const gitTreeHash = bytes => createHash('sha1')
  .update(`tree ${bytes.length}\0`).update(bytes).digest('hex');
const validPath = path => typeof path === 'string' && path.length &&
  Buffer.from(path, 'utf8').toString('utf8') === path &&
  !/[\x00-\x1f\x7f\\]/.test(path) &&
  path.split('/').every(part => part && part !== '.' && part !== '..' &&
    part.toLowerCase() !== '.git');
const basename = path => path.slice(path.lastIndexOf('/') + 1);
const dirname = path => path.slice(0, Math.max(0, path.lastIndexOf('/')));

// Reconstruct every Git tree object from the recursive response, including
// excluded files. A truncated, omitted, altered or ambiguous entry cannot
// become an apparently equivalent projection. expectedTreeSha must come from
// the caller's independently verified exact source commit.
function verifyCompleteTree(expectedTreeSha, response) {
  if (typeof expectedTreeSha !== 'string' || !SHA.test(expectedTreeSha) || response?.sha !== expectedTreeSha ||
      response.truncated !== false || !Array.isArray(response.tree))
    throw new Error('Unverified complete source tree');
  const nodes = new Map();
  const children = new Map([['', []]]);
  for (const entry of response.tree) {
    if (!entry || !validPath(entry.path) || typeof entry.sha !== 'string' || !SHA.test(entry.sha) ||
        nodes.has(entry.path))
      throw new Error('Malformed or duplicate source tree entry');
    const isTree = entry.type === 'tree' && entry.mode === '040000';
    const isFile = entry.type === 'blob' && ['100644', '100755'].includes(entry.mode);
    if (!isTree && !isFile)
      throw new Error('Unsupported source tree entry mode or type');
    nodes.set(entry.path, { path: entry.path, mode: entry.mode, sha: entry.sha, isTree });
    if (isTree) children.set(entry.path, []);
  }
  for (const node of nodes.values()) {
    const parent = dirname(node.path);
    if (!children.has(parent)) throw new Error('Missing or non-directory source parent');
    children.get(parent).push(node);
  }
  for (const [path, entries] of children) {
    const sorted = entries.slice().sort((a, b) => compareBytes(
      basename(a.path) + (a.isTree ? '/' : ''),
      basename(b.path) + (b.isTree ? '/' : '')));
    const bytes = Buffer.concat(sorted.flatMap(entry => [
      Buffer.from(`${entry.isTree ? '40000' : entry.mode} ${basename(entry.path)}\0`),
      Buffer.from(entry.sha, 'hex'),
    ]));
    if (gitTreeHash(bytes) !== (path ? nodes.get(path).sha : expectedTreeSha))
      throw new Error('Source tree object does not match its exact hash');
  }
  return [...nodes.values()].filter(node => !node.isTree);
}

/**
 * Advisory, deterministic digest of repository input candidates. Does not
 * read files, execute code, resolve dependencies, or reveal secret values.
 * Equal digests never authorize skipping an archive. Signed build evidence
 * and an actual enforced input projection are not yet produced by callers.
 */
export function observeArchiveSource({ repo, expectedTreeSha, response } = {}) {
  if (typeof repo !== 'string' || !Object.hasOwn(exclusions, repo))
    throw new Error('Unknown archive source policy');
  const all = verifyCompleteTree(expectedTreeSha, response);
  const ignored = exclusions[repo].slice().sort(compareBytes);
  const ignoredSet = new Set(ignored);
  const files = all.filter(node => !ignoredSet.has(node.path))
    .sort((a, b) => compareBytes(a.path, b.path))
    .map(({ path, mode, sha }) => [path, mode, sha]);
  const fingerprint = createHash('sha256')
    .update(JSON.stringify({ schema: SCHEMA, repo, ignored, files }))
    .digest('hex');
  return {
    kind: SCHEMA, repo, treeSha: expectedTreeSha, sourceFingerprint: fingerprint,
    includedCount: files.length, excludedPaths: all.filter(node => ignoredSet.has(node.path))
      .map(node => node.path).sort(compareBytes), advisoryOnly: true,
  };
}
