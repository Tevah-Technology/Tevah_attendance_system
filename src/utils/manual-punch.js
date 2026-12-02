'use strict';
function fail(message, statusCode = 400) { throw Object.assign(new Error(message), { statusCode }); }
function parseManualPunch(body, now = new Date()) {
  const employeeId = String(body.employeeId || '').trim();
  const punchType = body.punchType;
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  const date = String(body.date || ''); const time = String(body.time || '');
  if (!employeeId || !['IN','OUT'].includes(punchType) || reason.length < 8 || reason.length > 1000) fail('Employee, IN/OUT and reason (8–1000 characters) required');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail('Valid date and time (HH:mm IST) required');
  const timestamp = new Date(`${date}T${time}:00+05:30`);
  if (!Number.isFinite(+timestamp) || new Date(+timestamp+19800000).toISOString().slice(0,16) !== `${date}T${time}`) fail('Invalid calendar date');
  if (timestamp > now) fail('Future punches are not allowed');
  return {employeeId,punchType,reason,date,timestamp};
}
function validateInsertion(rows, timestamp, punchType) {
  if (rows.some(p => p.punchType === 'UNKNOWN')) fail('Resolve UNKNOWN punches on this date before adding a punch',409);
  const {isMidnightOut,comparePunches}=require('./midnight-reset');
  const ordered = rows.filter(p=>['IN','OUT'].includes(p.punchType)).sort(comparePunches);
  if (ordered.some(p => +new Date(p.timestamp) === +timestamp && !(punchType==='IN'&&isMidnightOut(p)))) fail('A punch already exists at this time',409);
  const previous = ordered.filter(p=>new Date(p.timestamp)<timestamp || (punchType==='IN'&&isMidnightOut(p)&&+new Date(p.timestamp)===+timestamp)).at(-1);
  const next = ordered.find(p=>new Date(p.timestamp)>timestamp);
  if (punchType === 'OUT' && previous?.punchType !== 'IN') fail('Clock-out requires an earlier unmatched clock-in in the selected session',409);
  if (punchType === 'IN' && previous?.punchType === 'IN') fail('An existing clock-in is already open at this time',409);
  if (next?.punchType === punchType) fail('A later punch of this type already exists; use Correct punch instead',409);
  return {previous,next};
}
module.exports={parseManualPunch,validateInsertion};
