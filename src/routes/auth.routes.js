import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { badRequest, conflict, unauthorized } from '../utils/errors.js';
import { ensureObject, requireFields, validateEmail, validateString } from '../utils/validation.js';

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{ jwtSecret: string, jwtExpiresIn: string }} config
 * @param {import('express').RequestHandler} authenticate
 */
export function createAuthRouter(db, config, authenticate) {
  const router = Router();

  const findUserByEmail = db.prepare(
    'SELECT id, name, email, password_hash, role, created_at FROM users WHERE email = ?'
  );
  const insertUser = db.prepare(
    'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)'
  );
  const findPublicUserById = db.prepare(
    'SELECT id, name, email, role, created_at FROM users WHERE id = ?'
  );

  function signToken(user) {
    return jwt.sign(
      { sub: String(user.id), email: user.email, role: user.role },
      config.jwtSecret,
      { expiresIn: config.jwtExpiresIn }
    );
  }

  router.post('/register', async (req, res) => {
    const body = ensureObject(req.body);
    requireFields(body, ['name', 'email', 'password']);

    const name = validateString(body.name, 'name');
    const email = validateEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < 8) {
      throw badRequest('password must be at least 8 characters long.');
    }

    const existing = findUserByEmail.get(email);
    if (existing) {
      throw conflict('A user with this email already exists.');
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const result = insertUser.run(name, email, passwordHash, 'user');
    const user = findPublicUserById.get(Number(result.lastInsertRowid));
    const token = signToken(user);

    res.status(201).json({ token, user });
  });

  router.post('/login', async (req, res) => {
    const body = ensureObject(req.body);
    requireFields(body, ['email', 'password']);

    const email = validateEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';

    const userRecord = findUserByEmail.get(email);
    if (!userRecord) {
      throw unauthorized('Invalid email or password.');
    }

    const passwordValid = await bcrypt.compare(password, userRecord.password_hash);
    if (!passwordValid) {
      throw unauthorized('Invalid email or password.');
    }

    const user = {
      id: userRecord.id,
      name: userRecord.name,
      email: userRecord.email,
      role: userRecord.role,
      created_at: userRecord.created_at,
    };
    const token = signToken(user);

    res.json({ token, user });
  });

  router.get('/me', authenticate, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
