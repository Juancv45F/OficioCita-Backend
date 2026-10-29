const { test } = require("node:test");
const assert = require("node:assert/strict");
Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://test:test@localhost/test",
  DIRECT_URL: "postgresql://test:test@localhost/test",
  CLERK_PUBLISHABLE_KEY: "pk_test_dGVzdC5jbGVyay5hY2NvdW50cy5kZXYk",
  CLERK_SECRET_KEY: "sk_test_not_a_real_secret",
  ID_HASH_SECRET: "test-only-secret-that-is-at-least-32-characters",
});
const {
  withinAvailability,
} = require("../src/modules/appointments/appointments.routes");

test("appointments respect provider availability in Mexico City time", () => {
  const availability = {
    miercoles: [{ from: "09:00", to: "18:00" }],
    sabado: [{ from: "10:00", to: "14:00" }],
  };
  // 2026-11-04 es miércoles; Ciudad de México es UTC-6
  assert.ok(withinAvailability(availability, new Date("2026-11-04T15:00:00Z"))); // 09:00
  assert.ok(!withinAvailability(availability, new Date("2026-11-04T14:59:00Z"))); // 08:59
  assert.ok(!withinAvailability(availability, new Date("2026-11-05T00:00:00Z"))); // 18:00
  assert.ok(withinAvailability(availability, new Date("2026-11-07T17:00:00Z"))); // sábado 11:00
  assert.ok(!withinAvailability(availability, new Date("2026-11-08T17:00:00Z"))); // domingo
  assert.ok(!withinAvailability(null, new Date("2026-11-04T15:00:00Z")));
});
