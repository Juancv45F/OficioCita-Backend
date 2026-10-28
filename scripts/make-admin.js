const { db } = require("../src/lib/db");
const { enqueueMirror } = require("../src/lib/outbox");
const clerkId = process.argv[2];
if (!clerkId?.startsWith("user_"))
  throw Error("Uso: npm run admin:grant -- user_ID");
db.$transaction(async (tx) => {
  const user = await tx.user.findUnique({ where: { clerkId } });
  if (!user || user.deletedAt)
    throw Error("La cuenta debe registrarse e ingresar primero");
  await tx.user.update({ where: { clerkId }, data: { role: "admin" } });
  await enqueueMirror(tx, clerkId);
})
  .then(() =>
    console.log("Rol administrador asignado; se exige MFA para usar el panel"),
  )
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
