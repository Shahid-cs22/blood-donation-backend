/**
 * Returns a trimmed string only when the query parameter is a scalar string.
 * Rejects objects/arrays to prevent MongoDB query operator injection (e.g. $ne, $gt).
 */
const sanitizeScalarFilter = (value) => {
  if (typeof value !== 'string') return '';
  return value.trim();
};

/**
 * Parses and clamps pagination query parameters within safe lower and upper bounds.
 */
const parsePagination = (page, limit, { defaultLimit = 12, maxLimit = 100 } = {}) => {
  const rawPage = Number.parseInt(String(page ?? ''), 10);
  const rawLimit = Number.parseInt(String(limit ?? ''), 10);

  const pageNum = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
  const limitNum = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(rawLimit, maxLimit)
    : defaultLimit;

  return {
    pageNum,
    limitNum,
    skip: (pageNum - 1) * limitNum
  };
};

module.exports = {
  sanitizeScalarFilter,
  parsePagination
};
