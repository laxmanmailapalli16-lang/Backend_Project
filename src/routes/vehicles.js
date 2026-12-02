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
  validateEnum,
  validateOptionalString,
  validateString,
} from '../utils/validation.js';

const VEHICLE_TYPES = ['sedan', 'suv', 'truck', 'motorcycle', 'van', 'bus', 'other'];
const VEHICLE_STATUSES = ['active', 'in_service', 'retired'];

function validateYear(value) {
  const year = parsePositiveInt(value, 'year');
  const maxYear = new Date().getFullYear() + 2;
  if (year < 1886 || year > maxYear) {
    throw badRequest(`year must be between 1886 and ${maxYear}.`);
  }
  return year;
}

function validateVin(value) {
  const vin = validateString(value, 'vin').toUpperCase();
  if (vin.length < 5 || vin.length > 32) {
    throw badRequest('vin must be between 5 and 32 characters.');
  }
  return vin;
}

const UPDATE_VALIDATORS = {
  owner_id: (v) => parsePositiveInt(v, 'owner_id'),
  vin: validateVin,
  make: (v) => validateString(v, 'make'),
  model: (v) => validateString(v, 'model'),
  year: validateYear,
  color: (v) => validateOptionalString(v, 'color'),
  vehicle_type: (v) => validateEnum(v, VEHICLE_TYPES, 'vehicle_type'),
  mileage: (v) => parseNonNegativeInt(v, 'mileage'),
  status: (v) => validateEnum(v, VEHICLE_STATUSES, 'status'),
};

/**
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createVehiclesRouter(db) {
  const router = Router();

  const findOwnerById = db.prepare('SELECT id, full_name, email, phone FROM owners WHERE id = ?');
  const findVehicleById = db.prepare(`
    SELECT v.*, o.full_name AS owner_name, o.email AS owner_email
    FROM vehicles v
    JOIN owners o ON o.id = v.owner_id
    WHERE v.id = ?
  `);
  const findRegistrationsByVehicle = db.prepare(
    'SELECT * FROM registrations WHERE vehicle_id = ? ORDER BY expiry_date DESC, id DESC'
  );
  const findServicesByVehicle = db.prepare(
    'SELECT * FROM service_records WHERE vehicle_id = ? ORDER BY service_date DESC, id DESC'
  );
  const insertVehicle = db.prepare(`
    INSERT INTO vehicles (owner_id, vin, make, model, year, color, vehicle_type, mileage, status, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const deleteVehicle = db.prepare('DELETE FROM vehicles WHERE id = ?');

  router.get('/', (req, res) => {
    const { page, limit, offset } = parsePagination(req.query);
    const conditions = [];
    const params = [];

    if (req.query.owner_id !== undefined) {
      conditions.push('v.owner_id = ?');
      params.push(parsePositiveInt(req.query.owner_id, 'owner_id'));
    }
    if (req.query.status !== undefined) {
      conditions.push('v.status = ?');
      params.push(validateEnum(req.query.status, VEHICLE_STATUSES, 'status'));
    }
    if (req.query.vehicle_type !== undefined) {
      conditions.push('v.vehicle_type = ?');
      params.push(validateEnum(req.query.vehicle_type, VEHICLE_TYPES, 'vehicle_type'));
    }
    if (typeof req.query.make === 'string' && req.query.make.trim() !== '') {
      conditions.push('LOWER(v.make) = LOWER(?)');
      params.push(req.query.make.trim());
    }
    if (typeof req.query.q === 'string' && req.query.q.trim() !== '') {
      const term = `%${req.query.q.trim()}%`;
      conditions.push('(v.vin LIKE ? OR v.make LIKE ? OR v.model LIKE ? OR o.full_name LIKE ?)');
      params.push(term, term, term, term);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = queryPaginated(db, {
      baseFrom: 'FROM vehicles v JOIN owners o ON o.id = v.owner_id',
      selectColumns: 'v.*, o.full_name AS owner_name, o.email AS owner_email',
      whereClause,
      params,
      orderBy: 'v.id DESC',
      page,
      limit,
      offset,
    });

    res.json(result);
  });

  router.get('/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id, 'vehicle id');
    const vehicle = findVehicleById.get(id);
    if (!vehicle) {
      throw notFound('Vehicle not found.');
    }

    const owner = findOwnerById.get(vehicle.owner_id);
    const registrations = findRegistrationsByVehicle.all(id);
    const services = findServicesByVehicle.all(id);

    res.json({ vehicle, owner, registrations, services });
  });

  router.post('/', (req, res) => {
    const body = ensureObject(req.body);
    requireFields(body, ['owner_id', 'vin', 'make', 'model', 'year']);

    const ownerId = parsePositiveInt(body.owner_id, 'owner_id');
    const owner = findOwnerById.get(ownerId);
    if (!owner) {
      throw notFound('Owner not found.');
    }

    const vin = validateVin(body.vin);
    const make = validateString(body.make, 'make');
    const model = validateString(body.model, 'model');
    const year = validateYear(body.year);
    const color = validateOptionalString(body.color, 'color');
    const vehicleType =
      body.vehicle_type !== undefined
        ? validateEnum(body.vehicle_type, VEHICLE_TYPES, 'vehicle_type')
        : 'sedan';
    const mileage = body.mileage !== undefined ? parseNonNegativeInt(body.mileage, 'mileage') : 0;
    const status =
      body.status !== undefined ? validateEnum(body.status, VEHICLE_STATUSES, 'status') : 'active';

    const result = insertVehicle.run(
      ownerId,
      vin,
      make,
      model,
      year,
      color,
      vehicleType,
      mileage,
      status,
      req.user.id
    );
    const vehicle = findVehicleById.get(Number(result.lastInsertRowid));
    res.status(201).json({ vehicle });
  });

  router.put('/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id, 'vehicle id');
    const existing = findVehicleById.get(id);
    if (!existing) {
      throw notFound('Vehicle not found.');
    }

    const body = ensureObject(req.body);
    const updates = extractUpdateFields(body, UPDATE_VALIDATORS);

    if (updates.owner_id !== undefined && !findOwnerById.get(updates.owner_id)) {
      throw notFound('Target owner not found.');
    }

    updateById(db, 'vehicles', id, updates);
    const vehicle = findVehicleById.get(id);
    res.json({ vehicle });
  });

  router.delete('/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id, 'vehicle id');
    const existing = findVehicleById.get(id);
    if (!existing) {
      throw notFound('Vehicle not found.');
    }

    deleteVehicle.run(id);
    res.json({ message: 'Vehicle deleted successfully.' });
  });

  return router;
}
