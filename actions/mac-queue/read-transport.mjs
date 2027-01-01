// Bounded retry for idempotent reads only. A failed mutation may have been
// accepted by GitHub; the durable lease and next provider read, not an HTTP
// retry, must resolve that ambiguity.
const RETRYABLE_HTTP = new Set([500, 502, 503, 504]);
const RETRYABLE_IO = new Set([
  'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN',
]);
const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function transient(error) {
  return RETRYABLE_HTTP.has(error?.status) || error?.name === 'TimeoutError' ||
    RETRYABLE_IO.has(error?.cause?.code ?? error?.code);
}

export async function retryRead(operation, {
  method='GET', pathname='', sleep=defaultSleep, report=()=>{},
}={}) {
  // Never retry POST, PUT, PATCH, DELETE, or unknown methods, even if callers
  // happen to use them for what looks like a read.
  for (let attempt=1;;attempt++) {
    try { return await operation(); }
    catch(error) {
      if (method!=='GET' || attempt>=3 || !transient(error)) throw error;
      // Do not log credential values, raw exceptions, URLs or query parameters.
      report({method, path:pathname.split('?')[0], attempt,
        reason: RETRYABLE_HTTP.has(error?.status) ? 'transient-http' : 'transient-network'});
      await sleep(attempt*500);
    }
  }
}
