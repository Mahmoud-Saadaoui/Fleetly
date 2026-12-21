process.env.JWT_SECRET = 'test-secret-with-at-least-32-characters';
process.env.JWT_EXPIRES_IN = '1h';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Vehicle = require('../models/vehicle');
const Booking = require('../models/booking');
const { getMyBookings, getMyBookingById } = require('../controllers/bookingController');
const { createBookingAtomic } = require('../services/bookingService');
const { PUBLIC_VEHICLE_FIELDS, publicVehiclePopulate } = require('../utils/vehicleProjection');

const USER_ID = '507f1f77bcf86cd799439011';
const VEHICLE_ID = '77f1a2b3c4d5e6f7a8b9c0d2';
const BOOKING_ID = '67f1a2b3c4d5e6f7a8b9c0d3';
const DAY_MS = 86400000;
const INTERNAL_FIELDS = ['ownershipCostCentsPerDay', 'maintenanceCostCents', 'registrationNumber', 'vin', 'createdBy'];
const EXPECTED_FIELDS = ['make', 'model', 'category', 'images', 'seats', 'transmission', 'fuelType', 'branch'];

const makeResponse = () => ({
  statusCode: null,
  body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; }
});

const run = async (handler, req) => {
  const res = makeResponse();
  const errors = [];
  await handler(req, res, (error) => errors.push(error));
  if (errors.length) throw errors[0];
  return res;
};

const withStubs = async (stubs, fn) => {
  const originals = stubs.map(([target, key]) => [target, key, target[key]]);
  stubs.forEach(([target, key, impl]) => { target[key] = impl; });
  try { return await fn(); }
  finally { originals.forEach(([target, key, original]) => { target[key] = original; }); }
};

// A query stub that records every populate() call.
const recordingQuery = (result, calls) => {
  const query = {
    populate: (arg) => { calls.push(arg); return query; },
    select: () => query,
    sort: () => query,
    skip: () => query,
    limit: () => query,
    lean: async () => result,
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject)
  };
  return query;
};

const vehiclePopulate = (calls) => calls.find((arg) => arg === 'vehicle' || arg?.path === 'vehicle');

const assertPublicVehiclePopulate = (arg) => {
  assert.ok(arg, 'vehicle must be populated');
  assert.equal(typeof arg, 'object', 'vehicle must not be populated with every field');
  assert.equal(arg.path, 'vehicle');
  assert.equal(arg.select, PUBLIC_VEHICLE_FIELDS);
};

test('public vehicle projection: lists exactly the public fields, no internal one', () => {
  const fields = PUBLIC_VEHICLE_FIELDS.split(/\s+/);
  assert.deepEqual([...fields].sort(), [...EXPECTED_FIELDS].sort());
  INTERNAL_FIELDS.forEach((field) => assert.ok(!fields.includes(field), `${field} must not be exposed`));
  assert.ok(fields.every((field) => !field.startsWith('-')), 'inclusive projection only');
});

test('public vehicle projection: a new options object for each query', () => {
  const a = publicVehiclePopulate();
  const b = publicVehiclePopulate();
  assert.notEqual(a, b);
  assert.deepEqual(a, b);
});

test('public vehicle projection: mongoose keeps the select on the populate options', () => {
  const query = Booking.find({}).populate(publicVehiclePopulate());
  const options = query._mongooseOptions.populate.vehicle;
  assert.equal(options.select, PUBLIC_VEHICLE_FIELDS);
});

test('GET /bookings/mine populates the vehicle with the public projection', async () => {
  const calls = [];
  await withStubs([
    [Booking, 'find', () => recordingQuery([], calls)],
    [Booking, 'countDocuments', async () => 0]
  ], async () => {
    const res = await run(getMyBookings, { userId: USER_ID, query: {} });
    assert.equal(res.statusCode, 200);
  });
  assertPublicVehiclePopulate(vehiclePopulate(calls));
});

test('GET /bookings/mine/:id populates the vehicle with the public projection', async () => {
  const calls = [];
  const booking = { _id: BOOKING_ID, customer: USER_ID };
  await withStubs([[Booking, 'findById', () => recordingQuery(booking, calls)]], async () => {
    const res = await run(getMyBookingById, { userId: USER_ID, params: { id: BOOKING_ID } });
    assert.equal(res.statusCode, 200);
  });
  assertPublicVehiclePopulate(vehiclePopulate(calls));
});

test('creation: the created booking is returned with the public vehicle projection', async () => {
  const vehicle = { _id: VEHICLE_ID, isDeleted: false, status: 'available', dailyRateCents: 5000, currency: 'EUR' };
  const calls = [];
  await withStubs([
    [mongoose, 'startSession', async () => ({ withTransaction: async (fn) => fn(), endSession: async () => {} })],
    [Vehicle, 'findOne', () => recordingQuery(vehicle, [])],
    [Vehicle, 'updateOne', async () => ({ acknowledged: true })],
    [Booking, 'exists', async () => false],
    [Booking, 'create', async (docs) => {
      const booking = { ...docs[0], populate: async (arg) => { calls.push(arg); return booking; } };
      return [booking];
    }]
  ], async () => {
    const result = await createBookingAtomic({
      customerId: USER_ID,
      vehicleId: VEHICLE_ID,
      dates: { startAt: new Date(Date.now() + DAY_MS), endAt: new Date(Date.now() + 2 * DAY_MS), rentalDays: 1 }
    });
    assert.equal(result.created, true);
  });
  assertPublicVehiclePopulate(vehiclePopulate(calls));
});

test('creation: an idempotent replay returns the booking with the public vehicle projection', async () => {
  const calls = [];
  const existing = { _id: BOOKING_ID, status: 'pending_payment' };
  await withStubs([[Booking, 'findOne', () => recordingQuery(existing, calls)]], async () => {
    const result = await createBookingAtomic({
      customerId: USER_ID,
      vehicleId: VEHICLE_ID,
      idempotencyKey: 'same-request',
      dates: { startAt: new Date(Date.now() + DAY_MS), endAt: new Date(Date.now() + 2 * DAY_MS), rentalDays: 1 }
    });
    assert.equal(result.created, false);
  });
  assertPublicVehiclePopulate(vehiclePopulate(calls));
});

test('creation: an idempotent replay after a duplicate-key race uses the public vehicle projection', async () => {
  const vehicle = { _id: VEHICLE_ID, isDeleted: false, status: 'available', dailyRateCents: 5000, currency: 'EUR' };
  const existing = { _id: BOOKING_ID, status: 'pending_payment' };
  const calls = [];
  let findOneCalls = 0;
  await withStubs([
    [mongoose, 'startSession', async () => ({ withTransaction: async (fn) => fn(), endSession: async () => {} })],
    [Vehicle, 'findOne', () => recordingQuery(vehicle, [])],
    [Vehicle, 'updateOne', async () => ({ acknowledged: true })],
    [Booking, 'exists', async () => false],
    // First lookup (before the transaction) finds nothing, the one after the race finds the booking.
    [Booking, 'findOne', () => { findOneCalls++; return recordingQuery(findOneCalls === 1 ? null : existing, calls); }],
    [Booking, 'create', async () => { const err = new Error('duplicate'); err.code = 11000; throw err; }]
  ], async () => {
    const result = await createBookingAtomic({
      customerId: USER_ID,
      vehicleId: VEHICLE_ID,
      idempotencyKey: 'same-request',
      dates: { startAt: new Date(Date.now() + DAY_MS), endAt: new Date(Date.now() + 2 * DAY_MS), rentalDays: 1 }
    });
    assert.equal(result.created, false);
    assert.equal(result.booking, existing);
  });
  assert.equal(calls.length, 2);
  calls.forEach(assertPublicVehiclePopulate);
});
