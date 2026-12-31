// Single canonical Studio authority. Verified stable numeric identity of the dedicated public Studio repository.
import { readConfig } from './controller.mjs';
import { createHash } from 'node:crypto';
export const CONTROLLER_REPO = 'Mohan-Pednekar-Studio/ci-orchestrator';
export const CONTROLLER_ID = '1518468066';
const targetRepos = Object.freeze(['Mohan-Pednekar-Studio/tens','Mohan-Pednekar-Studio/puzzall','Mohan-Pednekar-Studio/panchatarka']);
export function assertControllerIdentity(repository, repositoryId) {
  if (!/^\d+$/.test(CONTROLLER_ID) || repository !== CONTROLLER_REPO || repositoryId !== CONTROLLER_ID)
    throw new Error('Not the verified Studio controller repository; refusing to write queue state');
}
export function readControlConfig(raw) {
  const projects = readConfig(raw, 'Mohan-Pednekar-Studio');
  if (projects.length !== targetRepos.length || targetRepos.some(repo => !projects.some(p => p.repository === repo)) ||
      projects.some(p => p.branch !== 'main'))
    throw new Error('Queue registry does not match the three exact Studio repositories on main');
  return projects;
}
export function parseMigratedState(data) {
  if (data?.encoding !== 'base64' || typeof data.content !== 'string' ||
      !/^[a-f0-9]{40}$/.test(data.sha ?? ''))
    throw new Error('Migrated queue state has invalid provider metadata');
  const bytes = Buffer.from(data.content, 'base64');
  const hash = createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
  if (hash !== data.sha) throw new Error('Migrated queue state blob hash mismatch');
  const state = JSON.parse(bytes.toString('utf8'));
  if (!state || typeof state !== 'object' || !state.completed || Array.isArray(state.completed) ||
      typeof state.completed !== 'object' || !Array.isArray(state.manual) ||
      !Object.hasOwn(state, 'active') || (state.active !== null && typeof state.active !== 'object') ||
      !Number.isFinite(state.startedAt))
    throw new Error('Migrated queue state invalid; refusing to initialize a new history');
  return state;
}

// The predecessor was frozen before authority cutover. Recheck the exact
// immutable old blob on every new conductor start, not a moving fallback.
export const PREDECESSOR_PATH = '/repos/mohanpednekar/.github/contents/mac-queue-state.json?ref=mac-queue-state';
export function verifyFrozenPredecessor(data, expectedSha) {
  if (!/^[a-f0-9]{40}$/.test(expectedSha ?? '') || data?.sha !== expectedSha)
    throw new Error('Frozen predecessor SHA does not match the reviewed migration snapshot');
  const state = parseMigratedState(data);
  if (state.active !== null) throw new Error('Frozen predecessor still has an active grant');
  return state;
}

// Read the live predecessor ref, never an immutable historical blob alone.
// Prefer the controller's existing workflow token for public metadata.
// A repository-scoped token may be denied cross-repository access; only an
// explicit auth/access/rate-limit HTTP status gets one anonymous GET.
// Verification is outside the fallback catch: wrong or malformed state
// must fail closed and must never be replaced with another response.
export async function readFrozenPredecessor({own,anonymous},expectedSha) {
  const options={redirect:'error',cache:'no-store'};
  let data;
  try {
    data=await own(PREDECESSOR_PATH,options);
  } catch(error) {
    if(![401,403,404,429].includes(error?.status)) throw error;
    data=await anonymous(PREDECESSOR_PATH,options);
  }
  return verifyFrozenPredecessor(data,expectedSha);
}
