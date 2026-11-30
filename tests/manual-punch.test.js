const test=require('node:test');const assert=require('node:assert/strict');
const {parseManualPunch,validateInsertion}=require('../src/utils/manual-punch');
const now=new Date('2026-11-30T12:00:00Z');
const body={employeeId:'EMP004',date:'2026-11-28',time:'13:00',punchType:'OUT',reason:'Verified missing checkout'};
const row=(t,type)=>({timestamp:new Date('2026-11-28T'+t+':00+05:30'),punchType:type});
test('IST timestamp and required input',()=>{assert.equal(parseManualPunch(body,now).timestamp.toISOString(),'2026-11-28T07:30:00.000Z');for(const patch of [{date:'2026-11-31'},{time:'25:00'},{date:'2026-12-01'},{reason:'short'},{punchType:'UNKNOWN'}])assert.throws(()=>parseManualPunch({...body,...patch},now));});
test('missing checkout and missing check-in',()=>{const ts=parseManualPunch(body,now).timestamp;assert.equal(validateInsertion([row('08:30','IN')],ts,'OUT').previous.punchType,'IN');assert.equal(validateInsertion([row('15:00','OUT')],ts,'IN').next.punchType,'OUT');});
test('reject duplicate, unknown, unmatched checkout and consecutive IN',()=>{const ts=parseManualPunch(body,now).timestamp;for(const [rows,type] of [[[],'OUT'],[[row('13:00','IN')],'OUT'],[[row('08:30','UNKNOWN')],'OUT'],[[row('08:30','IN')],'IN'],[[row('08:30','IN'),row('15:00','OUT')],'OUT']])assert.throws(()=>validateInsertion(rows,ts,type));});
