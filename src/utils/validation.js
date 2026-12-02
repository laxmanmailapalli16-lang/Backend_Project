import { badRequest } from './errors.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Ensures req.body is a non-null plain object.
 * @param {unknown} body
 * @returns {Record<string, unknown>}
 */
export function ensureObject(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw badRequest('Request body must be a JSON object.');
  }
  return /** @type {Record<string, unknown>} */ (body);
}

/**
 * Validates that all required fields are present and non-empty strings (or defined non-null values).
 * @param {Record<string, unknown>} body
 * @param {string[]} fields
 */
export function requireFields(body, fields) {
  const missing = fields.filter((field) => {
    const value = body[field];
    if (value === undefined || value === null) return true;
    if (typeof value === 'string' && value.trim() === '') return true;
    return false;
  });

  if (missing.length > 0) {
    throw badRequest(`Missing required fields: ${missing.join(', ')}.`, { missing });
  }
}

/**
 * Validates an email string.
 * @param {unknown} value
 * @param {string} [fieldName='email']
 * @returns {string}
 */
export function validateEmail(value, fieldName = 'email') {
  if (typeof value !== 'string' || !EMAIL_REGEX.test(value.trim())) {
    throw badRequest(`Invalid ${fieldName} format.`);
  }
  return value.trim().toLowerCase();
}

/**
 * Validates a required non-empty string.
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {string}
 */
export function validateString(value, fieldName) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw badRequest(`${fieldName} must be a non-empty string.`);
  }
  return value.trim();
}

/**
 * Validates an optional string (returns trimmed string or null if null/empty).
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {string | null}
 */
export function validateOptionalString(value, fieldName) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw badRequest(`${fieldName} must be a string.`);
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * Validates an ISO date string (YYYY-MM-DD).
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {string}
 */
export function validateDate(value, fieldName) {
  if (typeof value !== 'string' || !DATE_REGEX.test(value.trim())) {
    throw badRequest(`${fieldName} must be in YYYY-MM-DD format.`);
  }
  const trimmed = value.trim();
  const parsed = new Date(`${trimmed}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed) {
    throw badRequest(`${fieldName} is not a valid calendar date.`);
  }
  return trimmed;
}

function toStrictNumber(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return NaN;
}

/**
 * Parses a positive integer (>= 1).
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {number}
 */
export function parsePositiveInt(value, fieldName) {
  const num = toStrictNumber(value);
  if (!Number.isInteger(num) || num < 1) {
    throw badRequest(`${fieldName} must be a positive integer.`);
  }
  return num;
}

/**
 * Parses a non-negative integer (>= 0).
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {number}
 */
export function parseNonNegativeInt(value, fieldName) {
  const num = toStrictNumber(value);
  if (!Number.isInteger(num) || num < 0) {
    throw badRequest(`${fieldName} must be a non-negative integer.`);
  }
  return num;
}

/**
 * Parses a non-negative number (>= 0).
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {number}
 */
export function parseNonNegativeNumber(value, fieldName) {
  const num = toStrictNumber(value);
  if (!Number.isFinite(num) || num < 0) {
    throw badRequest(`${fieldName} must be a non-negative number.`);
  }
  return num;
}

/**
 * Validates that a value belongs to an allowed set of strings.
 * @param {unknown} value
 * @param {readonly string[]} allowed
 * @param {string} fieldName
 * @returns {string}
 */
export function validateEnum(value, allowed, fieldName) {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw badRequest(`${fieldName} must be one of: ${allowed.join(', ')}.`);
  }
  return value;
}

/**
 * Parses pagination parameters from query string.
 * @param {Record<string, unknown>} query
 * @returns {{ page: number, limit: number, offset: number }}
 */
export function parsePagination(query) {
  const page = query.page !== undefined ? parsePositiveInt(query.page, 'page') : 1;
  const limit = query.limit !== undefined ? parsePositiveInt(query.limit, 'limit') : 20;
  const clampedLimit = Math.min(limit, 100);
  return {
    page,
    limit: clampedLimit,
    offset: (page - 1) * clampedLimit,
  };
}

/**
 * Extracts and validates only allowlisted update fields from request body.
 * @param {Record<string, unknown>} body
 * @param {Record<string, (val: unknown) => unknown>} fieldValidators
 * @returns {Record<string, unknown>}
 */
export function extractUpdateFields(body, fieldValidators) {
  const updates = {};
  for (const [field, validator] of Object.entries(fieldValidators)) {
    if (Object.hasOwn(body, field) && body[field] !== undefined) {
      updates[field] = validator(body[field]);
    }
  }
  if (Object.keys(updates).length === 0) {
    throw badRequest('At least one valid field must be provided for update.');
  }
  return updates;
}
