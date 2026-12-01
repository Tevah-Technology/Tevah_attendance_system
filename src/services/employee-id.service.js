const { Employee, Attendance, AdminUser } = require('../models');
const counters = () => Employee.db.collection('employee_id_counters');
const key = 'EMP';
const format = n => `EMP${String(n).padStart(3, '0')}`;
async function historicalMax() {
  const lists = await Promise.all([Employee, Attendance, AdminUser].map(Model => Model.distinct('employeeId', { employeeId: /^EMP\d+$/i })));
  let max = 0;
  for (const id of lists.flat()) {
    const n = Number(String(id).slice(3));
    if (Number.isSafeInteger(n) && n > max) max = n;
  }
  return max;
}
async function initialize() {
  const max = await historicalMax();
  try { await counters().updateOne({ _id: key }, { $max: { value: max } }, { upsert: true }); }
  catch (e) { if (e.code !== 11000) throw e; await counters().updateOne({ _id: key }, { $max: { value: max } }); }
}
async function previewEmployeeId() {
  const [max, counter] = await Promise.all([historicalMax(), counters().findOne({ _id: key })]);
  return format(Math.max(max, counter?.value || 0) + 1);
}
async function generateEmployeeId() {
  await initialize();
  const result = await counters().findOneAndUpdate({ _id: key }, { $inc: { value: 1 } }, { returnDocument: 'after' });
  const doc = result?.value && typeof result.value === 'object' ? result.value : result;
  if (!Number.isSafeInteger(doc?.value)) throw Error('Unable to allocate employee ID');
  return format(doc.value);
}
module.exports = { previewEmployeeId, generateEmployeeId, initialize };
