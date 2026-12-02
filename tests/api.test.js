import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { initDatabase } from '../src/db/database.js';

describe('Vehicle Management System API', () => {
  let db;
  let server;
  let baseUrl;
  let authToken;
  const jwtSecret = 'test-jwt-secret';

  async function request(urlPath, { method = 'GET', body, rawBody, token = authToken } = {}) {
    const headers = {};
    let payload;
    if (rawBody !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = rawBody;
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: payload,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    return { status: res.status, data };
  }

  before(async () => {
    db = initDatabase(':memory:');
    const app = createApp({
      db,
      config: {
        jwtSecret,
        jwtExpiresIn: '1h',
      },
    });

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const address = server.address();
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });

  it('handles health, unknown routes, and malformed JSON', async () => {
    const health = await request('/api/health', { token: null });
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');
    assert.ok(health.data.timestamp);

    const notFound = await request('/api/does-not-exist', { token: null });
    assert.equal(notFound.status, 404);

    const badJson = await request('/api/auth/login', {
      method: 'POST',
      token: null,
      rawBody: '{"email": "bad"',
    });
    assert.equal(badJson.status, 400);
    assert.match(badJson.data.error, /Malformed JSON/i);
  });

  it('rejects unauthenticated, malformed, tampered, and expired tokens', async () => {
    for (const urlPath of ['/api/owners', '/api/vehicles', '/api/registrations', '/api/services', '/api/auth/me']) {
      const res = await request(urlPath, { token: null });
      assert.equal(res.status, 401);
    }

    const badBearer = await fetch(`${baseUrl}/api/owners`, {
      headers: { Authorization: 'Basic abc123' },
    });
    assert.equal(badBearer.status, 401);

    const tampered = await request('/api/owners', { token: 'invalid.jwt.token' });
    assert.equal(tampered.status, 401);

    const expiredToken = jwt.sign({ sub: '1', email: 'x@example.com', role: 'user' }, jwtSecret, {
      expiresIn: -10,
    });
    const expired = await request('/api/owners', { token: expiredToken });
    assert.equal(expired.status, 401);
  });

  it('validates registration/login and normalizes email', async () => {
    const invalidEmail = await request('/api/auth/register', {
      method: 'POST',
      token: null,
      body: { name: 'Alice', email: 'not-an-email', password: 'Password123!' },
    });
    assert.equal(invalidEmail.status, 400);

    const shortPassword = await request('/api/auth/register', {
      method: 'POST',
      token: null,
      body: { name: 'Alice', email: 'alice@example.com', password: 'short' },
    });
    assert.equal(shortPassword.status, 400);

    const reg = await request('/api/auth/register', {
      method: 'POST',
      token: null,
      body: {
        name: 'Alice Admin',
        email: 'Alice@Example.com',
        password: 'Password123!',
      },
    });
    assert.equal(reg.status, 201);
    assert.ok(reg.data.token);
    assert.equal(reg.data.user.email, 'alice@example.com');
    assert.equal(reg.data.user.password_hash, undefined);

    const dup = await request('/api/auth/register', {
      method: 'POST',
      token: null,
      body: {
        name: 'Alice Duplicate',
        email: 'alice@example.com',
        password: 'Password123!',
      },
    });
    assert.equal(dup.status, 409);

    const badPass = await request('/api/auth/login', {
      method: 'POST',
      token: null,
      body: { email: 'alice@example.com', password: 'wrongpassword' },
    });
    assert.equal(badPass.status, 401);

    const unknownUser = await request('/api/auth/login', {
      method: 'POST',
      token: null,
      body: { email: 'nobody@example.com', password: 'Password123!' },
    });
    assert.equal(unknownUser.status, 401);

    const login = await request('/api/auth/login', {
      method: 'POST',
      token: null,
      body: { email: 'ALICE@example.com', password: 'Password123!' },
    });
    assert.equal(login.status, 200);
    assert.ok(login.data.token);
    authToken = login.data.token;

    const me = await request('/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.data.user.email, 'alice@example.com');
  });

  it('validates owners CRUD, pagination, search, and unique constraints', async () => {
    const owner1 = await request('/api/owners', {
      method: 'POST',
      body: {
        full_name: 'John Doe',
        email: 'john.doe@example.com',
        phone: '+1-555-0100',
        address: '123 Maple Street',
        license_number: '',
      },
    });
    assert.equal(owner1.status, 201);
    assert.equal(owner1.data.owner.license_number, null);

    // Second owner with empty license_number should succeed (multiple NULLs allowed)
    const owner2 = await request('/api/owners', {
      method: 'POST',
      body: {
        full_name: 'Jane Smith',
        email: 'jane.smith@example.com',
        phone: '+1-555-0200',
        license_number: 'DL-777888',
      },
    });
    assert.equal(owner2.status, 201);

    const dupEmail = await request('/api/owners', {
      method: 'POST',
      body: {
        full_name: 'John Clone',
        email: 'john.doe@example.com',
        phone: '+1-555-0300',
      },
    });
    assert.equal(dupEmail.status, 409);

    const dupLicense = await request('/api/owners', {
      method: 'POST',
      body: {
        full_name: 'Jane Clone',
        email: 'jane.clone@example.com',
        phone: '+1-555-0301',
        license_number: 'DL-777888',
      },
    });
    assert.equal(dupLicense.status, 409);

    const paged = await request('/api/owners?page=1&limit=1');
    assert.equal(paged.status, 200);
    assert.equal(paged.data.data.length, 1);
    assert.equal(paged.data.pagination.total, 2);
    assert.equal(paged.data.pagination.totalPages, 2);

    const searched = await request('/api/owners?q=Jane');
    assert.equal(searched.status, 200);
    assert.equal(searched.data.data.length, 1);
    assert.equal(searched.data.data[0].email, 'jane.smith@example.com');

    const emptyUpdate = await request(`/api/owners/${owner1.data.owner.id}`, {
      method: 'PUT',
      body: {},
    });
    assert.equal(emptyUpdate.status, 400);

    const badId = await request('/api/owners/not-a-number');
    assert.equal(badId.status, 400);

    const missingOwner = await request('/api/owners/99999');
    assert.equal(missingOwner.status, 404);
  });

  it('manages vehicles, registrations, and service records with strict validation and cascading', async () => {
    const ownersList = await request('/api/owners?q=John');
    const johnId = ownersList.data.data[0].id;
    const janeList = await request('/api/owners?q=Jane');
    const janeId = janeList.data.data[0].id;

    // Reject boolean / null / invalid numeric inputs
    const boolOwner = await request('/api/vehicles', {
      method: 'POST',
      body: { owner_id: true, vin: '1HGCM82633A004352', make: 'Honda', model: 'Accord', year: 2022 },
    });
    assert.equal(boolOwner.status, 400);

    const nullMileage = await request('/api/vehicles', {
      method: 'POST',
      body: {
        owner_id: johnId,
        vin: '1HGCM82633A004352',
        make: 'Honda',
        model: 'Accord',
        year: 2022,
        mileage: null,
      },
    });
    assert.equal(nullMileage.status, 400);

    const badYear = await request('/api/vehicles', {
      method: 'POST',
      body: { owner_id: johnId, vin: '1HGCM82633A004352', make: 'Honda', model: 'Accord', year: 1800 },
    });
    assert.equal(badYear.status, 400);

    const missingOwnerVehicle = await request('/api/vehicles', {
      method: 'POST',
      body: { owner_id: 99999, vin: '1HGCM82633A004352', make: 'Honda', model: 'Accord', year: 2022 },
    });
    assert.equal(missingOwnerVehicle.status, 404);

    // Create vehicle
    const vehicleRes = await request('/api/vehicles', {
      method: 'POST',
      body: {
        owner_id: johnId,
        vin: '1hgcm82633a004352',
        make: 'Honda',
        model: 'Accord',
        year: 2022,
        color: 'Silver',
        vehicle_type: 'sedan',
        mileage: 15000,
      },
    });
    assert.equal(vehicleRes.status, 201);
    assert.equal(vehicleRes.data.vehicle.vin, '1HGCM82633A004352');
    const vehicleId = vehicleRes.data.vehicle.id;

    // Duplicate VIN -> 409
    const dupVehicle = await request('/api/vehicles', {
      method: 'POST',
      body: { owner_id: johnId, vin: '1HGCM82633A004352', make: 'Honda', model: 'Civic', year: 2023 },
    });
    assert.equal(dupVehicle.status, 409);

    // Owner cannot be deleted while owning a vehicle
    const blockedDeleteOwner = await request(`/api/owners/${johnId}`, { method: 'DELETE' });
    assert.equal(blockedDeleteOwner.status, 409);

    // Filter vehicles
    const filteredVehicles = await request(`/api/vehicles?owner_id=${johnId}&status=active&make=honda`);
    assert.equal(filteredVehicles.status, 200);
    assert.equal(filteredVehicles.data.data.length, 1);

    // Transfer vehicle to Jane and back
    const transferRes = await request(`/api/vehicles/${vehicleId}`, {
      method: 'PUT',
      body: { owner_id: janeId, status: 'in_service' },
    });
    assert.equal(transferRes.status, 200);
    assert.equal(transferRes.data.vehicle.owner_id, janeId);
    assert.equal(transferRes.data.vehicle.status, 'in_service');

    const badTransfer = await request(`/api/vehicles/${vehicleId}`, {
      method: 'PUT',
      body: { owner_id: 99999 },
    });
    assert.equal(badTransfer.status, 404);

    // Registration validation & CRUD
    const invalidCalendar = await request('/api/registrations', {
      method: 'POST',
      body: {
        vehicle_id: vehicleId,
        registration_number: 'ABC-1234',
        issuing_state: 'CA',
        issue_date: '2026-02-30',
        expiry_date: '2027-02-28',
      },
    });
    assert.equal(invalidCalendar.status, 400);

    const badRange = await request('/api/registrations', {
      method: 'POST',
      body: {
        vehicle_id: vehicleId,
        registration_number: 'ABC-1234',
        issuing_state: 'CA',
        issue_date: '2026-06-01',
        expiry_date: '2026-05-01',
      },
    });
    assert.equal(badRange.status, 400);

    const today = new Date().toISOString().slice(0, 10);
    const regRes = await request('/api/registrations', {
      method: 'POST',
      body: {
        vehicle_id: vehicleId,
        registration_number: 'abc-1234',
        issuing_state: 'CA',
        issue_date: '2025-12-01',
        expiry_date: today,
        notes: 'Expiring today',
      },
    });
    assert.equal(regRes.status, 201);
    assert.equal(regRes.data.registration.registration_number, 'ABC-1234');
    const registrationId = regRes.data.registration.id;

    // expiring_within_days=0 includes today
    const expiringToday = await request('/api/registrations?expiring_within_days=0');
    assert.equal(expiringToday.status, 200);
    assert.equal(expiringToday.data.data.length, 1);

    // Duplicate registration_number -> 409
    const dupReg = await request('/api/registrations', {
      method: 'POST',
      body: {
        vehicle_id: vehicleId,
        registration_number: 'ABC-1234',
        issuing_state: 'NY',
        issue_date: '2026-01-01',
        expiry_date: '2027-01-01',
      },
    });
    assert.equal(dupReg.status, 409);

    // PUT registration rejects expiry <= issue
    const badRegUpdate = await request(`/api/registrations/${registrationId}`, {
      method: 'PUT',
      body: { expiry_date: '2025-11-01' },
    });
    assert.equal(badRegUpdate.status, 400);

    const renewRes = await request(`/api/registrations/${registrationId}`, {
      method: 'PUT',
      body: { expiry_date: '2028-12-01' },
    });
    assert.equal(renewRes.status, 200);
    assert.equal(renewRes.data.registration.expiry_date, '2028-12-01');

    // Service records validation & mileage sync
    const badServiceDate = await request('/api/services', {
      method: 'POST',
      body: {
        vehicle_id: vehicleId,
        service_type: 'oil_change',
        description: 'Synthetic oil change',
        service_date: '2026-11-15',
        next_service_date: '2026-10-01',
      },
    });
    assert.equal(badServiceDate.status, 400);

    const nullCostService = await request('/api/services', {
      method: 'POST',
      body: {
        vehicle_id: vehicleId,
        service_type: 'oil_change',
        description: 'Synthetic oil change',
        service_date: '2026-11-15',
        cost: null,
      },
    });
    assert.equal(nullCostService.status, 400);

    const serviceRes = await request('/api/services', {
      method: 'POST',
      body: {
        vehicle_id: vehicleId,
        service_type: 'oil_change',
        description: 'Full synthetic oil and filter replacement',
        service_date: '2026-11-15',
        mileage_at_service: 18500,
        cost: 89.99,
        service_provider: 'Downtown Auto Care',
        next_service_date: '2027-05-15',
      },
    });
    assert.equal(serviceRes.status, 201);
    const serviceId = serviceRes.data.service.id;

    // Logging an older service with lower mileage must NOT decrease vehicle mileage
    const olderServiceRes = await request('/api/services', {
      method: 'POST',
      body: {
        vehicle_id: vehicleId,
        service_type: 'inspection',
        description: 'Earlier annual inspection',
        service_date: '2026-01-10',
        mileage_at_service: 12000,
        cost: 35,
      },
    });
    assert.equal(olderServiceRes.status, 201);

    const vehicleDetail = await request(`/api/vehicles/${vehicleId}`);
    assert.equal(vehicleDetail.status, 200);
    assert.equal(vehicleDetail.data.vehicle.mileage, 18500);
    assert.equal(vehicleDetail.data.registrations.length, 1);
    assert.equal(vehicleDetail.data.services.length, 2);

    // Filter services & clear next_service_date
    const filteredServices = await request(`/api/services?vehicle_id=${vehicleId}&service_type=oil_change`);
    assert.equal(filteredServices.status, 200);
    assert.equal(filteredServices.data.data.length, 1);

    const clearNextDate = await request(`/api/services/${serviceId}`, {
      method: 'PUT',
      body: { next_service_date: null, cost: 95 },
    });
    assert.equal(clearNextDate.status, 200);
    assert.equal(clearNextDate.data.service.next_service_date, null);
    assert.equal(clearNextDate.data.service.cost, 95);

    // Delete one service explicitly
    const delOlderService = await request(`/api/services/${olderServiceRes.data.service.id}`, {
      method: 'DELETE',
    });
    assert.equal(delOlderService.status, 200);

    // Delete vehicle cascades remaining registration and service record
    const delVehicle = await request(`/api/vehicles/${vehicleId}`, { method: 'DELETE' });
    assert.equal(delVehicle.status, 200);

    assert.equal((await request(`/api/registrations/${registrationId}`)).status, 404);
    assert.equal((await request(`/api/services/${serviceId}`)).status, 404);

    // Now both owners have 0 vehicles and can be deleted
    assert.equal((await request(`/api/owners/${johnId}`, { method: 'DELETE' })).status, 200);
    assert.equal((await request(`/api/owners/${janeId}`, { method: 'DELETE' })).status, 200);
  });

  it('persists data in a file-backed SQLite database', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vms-test-'));
    const dbFile = path.join(tmpDir, 'nested', 'vms.sqlite');
    let fileDb;
    try {
      fileDb = initDatabase(dbFile);
      fileDb.prepare('INSERT INTO owners (full_name, email, phone) VALUES (?, ?, ?)').run(
        'File Owner',
        'file@example.com',
        '555-9999'
      );
      fileDb.close();

      fileDb = initDatabase(dbFile);
      const row = fileDb.prepare('SELECT full_name, email FROM owners WHERE email = ?').get('file@example.com');
      assert.equal(row.full_name, 'File Owner');
      fileDb.close();
      fileDb = null;
    } finally {
      if (fileDb) fileDb.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
