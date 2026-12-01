const { app } = require("./app");
const { env } = require("./config/env");
const { db } = require("./lib/db");
const { processOutbox } = require("./lib/outbox");
const server = app.listen(env.PORT, () =>
  console.log("API OficioCita: http://localhost:" + env.PORT),
);
const timer = setInterval(
  () => processOutbox().catch(() => console.error("Cola no disponible")),
  60000,
);
timer.unref();
async function stop() {
  clearInterval(timer);
  server.close();
  await db.$disconnect();
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
