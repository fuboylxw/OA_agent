type LlmCircuitEntry = {
  openUntil: number;
};

const llmFailureCircuits = new Map<string, LlmCircuitEntry>();
const DEFAULT_CIRCUIT_TTL_MS = 120_000;

export function isLlmScopeCircuitOpen(scope: string, now = Date.now()) {
  const normalizedScope = normalizeScope(scope);
  const entry = llmFailureCircuits.get(normalizedScope);
  if (!entry) {
    return false;
  }
  if (entry.openUntil <= now) {
    llmFailureCircuits.delete(normalizedScope);
    return false;
  }
  return true;
}

export function recordLlmScopeFailure(
  scope: string,
  error: unknown,
  ttlMs = DEFAULT_CIRCUIT_TTL_MS,
  now = Date.now(),
) {
  if (!shouldTripLlmScopeCircuit(error)) {
    return false;
  }

  llmFailureCircuits.set(normalizeScope(scope), {
    openUntil: now + Math.max(10_000, ttlMs),
  });
  return true;
}

export function resetLlmFailureCircuitsForTest() {
  llmFailureCircuits.clear();
}

function shouldTripLlmScopeCircuit(error: unknown) {
  const statusCode = extractStatusCode(error);
  if (statusCode && [401, 402, 403, 429].includes(statusCode)) {
    return true;
  }

  const message = String((error as any)?.message || error || '').trim();
  return /(?:insufficient_quota|quota exceeded|payment required|billing|status code (?:401|402|403|429))/i.test(message);
}

function extractStatusCode(error: unknown) {
  const responseStatus = Number((error as any)?.response?.status);
  if (Number.isFinite(responseStatus) && responseStatus >= 100) {
    return responseStatus;
  }

  const directStatus = Number((error as any)?.status);
  if (Number.isFinite(directStatus) && directStatus >= 100) {
    return directStatus;
  }

  const message = String((error as any)?.message || error || '');
  const matched = message.match(/\bstatus code\s+(\d{3})\b/i);
  return matched?.[1] ? Number(matched[1]) : undefined;
}

function normalizeScope(scope: string) {
  return String(scope || 'compat_engine.default')
    .trim()
    .toLowerCase();
}
