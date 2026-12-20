// Exercises the document-save paths (model hooks, findOneAndUpdate) against a
// real MongoDB, so an ODM upgrade cannot break them behind mocked unit tests.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const support = require('./support');

const { skipReason, whenConfigured, clearAll, connect, disconnect, api, createUser, createBranch, createVehicle, tokenFor, inDays, models } = support;

const opts = { skip: skipReason };

before(whenConfigured(connect));
after(whenConfigured(disconnect));
beforeEach(whenConfigured(clearAll));

const bearer = (user) => `Bearer ${tokenFor(user)}`;

const createPendingBooking = async () => {
  const branch = await createBranch();
  const vehicle = await createVehicle(branch);
  const customer = await createUser();
  const res = await api.post('/api/bookings')
    .set('Authorization', bearer(customer))
    .send({
      vehicleId: vehicle._id.toString(),
      pickupBranch: branch._id.toString(),
      returnBranch: branch._id.toString(),
      startAt: inDays(5),
      endAt: inDays(8)
    });
  assert.equal(res.status, 201);
  return { branch, vehicle, customer, bookingId: res.body.data._id };
};

test('persistence: staff can move a booking through allowed transitions', opts, async () => {
  const { bookingId } = await createPendingBooking();
  const admin = await createUser({ role: 'admin' });

  for (const status of ['confirmed', 'active', 'completed']) {
    const res = await api.patch(`/api/bookings/${bookingId}/status`)
      .set('Authorization', bearer(admin))
      .send({ status });
    assert.equal(res.status, 200, `transition to ${status}: ${JSON.stringify(res.body)}`);
    assert.equal((await models.Booking.findById(bookingId).lean()).status, status);
  }
});

test('persistence: the model hook rejects an invalid status transition on save', opts, async () => {
  const { bookingId } = await createPendingBooking();

  const booking = await models.Booking.findById(bookingId);
  booking.status = 'completed';

  await assert.rejects(booking.save(), /Invalid booking status transition from pending_payment to completed/);
  assert.equal((await models.Booking.findById(bookingId).lean()).status, 'pending_payment');
});

test('persistence: a customer can cancel their own pending booking', opts, async () => {
  const { bookingId, customer } = await createPendingBooking();

  const res = await api.post(`/api/bookings/${bookingId}/cancel`)
    .set('Authorization', bearer(customer))
    .send({ reason: 'Plans changed' });

  assert.equal(res.status, 200);
  const stored = await models.Booking.findById(bookingId).lean();
  assert.equal(stored.status, 'cancelled');
  assert.equal(stored.cancellationReason, 'Plans changed');
});

test('persistence: updating a vehicle status returns the updated document', opts, async () => {
  const branch = await createBranch();
  const vehicle = await createVehicle(branch);
  const admin = await createUser({ role: 'admin' });

  const res = await api.patch(`/api/vehicles/${vehicle._id}/status`)
    .set('Authorization', bearer(admin))
    .send({ status: 'maintenance' });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.status, 'maintenance');
});
