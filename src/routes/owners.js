import { Router } from 'express';
import { queryPaginated, updateById } from '../db/database.js';
import { conflict, notFound } from '../utils/errors.js';
import {
  ensureObject,
  extractUpdateFields,
  parsePagination,
  parsePositiveInt,
  requireFields,
  validateEmail,
  validateOptionalString,
  validateString,
} from '../utils/validation.js';

const UPDATE_VALIDATORS = {
  full_name: (v) => validateString(v, 'full_name'),
  email: (v) => validateEmail(v),
  phone: (v) => validateString(v, 'phone'),
  address: (v) => validateOptionalString(v, 'address'),
  license_number: (v) => validateOptionalString(v, 'license_number'),
};

/**
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createOwnersRouter(db) {
  const router = Router();

  const findOwnerById = db.prepare('SELECT * FROM owners WHERE id = ?');
  const findVehiclesByOwner = db.prepare(
    'SELECT id, vin, make, model, year, color, vehicle_type, mileage, status, created_at FROM vehicles WHERE owner_id = ? ORDER BY id DESC'
  );
  const countVehiclesByOwner = db.prepare('SELECT COUNT(*) AS count FROM vehicles WHERE owner_id = ?');
  const insertOwner = db.prepare(
    'INSERT INTO owners (full_name, email, phone, address, license_number, created_by) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const deleteOwner = db.prepare('DELETE FROM owners WHERE id = ?');

  router.get('/', (req, res) => {
    const { page, limit, offset } = parsePagination(req.query);
    const conditions = [];
    const params = [];

    if (typeof req.query.q === 'string' && req.query.q.trim() !== '') {
      const term = `%${req.query.q.trim()}%`;
      conditions.push(
        '(full_name LIKE ? OR email LIKE ? OR phone LIKE ? OR COALESCE(license_number, \'\') LIKE ?)'
      );
      params.push(term, term, term, term);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = queryPaginated(db, {
      baseFrom: 'FROM owners',
      selectColumns: '*',
      whereClause,
      params,
      orderBy: 'id DESC',
      page,
      limit,
      offset,
    });

    res.json(result);
  });

  router.get('/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id, 'owner id');
    const owner = findOwnerById.get(id);
    if (!owner) {
      throw notFound('Owner not found.');
    }

    const vehicles = findVehiclesByOwner.all(id);
    res.json({ owner, vehicles });
  });

  router.post('/', (req, res) => {
    const body = ensureObject(req.body);
    requireFields(body, ['full_name', 'email', 'phone']);

    const fullName = validateString(body.full_name, 'full_name');
    const email = validateEmail(body.email);
    const phone = validateString(body.phone, 'phone');
    const address = validateOptionalString(body.address, 'address');
    const licenseNumber = validateOptionalString(body.license_number, 'license_number');

    const result = insertOwner.run(fullName, email, phone, address, licenseNumber, req.user.id);
    const owner = findOwnerById.get(Number(result.lastInsertRowid));
    res.status(201).json({ owner });
  });

  router.put('/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id, 'owner id');
    const existing = findOwnerById.get(id);
    if (!existing) {
      throw notFound('Owner not found.');
    }

    const body = ensureObject(req.body);
    const updates = extractUpdateFields(body, UPDATE_VALIDATORS);
    updateById(db, 'owners', id, updates);

    const owner = findOwnerById.get(id);
    res.json({ owner });
  });

  router.delete('/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id, 'owner id');
    const existing = findOwnerById.get(id);
    if (!existing) {
      throw notFound('Owner not found.');
    }

    const { count } = countVehiclesByOwner.get(id);
    if (count > 0) {
      throw conflict('Cannot delete owner while vehicles are still assigned to them.');
    }

    deleteOwner.run(id);
    res.json({ message: 'Owner deleted successfully.' });
  });

  return router;
}
