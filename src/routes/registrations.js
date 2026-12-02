import { Router } from 'express';
import { queryPaginated, updateById } from '../db/database.js';
import { badRequest, notFound } from '../utils/errors.js';
import {
  ensureObject,
  extractUpdateFields,
  parseNonNegativeInt,
  parsePagination,
  parsePositiveInt,
  requireFields,
  validateDate,
  validateEnum,
  validateOptionalString,
  validateString,
} from '../utils/validation.js';

const REGISTRATION_STATUSES = ['active', 'expired', 'suspended', 'pending'];

const UPDATE_VALIDATORS = {
  vehicle_id: (v) => parsePositiveInt(v, 'vehicle_id'),
  registration_number: (v) => validateString(v, 'registration_number').toUpperCase(),
  issuing_state: (v) => validateString(v, 'issuing_state'),
  issue_date: (v) => validateDate(v, 'issue_date'),
  expiry_date: (v) => validateDate(v, 'expiry_date'),
  status: (v) => validateEnum(v, REGISTRATION_STATUSES, 'status'),
  notes: (v) => validateOptionalString(v, 'notes'),
};

function assertDateRange(issueDate, expiryDate) {
  if (expiryDate <= issueDate) {
    throw badRequest('expiry_date must be later than issue_date.');
  }
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createRegistrationsRouter(db) {
  const router = Router();

  const findVehicleById = db.prepare('SELECT id FROM vehicles WHERE id = ?');
  const findRegistrationById = db.prepare(`
    SELECT r.*, v.vin, v.make, v.model, v.year, o.full_name AS owner_name
    FROM registrations r
    JOIN vehicles v ON v.id = r.vehicle_id
    JOIN owners o ON o.id = v.owner_id
    WHERE r.id = ?
  `);
  const insertRegistration = db.prepare(`
    INSERT INTO registrations (vehicle_id, registration_number, issuing_state, issue_date, expiry_date, status, notes, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const deleteRegistration = db.prepare('DELETE FROM registrations WHERE id = ?');

  router.get('/', (req, res) => {
    const { page, limit, offset } = parsePagination(req.query);
    const conditions = [];
    const params = [];

    if (req.query.vehicle_id !== undefined) {
      conditions.push('r.vehicle_id = ?');
      params.push(parsePositiveInt(req.query.vehicle_id, 'vehicle_id'));
    }
    if (req.query.status !== undefined) {
      conditions.push('r.status = ?');
      params.push(validateEnum(req.query.status, REGISTRATION_STATUSES, 'status'));
    }
    if (req.query.expiring_within_days !== undefined) {
      const days = parseNonNegativeInt(req.query.expiring_within_days, 'expiring_within_days');
      const today = new Date().toISOString().slice(0, 10);
      const cutoffDate = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
      conditions.push("r.status = 'active' AND r.expiry_date >= ? AND r.expiry_date <= ?");
      params.push(today, cutoffDate);
    }
    if (typeof req.query.q === 'string' && req.query.q.trim() !== '') {
      const term = `%${req.query.q.trim()}%`;
      conditions.push(
        '(r.registration_number LIKE ? OR r.issuing_state LIKE ? OR v.vin LIKE ? OR v.make LIKE ? OR v.model LIKE ?)'
      );
      params.push(term, term, term, term, term);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = queryPaginated(db, {
      baseFrom:
        'FROM registrations r JOIN vehicles v ON v.id = r.vehicle_id JOIN owners o ON o.id = v.owner_id',
      selectColumns: 'r.*, v.vin, v.make, v.model, v.year, o.full_name AS owner_name',
      whereClause,
      params,
      orderBy: 'r.expiry_date ASC, r.id DESC',
      page,
      limit,
      offset,
    });

    res.json(result);
  });

  router.get('/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id, 'registration id');
    const registration = findRegistrationById.get(id);
    if (!registration) {
      throw notFound('Registration record not found.');
    }

    res.json({ registration });
  });

  router.post('/', (req, res) => {
    const body = ensureObject(req.body);
    requireFields(body, [
      'vehicle_id',
      'registration_number',
      'issuing_state',
      'issue_date',
      'expiry_date',
    ]);

    const vehicleId = parsePositiveInt(body.vehicle_id, 'vehicle_id');
    if (!findVehicleById.get(vehicleId)) {
      throw notFound('Vehicle not found.');
    }

    const registrationNumber = validateString(body.registration_number, 'registration_number').toUpperCase();
    const issuingState = validateString(body.issuing_state, 'issuing_state');
    const issueDate = validateDate(body.issue_date, 'issue_date');
    const expiryDate = validateDate(body.expiry_date, 'expiry_date');
    assertDateRange(issueDate, expiryDate);

    const status =
      body.status !== undefined
        ? validateEnum(body.status, REGISTRATION_STATUSES, 'status')
        : 'active';
    const notes = validateOptionalString(body.notes, 'notes');

    const result = insertRegistration.run(
      vehicleId,
      registrationNumber,
      issuingState,
      issueDate,
      expiryDate,
      status,
      notes,
      req.user.id
    );
    const registration = findRegistrationById.get(Number(result.lastInsertRowid));
    res.status(201).json({ registration });
  });

  router.put('/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id, 'registration id');
    const existing = findRegistrationById.get(id);
    if (!existing) {
      throw notFound('Registration record not found.');
    }

    const body = ensureObject(req.body);
    const updates = extractUpdateFields(body, UPDATE_VALIDATORS);

    if (updates.vehicle_id !== undefined && !findVehicleById.get(updates.vehicle_id)) {
      throw notFound('Target vehicle not found.');
    }

    const nextIssueDate = updates.issue_date ?? existing.issue_date;
    const nextExpiryDate = updates.expiry_date ?? existing.expiry_date;
    assertDateRange(nextIssueDate, nextExpiryDate);

    updateById(db, 'registrations', id, updates);
    const registration = findRegistrationById.get(id);
    res.json({ registration });
  });

  router.delete('/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id, 'registration id');
    const existing = findRegistrationById.get(id);
    if (!existing) {
      throw notFound('Registration record not found.');
    }

    deleteRegistration.run(id);
    res.json({ message: 'Registration record deleted successfully.' });
  });

  return router;
}
