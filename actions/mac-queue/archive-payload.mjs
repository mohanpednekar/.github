// Conservative automatic Dev equivalence, not a byte-identical rebuild claim.
// A skip recognizes that changed Git tree paths are outside every reviewed
// archive input. It never relabels an existing binary or receipt.
export const archivePolicyVersion = 1;
const oid = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);

// These exact archive paths were audited. Unknown projects, workflows,
// docs, catalogs, scripts, dependencies, assets, sign/config changes and
// native tests are deliberately NOT classified as irrelevant.
// TENS CHANGELOG.md is embedded by Vite; native test-only corrections
// cannot be skipped because Nightly checks out the exact signed source.
const rootGuidance = new Set(['README.md','AGENTS.md','CLAUDE.md']);
const graphOutputs = new Set([
  'graphify-out/.graphify_labels.json','graphify-out/.graphify_labels.json.sig',
  'graphify-out/.graphify_labels.pending.json','graphify-out/.graphify_partition_cache.json',
  'graphify-out/GRAPH_REPORT.md','graphify-out/graph.html','graphify-out/graph.json',
]);
export function hasReviewedArchivePolicy(repository,workflow) {
  return (repository==='mohanpednekar/tens' && workflow==='store-release.yml') ||
    (repository==='mohanpednekar/logiverse' && workflow==='testflight.yml');
}
function irrelevant(repository,path) {
  if (rootGuidance.has(path)) return true;
  if (repository==='mohanpednekar/tens') {
    // Playwright and Linux tooling tests live outside Capacitor and the
    // Watch input graph; arbitrary src/** test paths remain included.
    return path==='src/CLAUDE.md' || graphOutputs.has(path) ||
      /^e2e\/[\w./-]+\.e2e\.js$/.test(path) ||
      /^scripts\/[\w./-]+\.test\.(?:js|mjs)$/.test(path);
  }
  return path==='HAPTICS.md' || /^tools\/[\w.-]+\.test\.mjs$/.test(path);
}

// GitHub recursive trees can truncate; a partial listing cannot prove a
// negative. Check path/type/mode/blob identity in both complete trees.
function inventory(value) {
  if (!value || !oid(value.sha) || value.truncated!==false || !Array.isArray(value.tree)) return null;
  const paths=new Map(), dirs=new Set();
  for (const n of value.tree) {
    if (typeof n.path!=='string' || n.path.split('/').some(part=>!part || part==='.' || part==='..') ||
        /[\u0000-\u001f\\]/.test(n.path) || paths.has(n.path) || !oid(n.sha)) return null;
    if (n.type==='tree' && n.mode==='040000') dirs.add(n.path);
    else if (!((n.type==='blob' && ['100644','100755','120000'].includes(n.mode)) ||
               (n.type==='commit' && n.mode==='160000'))) return null;
    paths.set(n.path,n);
  }
  // A complete recursive response contains each ancestor tree. File/dir
  // collisions or empty-tree differences fail closed.
  for (const path of paths.keys()) {
    const split=path.lastIndexOf('/');
    if (split>=0 && !dirs.has(path.slice(0,split))) return null;
  }
  return {paths,dirs};
}

// Exact changed regular-file paths iff every change is reviewed non-archive
// material. null means archive normally, including ambiguous evidence.
export function equivalentArchivePaths(repository,workflow,before,after) {
  if (!hasReviewedArchivePolicy(repository,workflow)) return null;
  const a=inventory(before), b=inventory(after);
  if (!a || !b || a.dirs.size!==b.dirs.size || [...a.dirs].some(d=>!b.dirs.has(d))) return null;
  const changed=[];
  for (const path of new Set([...a.paths.keys(),...b.paths.keys()])) {
    if (a.dirs.has(path)) continue;
    const x=a.paths.get(path), y=b.paths.get(path);
    if (x?.sha===y?.sha && x?.mode===y?.mode && x?.type===y?.type) continue;
    // Even an allowed path cannot skip executable/mode changes, symlinks,
    // submodules or tree replacements, on either side.
    if (!irrelevant(repository,path) || [x,y].some(n=>n && (n.type!=='blob' || n.mode!=='100644'))) return null;
    changed.push(path);
  }
  return changed.sort();
}

// Existing pin-dev-receipt emits exactly four independently verified fields.
// Missing/duplicate/malformed output is never evidence for a skip.
export function parsePinnedDevReceipt(text) {
  if (typeof text!=='string' || !text.trim()) return null;
  const rows=text.trim().split('\n').map(line=>line.split('='));
  if (rows.length!==4 || rows.some(r=>r.length!==2) || new Set(rows.map(r=>r[0])).size!==4) return null;
  const v=Object.fromEntries(rows);
  if (!oid(v.sha) || !/^\d+\.\d+\.\d+$/.test(v.version??'') || !/^[1-9]\d*$/.test(v.build??'') ||
      !/^[1-9]\d*$/.test(v['run-id']??'')) return null;
  return {sha:v.sha,version:v.version,build:v.build,runId:v['run-id']};
}
