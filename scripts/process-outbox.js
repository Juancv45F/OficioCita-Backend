const { processOutbox } = require("../src/lib/outbox");
const { db } = require("../src/lib/db");
processOutbox()
  .catch(() => {
    console.error("No se pudo procesar la cola");
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
