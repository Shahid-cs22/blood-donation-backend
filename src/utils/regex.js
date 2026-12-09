/**
 * Escape RegExp metacharacters so user search queries (e.g. "A+" or "(Name)")
 * cannot throw SyntaxError or behave as unintended patterns.
 */
const escapeRegex = (value) => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const buildCaseInsensitiveRegex = (value) => new RegExp(escapeRegex(String(value || '').trim()), 'i');

module.exports = {
  escapeRegex,
  buildCaseInsensitiveRegex
};
