require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('../models/user');
const Branch = require('../models/branch');
const Vehicle = require('../models/vehicle');
const Booking = require('../models/booking');
const dbConnect = require('../config/connect');

/*
 * Demo seed: idempotent, non-destructive.
 *
 * - Refuses to run when NODE_ENV=production (nothing is written).
 * - Every document is upserted on its natural key (branch code, user email,
 *   vehicle registration number, booking customer + idempotencyKey), so the
 *   script can be run any number of times and always yields the same data.
 * - Nothing is ever deleted: documents the seed does not own are left untouched.
 * - User passwords come from SEED_PASSWORD and must satisfy the registration
 *   password policy.
 */

// Same policy as validators/authValidator.js (registration / invitation).
const PASSWORD_POLICY = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/;
const PASSWORD_MIN = 6;
const PASSWORD_MAX = 50;
const BCRYPT_ROUNDS = 12;
const DAY_MS = 24 * 60 * 60 * 1000;

const BRANCHES = [
  {
    name: 'Fleetly Paris',
    code: 'PAR01',
    address: { street: '15 Avenue des Champs-Élysées', city: 'Paris', postalCode: '75008', country: 'FR' },
    phone: '+33 1 23 45 67 89',
    email: 'paris@fleetly.fr',
  },
  {
    name: 'Fleetly Lyon',
    code: 'LYO01',
    address: { street: '25 Place Bellecour', city: 'Lyon', postalCode: '69002', country: 'FR' },
    phone: '+33 4 56 78 90 12',
    email: 'lyon@fleetly.fr',
  },
  {
    name: 'Fleetly Marseille',
    code: 'MAR01',
    address: { street: '10 Vieux-Port', city: 'Marseille', postalCode: '13002', country: 'FR' },
    phone: '+33 4 91 23 45 67',
    email: 'marseille@fleetly.fr',
  },
];

// branchCodes are resolved to branch ids at seed time.
const USERS = [
  { name: 'Admin Demo', email: 'admin@demo.com', role: 'admin', branchCodes: ['PAR01', 'LYO01', 'MAR01'] },
  { name: 'Fleet Manager', email: 'fleet@demo.com', role: 'agency_manager', branchCodes: ['PAR01'] },
  { name: 'Jean Dupont', email: 'client@demo.com', role: 'user', branchCodes: [] },
];

const VEHICLES = [
  { make: 'Tesla', model: 'Model 3', category: 'Électrique', registrationNumber: 'AA-123-BB', branchCode: 'PAR01', dailyRateCents: 15000, seats: 5, transmission: 'Automatique', fuelType: 'Électrique', mileage: 5000 },
  { make: 'Porsche', model: '911 Carrera', category: 'Sport', registrationNumber: 'BB-456-CC', branchCode: 'PAR01', dailyRateCents: 35000, seats: 4, transmission: 'Automatique', fuelType: 'Essence', mileage: 8000 },
  { make: 'Mercedes-Benz', model: 'S-Class', category: 'Premium', registrationNumber: 'CC-789-DD', branchCode: 'LYO01', dailyRateCents: 25000, seats: 5, transmission: 'Automatique', fuelType: 'Essence', mileage: 3000 },
  { make: 'BMW', model: 'X5', category: 'SUV', registrationNumber: 'DD-012-EE', branchCode: 'LYO01', dailyRateCents: 20000, seats: 7, transmission: 'Automatique', fuelType: 'Diesel', mileage: 12000 },
  { make: 'Audi', model: 'A4', category: 'Business', registrationNumber: 'EE-345-FF', branchCode: 'MAR01', dailyRateCents: 12000, seats: 5, transmission: 'Automatique', fuelType: 'Diesel', mileage: 15000 },
  { make: 'Renault', model: 'Clio', category: 'Citadine', registrationNumber: 'FF-678-GG', branchCode: 'MAR01', dailyRateCents: 6000, seats: 5, transmission: 'Manuelle', fuelType: 'Essence', mileage: 20000 },
];

/*
 * Bookings, with dates relative to the seed run (whole days from today at
 * 10:00 UTC). Each status matches its dates:
 * - confirmed: starts in the future, not picked up yet;
 * - active: started in the past, ends in the future, check-in done;
 * - completed: entirely in the past, check-in and check-out done.
 */
const BOOKINGS = [
  { key: 'seed-demo-confirmed', registrationNumber: 'BB-456-CC', startInDays: 1, days: 2, status: 'confirmed', paymentStatus: 'paid' },
  { key: 'seed-demo-active', registrationNumber: 'AA-123-BB', startInDays: -1, days: 3, status: 'active', paymentStatus: 'paid' },
  { key: 'seed-demo-completed', registrationNumber: 'CC-789-DD', startInDays: -10, days: 3, status: 'completed', paymentStatus: 'paid' },
];

const TAX_RATE = 0.2;

class SeedError extends Error {}

const assertSeedAllowed = (env = process.env) => {
  if (env.NODE_ENV === 'production') {
    throw new SeedError('Refusing to seed demo data: NODE_ENV is "production".');
  }
};

const readSeedPassword = (env = process.env) => {
  const password = env.SEED_PASSWORD;
  if (!password) {
    throw new SeedError('SEED_PASSWORD is not set: define the password of the demo accounts in the environment.');
  }
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX || !PASSWORD_POLICY.test(password)) {
    throw new SeedError(
      `SEED_PASSWORD does not satisfy the password policy: ${PASSWORD_MIN}-${PASSWORD_MAX} characters `
      + 'with at least one uppercase letter, one lowercase letter and one number.'
    );
  }
  return password;
};

const atDayOffset = (base, days) => new Date(base.getTime() + days * DAY_MS);

const upsertOptions = { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true };

const seedBranches = async () => {
  const byCode = {};
  for (const branch of BRANCHES) {
    byCode[branch.code] = await Branch.findOneAndUpdate(
      { code: branch.code },
      { $set: { ...branch, isActive: true } },
      upsertOptions
    );
  }
  return byCode;
};

const seedUsers = async (branchesByCode, passwordHash) => {
  const byEmail = {};
  for (const { branchCodes, ...user } of USERS) {
    byEmail[user.email] = await User.findOneAndUpdate(
      { email: user.email },
      {
        $set: {
          ...user,
          password: passwordHash,
          isActive: true,
          branchIds: branchCodes.map((code) => branchesByCode[code]._id),
        },
      },
      upsertOptions
    );
  }
  return byEmail;
};

const seedVehicles = async (branchesByCode) => {
  const byRegistration = {};
  for (const { branchCode, ...vehicle } of VEHICLES) {
    byRegistration[vehicle.registrationNumber] = await Vehicle.findOneAndUpdate(
      { registrationNumber: vehicle.registrationNumber },
      {
        $set: {
          ...vehicle,
          branch: branchesByCode[branchCode]._id,
          currency: 'EUR',
          status: 'available',
          isDeleted: false,
        },
      },
      upsertOptions
    );
  }
  return byRegistration;
};

const seedBookings = async (customer, vehiclesByRegistration, now = new Date()) => {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 10));
  for (const booking of BOOKINGS) {
    const vehicle = vehiclesByRegistration[booking.registrationNumber];
    const startAt = atDayOffset(today, booking.startInDays);
    const endAt = atDayOffset(startAt, booking.days);
    const subtotalCents = vehicle.dailyRateCents * booking.days;
    const taxCents = Math.round(subtotalCents * TAX_RATE);

    const set = {
      vehicle: vehicle._id,
      pickupBranch: vehicle.branch,
      returnBranch: vehicle.branch,
      startAt,
      endAt,
      pricing: {
        dailyRateCents: vehicle.dailyRateCents,
        rentalDays: booking.days,
        subtotalCents,
        extrasCents: 0,
        discountCents: 0,
        taxCents,
        totalCents: subtotalCents + taxCents,
        currency: 'EUR',
      },
      status: booking.status,
      paymentStatus: booking.paymentStatus,
    };
    const unset = {};
    if (booking.status === 'active' || booking.status === 'completed') {
      set.checkIn = { completedAt: startAt, mileage: vehicle.mileage };
    } else {
      unset.checkIn = '';
    }
    if (booking.status === 'completed') {
      set.checkOut = { completedAt: endAt, mileage: vehicle.mileage };
    } else {
      unset.checkOut = '';
    }

    // The endAt validator compares with `this.startAt`, which update
    // validators cannot see: validate the full document first instead.
    await new Booking({ ...set, customer: customer._id, idempotencyKey: booking.key }).validate();

    // Upsert on the (customer, idempotencyKey) unique index: re-running the
    // seed refreshes the same bookings instead of creating new ones.
    const update = { $set: set };
    if (Object.keys(unset).length) update.$unset = unset;
    await Booking.findOneAndUpdate(
      { customer: customer._id, idempotencyKey: booking.key },
      update,
      { upsert: true, setDefaultsOnInsert: true }
    );
  }
  return BOOKINGS.length;
};

const seed = async ({ env = process.env, now = new Date() } = {}) => {
  assertSeedAllowed(env);
  const password = readSeedPassword(env);
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  const branches = await seedBranches();
  const users = await seedUsers(branches, passwordHash);
  const vehicles = await seedVehicles(branches);
  const bookings = await seedBookings(users['client@demo.com'], vehicles, now);

  return {
    branches: Object.keys(branches).length,
    users: Object.keys(users).length,
    vehicles: Object.keys(vehicles).length,
    bookings,
  };
};

const main = async () => {
  try {
    // Checked before connecting: nothing is written in production.
    assertSeedAllowed();
    readSeedPassword();
    await dbConnect();
    const counts = await seed();
    console.log('Demo seed completed:', JSON.stringify(counts));
    console.log(`Accounts (password from SEED_PASSWORD): ${USERS.map((u) => u.email).join(', ')}`);
    process.exitCode = 0;
  } catch (error) {
    console.error(error instanceof SeedError ? `Seed refused: ${error.message}` : error);
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  }
};

if (require.main === module) {
  main();
}

module.exports = { seed, assertSeedAllowed, readSeedPassword, SeedError, BRANCHES, USERS, VEHICLES, BOOKINGS };
