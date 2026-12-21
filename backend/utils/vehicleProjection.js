// Vehicle fields a customer may see when a vehicle is embedded in one of their
// bookings. Internal data (costs, registration number, VIN, createdBy, mileage,
// status...) stays server-side.
const PUBLIC_VEHICLE_FIELDS = 'make model category images seats transmission fuelType branch';

// A fresh options object per query: mongoose may annotate populate options.
const publicVehiclePopulate = () => ({ path: 'vehicle', select: PUBLIC_VEHICLE_FIELDS });

module.exports = { PUBLIC_VEHICLE_FIELDS, publicVehiclePopulate };
