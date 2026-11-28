/**
 * Round-robin among on-duty agents with the right permission (MASTER-PLAN §10). Candidates are
 * taken in a stable order (by id); the next one after the last assignee gets the lead, wrapping
 * around. If the last assignee left the pool, the next id after theirs is used, so the rotation
 * stays fair when people go off duty. Returns null when nobody is on duty.
 */
export function nextAssignee(candidateIds: string[], lastId: string | null): string | null {
  const pool = [...new Set(candidateIds)].sort();
  if (pool.length === 0) return null;
  if (!lastId) return pool[0] ?? null;
  return pool.find((id) => id > lastId) ?? pool[0] ?? null;
}
