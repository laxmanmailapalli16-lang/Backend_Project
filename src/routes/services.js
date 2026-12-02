import { Router } from 'express';
import { queryPaginated, updateById } from '../db/database.js';
import { badRequest, notFound } from '../utils/errors.js';
import {
  ensureObject,
  extractUpdateFields,
  parseNonNegativeInt,
  parseNonNegativeNumber,
  parsePagination,
  parsePositiveInt,
  requireFields,
  validateDate,
  validateEnum,
  validateOptionalString,
  validateString,
} from '../utils/validation.js';

const SERVICE_TYPES = [
  'oil_change',
  'inspection',
  'repair',
  'tire_rotation',
  'brake_service',
  'general',
];
const SERVICE_STATUSES = ['scheduled', 'in_progress', 'completed', 'cancelled'];

const UPDATE_VALIDATORS = {
  vehicle_id: (v) => parsePositiveInt(v, 'vehicle_id'),
  service_type: (v) => validateEnum(v, SERVICE_TYPES, 'service_type'),
  description: (v) => validateString(v, 'description'),
  service_date: (v) => validateDate(v, 'service_date'),
  mileage_at_service: (v) => (v === null ? null : parseNonNegativeInt(v, 'mileage_at_service')),
  cost: (v) => parseNonNegativeNumber(v, 'cost'),
  service_provider: (v) => validateOptionalString(v, 'service_provider'),
  next_service_date: (v) => (v === null ? null : validateDate(v, 'next_service_date')),
  status: (v) => validateEnum(v, SERVICE_STATUSES, 'status'),
};

function assertServiceDates(serviceDate, nextServiceDate) {
  if (nextServiceDate && nextServiceDate < serviceDate) {
    throw badRequest('next_service_date cannot be earlier than service_date.');
  }
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function createServicesRouter(db) {
  const router = Router();

  const findVehicleById = db.prepare('SELECT id, mileage FROM vehicles WHERE id = ?');
  const updateVehicleMileage = db.prepare(
    "UPDATE vehicles SET mileage = ?, updated_at = datetime('now') WHERE id = ? AND mileage < ?"
  );
  const findServiceById = db.prepare(`
    SELECT s.*, v.vin, v.make, v.model, v.year, o.full_name AS owner_name
    FROM service_records s
    JOIN vehicles v ON v.id = s.vehicle_id
    JOIN owners o ON o.id = v.owner_id
    WHERE s.id = ?
  `);
  const insertService = db.prepare(`
    INSERT INTO service_records (
      vehicle_id, service_type, description, service_date, mileage_at_service,
      cost, service_provider, next_service_date, status, created_by
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const deleteService = db.prepare('DELETE FROM service_records WHERE id = ?');

  router.get('/', (req, res) => {
    const { page, limit, offset } = parsePagination(req.query);
    const conditions = [];
    const params = [];

    if (req.query.vehicle_id !== undefined) {
      conditions.push('s.vehicle_id = ?');
      params.push(parsePositiveInt(req.query.vehicle_id, 'vehicle_id'));
    }
    if (req.query.service_type !== undefined) {
      conditions.push('s.service_type = ?');
      params.push(validateEnum(req.query.service_type, SERVICE_TYPES, 'service_type'));
    }
    if (req.query.status !== undefined) {
      conditions.push('s.status = ?');
      params.push(validateEnum(req.query.status, SERVICE_STATUSES, 'status'));
    }
    if (typeof req.query.q === 'string' && req.query.q.trim() !== '') {
      const term = `%${req.query.q.trim()}%`;
      conditions.push(
        '(s.description LIKE ? OR COALESCE(s.service_provider, \'\') LIKE ? OR v.vin LIKE ? OR v.make LIKE ? OR v.model LIKE ?)'
      );
      params.push(term, term, term, term, term);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = queryPaginated(db, {
      baseFrom:
        'FROM service_records s JOIN vehicles v ON v.id = s.vehicle_id JOIN owners o ON o.id = v.owner_id',
      selectColumns: 's.*, v.vin, v.make, v.model, v.year, o.full_name AS owner_name',
      whereClause,
      params,
      orderBy: 's.service_date DESC, s.id DESC',
      page,
      limit,
      offset,
    });

    res.json(result);
  });

  router.get('/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id, 'service id');
    const service = findServiceById.get(id);
    if (!service) {
      throw notFound('Service record not found.');
    }

    res.json({ service });
  });

  router.post('/', (req, res) => {
    const body = ensureObject(req.body);
    requireFields(body, ['vehicle_id', 'service_type', 'description', 'service_date']);

    const vehicleId = parsePositiveInt(body.vehicle_id, 'vehicle_id');
    const vehicle = findVehicleById.get(vehicleId);
    if (!vehicle) {
      throw notFound('Vehicle not found.');
    }

    const serviceType = validateEnum(body.service_type, SERVICE_TYPES, 'service_type');
    const description = validateString(body.description, 'description');
    const serviceDate = validateDate(body.service_date, 'service_date');
    const mileageAtService =
      body.mileage_at_service !== undefined && body.mileage_at_service !== null
        ? parseNonNegativeInt(body.mileage_at_service, 'mileage_at_service')
        : null;
    const cost = body.cost !== undefined ? parseNonNegativeNumber(body.cost, 'cost') : 0;
    const serviceProvider = validateOptionalString(body.service_provider, 'service_provider');
    const nextServiceDate =
      body.next_service_date !== undefined && body.next_service_date !== null
        ? validateDate(body.next_service_date, 'next_service_date')
        : null;
    assertServiceDates(serviceDate, nextServiceDate);

    const status =
      body.status !== undefined
        ? validateEnum(body.status, SERVICE_STATUSES, 'status')
        : 'completed';

    const result = insertService.run(
      vehicleId,
      serviceType,
      description,
      serviceDate,
      mileageAtService,
      cost,
      serviceProvider,
      nextServiceDate,
      status,
      req.user.id
    );

    if (mileageAtService !== null && mileageAtService > vehicle.mileage) {
      updateVehicleMileage.run(mileageAtService, vehicleId, mileageAtService);
    }

    const service = findServiceById.get(Number(result.lastInsertRowid));
    res.status(201).json({ service });
  });

  router.put('/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id, 'service id');
    const existing = findServiceById.get(id);
    if (!existing) {
      throw notFound('Service record not found.');
    }

    const body = ensureObject(req.body);
    const updates = extractUpdateFields(body, UPDATE_VALIDATORS);

    const targetVehicleId = updates.vehicle_id ?? existing.vehicle_id;
    if (updates.vehicle_id !== undefined && !findVehicleById.get(targetVehicleId)) {
      throw notFound('Target vehicle not found.');
    }

    const nextServiceDate =
      updates.next_service_date !== undefined ? updates.next_service_date : existing.next_service_date;
    const serviceDate = updates.service_date ?? existing.service_date;
    assertServiceDates(serviceDate, nextServiceDate);

    updateById(db, 'service_records', id, updates);

    if (typeof updates.mileage_at_service === 'number') {
      updateVehicleMileage.run(updates.mileage_at_service, targetVehicleId, updates.mileage_at_service);
    }

    const service = findServiceById.get(id);
    res.json({ service });
  });

  router.delete('/:id', (req, res) => {
    const id = parsePositiveInt(req.params.id, 'service id');
    const existing = findServiceById.get(id);
    if (!existing) {
      throw notFound('Service record not found.');
    }

    deleteService.run(id);
    res.json({ message: 'Service record deleted successfully.' });
  });

  return router;
}
