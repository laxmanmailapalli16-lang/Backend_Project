import jwt from 'jsonwebtoken';
import { unauthorized } from '../utils/errors.js';

/**
 * Creates JWT authentication middleware bound to the database and secret.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} jwtSecret
 */
export function createAuthMiddleware(db, jwtSecret) {
  const findUserById = db.prepare('SELECT id, name, email, role, created_at FROM users WHERE id = ?');

  return function authenticate(req, _res, next) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next(unauthorized('Missing or invalid Authorization header. Expected Bearer token.'));
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      return next(unauthorized('Authentication token is empty.'));
    }

    let payload;
    try {
      payload = jwt.verify(token, jwtSecret);
    } catch {
      return next(unauthorized('Invalid or expired authentication token.'));
    }

    const userId = typeof payload === 'object' && payload !== null ? Number(payload.sub) : NaN;
    if (!Number.isInteger(userId) || userId < 1) {
      return next(unauthorized('Invalid token subject.'));
    }

    const user = findUserById.get(userId);
    if (!user) {
      return next(unauthorized('User account no longer exists.'));
    }

    req.user = user;
    next();
  };
}
