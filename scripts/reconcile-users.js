const { db } = require('../src/lib/db');
const { syncUser } = require('../src/modules/me/sync.service');
require('../src/config/env');
async function main() {
  let cursor;
  let synced = 0, deactivated = 0, failed = 0;
  do {
    const users = await db.user.findMany({ where: { deletedAt: null }, take: 100, orderBy: { id: 'asc' }, ...(cursor && { cursor: { id: cursor }, skip: 1 }) });
    if (!users.length) break;
    for (const user of users) {
      try { await syncUser(user.clerkId); synced++; }
      catch (error) {
        if (error.status === 404) { await db.user.update({ where: { id: user.id }, data: { deletedAt: new Date(), email: null, firstName: null, lastName: null, avatarUrl: null } }); deactivated++; }
        else failed++;
      }
    }
    cursor = users[users.length - 1].id;
    if (users.length < 100) break;
  } while (true);
  console.log({ synced, deactivated, failed });
  if (failed) process.exitCode = 1;
}
main().catch(() => { console.error('No se pudo reconciliar usuarios'); process.exitCode = 1; }).finally(() => db.$disconnect());
