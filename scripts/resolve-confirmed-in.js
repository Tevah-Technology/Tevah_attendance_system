// Dry-run by default. Only resolves a single existing UNKNOWN device punch.
require('dotenv').config();
const mongoose = require('mongoose');
const { Attendance, Employee } = require('../src/models');
const { getScheduledCheckoutAt, isBlockedLunchIn, withPunchLock } = require('../src/services/attendance.service');
const { randomUUID } = require('crypto');
(async () => {
  const [employeeId, iso, ...args] = process.argv.slice(2);
  const timestamp = new Date(iso);
  const apply = args[0] === '--apply';
  const reason = args.slice(1).join(' ').trim();
  if (!employeeId || !iso || !/(Z|[+-]\d\d:\d\d)$/.test(iso) || !Number.isFinite(+timestamp) || (apply && reason.length < 8)) throw new Error('Usage: node scripts/resolve-confirmed-in.js EMP005 ISO_TIMESTAMP [--apply "Verified reason"]');
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required');
  await mongoose.connect(process.env.MONGODB_URI);
  const run = async () => {
    const rows = await Attendance.find({ employeeId, timestamp, source: 'DEVICE' }).lean();
    if (rows.length !== 1) throw new Error('Expected exactly one matching DEVICE punch; no change made');
    const row = rows[0];
    console.log({ id: String(row._id), employeeId, timestamp, punchType: row.punchType, source: row.source, state: row.state, createdAt: row.createdAt });
    if (row.punchType !== 'UNKNOWN') throw new Error('Punch is not UNKNOWN; no change made');
    if (!apply) { console.log('DRY RUN: no records modified. Verify original check-in before applying.'); return; }
    const employee = await Employee.findOne({ employeeId }).lean();
    if (!employee || await isBlockedLunchIn(employee, timestamp)) throw new Error('Employee missing or lunch restriction applies');
    const result = await Attendance.updateOne({ _id: row._id, punchType: 'UNKNOWN', timestamp, source: 'DEVICE' }, {
      $set: { punchType: 'IN', sessionId: row.sessionId || randomUUID(), autoCheckoutAt: await getScheduledCheckoutAt(timestamp, employee) },
      $push: { punchTypeHistory: { oldType: 'UNKNOWN', newType: 'IN', reason, actorId: 'SERVER_OPERATOR', at: new Date() } }
    }, { runValidators: true });
    if (result.modifiedCount !== 1) throw new Error('Record changed concurrently; no correction applied');
    console.log('Confirmed IN saved; raw evidence preserved. Refresh attendance reports and review any previously approved compensation.');
  };
  if (apply) await withPunchLock(employeeId, run); else await run();
})().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());
