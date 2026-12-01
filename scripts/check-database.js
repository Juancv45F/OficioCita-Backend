require('../src/config/env');
const { db } = require('../src/lib/db');
const { randomUUID } = require('node:crypto');
const rollback = new Error('Expected rollback');
async function main() {
  try {
    await db.$transaction(async tx => {
      const user = await tx.user.create({ data: { clerkId: 'local_check_' + randomUUID(), role: 'prestador', provider: { create: {} } }, include: { provider: true } });
      if (!user.provider || user.provider.status !== 'pendiente_documentos') throw Error('Invalid provider default');
      await tx.consentLog.create({ data: { providerId: user.provider.id, ip: '127.0.0.1', userAgent: 'local-rollback-check', consent: { test: true } } });
      await tx.outbox.create({ data: { kind: 'clerk_metadata', payload: { clerkId: user.clerkId } } });
      const privileges = await tx.$queryRaw`SELECT has_schema_privilege(current_user, 'public', 'CREATE') AS can_create`;
      if (privileges[0].can_create) throw Error('Backend role unexpectedly has schema permissions');
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
  console.log('Conexión, relaciones y permisos comprobados; todos los registros de prueba se revirtieron.');
}
main().catch(error => { console.error('Comprobación fallida:', error.code || error.name); process.exitCode = 1; }).finally(() => db.$disconnect());
