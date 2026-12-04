const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require.resolve('../src/services/attendance.service');
require.cache[path]={id:path,filename:path,loaded:true,exports:{getShiftBoundaries:async()=>({shiftEnd:new Date('2026-12-04T12:00:00Z')})}};
const svc=require('../src/services/work-report.service');
const employee={employeeId:'EMP001',timezone:'Asia/Kolkata'};
test('strict calendar date validation',()=>{assert.equal(svc.validDate('2026-02-30'),false);assert.equal(svc.validDate('2026-12-04'),true);});
test('fixed shift final checkout, lunch, effective date and midnight reset',async()=>{process.env.WORK_REPORT_FROM='2026-12-04';const start=new Date('2026-12-04T03:30:00Z');assert.equal(await svc.finalDate(employee,start,new Date('2026-12-04T07:30:00Z')),null);assert.equal(await svc.finalDate(employee,start,new Date('2026-12-04T12:00:00Z')),'2026-12-04');assert.equal(await svc.finalDate(employee,start,new Date('2026-12-04T18:30:00Z'),'MIDNIGHT_RESET'),null);assert.equal(await svc.finalDate(employee,new Date('2026-12-03T03:30:00Z'),new Date('2026-12-04T12:00:00Z')),null);delete process.env.WORK_REPORT_FROM;assert.equal(await svc.finalDate(employee,start,new Date('2026-12-04T12:00:00Z')),null);});
