export const PREVIEW_LIMIT = 10;
// This is a per-request upper bound, never an entitlement cap. Premium users
// receive additional pages only after the same authenticated server check.
export const PREMIUM_PAGE_LIMIT = 500;

export function hasActiveEntitlement(entitlement, now = new Date()) {
  if (!entitlement || entitlement.status !== "active" || entitlement.revoked_at) {
    return false;
  }
  return !entitlement.expires_at || new Date(entitlement.expires_at) > now;
}

export function resolveResultLimit(isPremium, requestedPageSize) {
  if (!isPremium) return PREVIEW_LIMIT;
  const parsed = Number(requestedPageSize);
  if (!Number.isInteger(parsed) || parsed < 1) return PREMIUM_PAGE_LIMIT;
  return Math.min(parsed, PREMIUM_PAGE_LIMIT);
}

export function resolveOffset(isPremium, page, pageSize) {
  if (!isPremium) return 0;
  const parsed = Number(page);
  if (!Number.isInteger(parsed) || parsed < 0) return 0;
  return parsed * pageSize;
}

// Free users only ever see the fixed preview sample of a subject
// (questions.is_free_preview, see migration 20261212000000). Filters narrow
// that sample; they can never reach other questions.
export const FREE_PREVIEW_COLUMN = "is_free_preview";

export function scopeQueryToAccess(query, isPremium) {
  return isPremium ? query : query.eq(FREE_PREVIEW_COLUMN, true);
}
