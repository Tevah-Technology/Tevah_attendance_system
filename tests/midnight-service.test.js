'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');
const path=require('node:path');
const servicePath=require.resolve('../src/services/attendance.service');
const dt=s=>new Date(s+'+05:30');
const clone=x=>structuredClone(x);
function matches(row,filter={}){
 return Object.entries(filter).every(([key,value])=>{
  if(key==='$or')return value.some(v=>matches(row,v));
  const actual=key.split('.').reduce((o,k)=>o?.[k],row);
  if(value instanceof Date)return +actual===+value;
  if(value&&typeof value==='object')return Object.entries(value).every(([op,v])=>op==='$in'?v.includes(actual):op==='$lt'?actual<v:op==='$gt'?actual>v:op==='$lte'?actual<=v:op==='$gte'?actual>=v:op==='$ne'?actual!==v:false);
  return actual===value;
 });
}
function query(rows){return {sort(spec){rows.sort((a,b)=>{for(const [k,direction] of Object.entries(spec)){if(a[k]<b[k])return -direction;if(a[k]>b[k])return direction;}return 0;});return this;},async lean(){return clone(rows[0]||null);}};}

test('scheduler closes three sessions once; F28 fresh IN/OUT and next morning are independent',async()=>{
 const old=process.env.MIDNIGHT_RESET_FROM;process.env.MIDNIGHT_RESET_FROM='2026-12-03';
 const employees=['E1','E2','E3','OLD'].map(employeeId=>({employeeId,deviceUserId:employeeId,name:employeeId,active:true,timezone:'Asia/Kolkata'}));
 const rows=employees.map((e,i)=>({_id:String(i+1),employeeId:e.employeeId,userId:e.employeeId,deviceIp:'TEST_F28',timestamp:dt(e.employeeId==='OLD'?'2026-12-02T23:00:00':'2026-12-03T23:00:00'),punchType:'IN',source:'DEVICE',sessionId:'session-'+e.employeeId}));
 let nextId=100;
 const Attendance={
  findOne:f=>query(rows.filter(r=>matches(r,f))),
  exists:async f=>rows.find(r=>matches(r,f))||null,
  aggregate:async pipeline=>{const map=new Map();for(const r of rows.filter(r=>matches(r,pipeline[0].$match)).sort((a,b)=>+b.timestamp-+a.timestamp||Number(b._id)-Number(a._id))){if(!map.has(r.employeeId))map.set(r.employeeId,r);}return [...map].map(([_id,punch])=>({_id,punch})).filter(r=>matches(r,pipeline[3].$match));},
  create:async value=>{const record={...clone(value),_id:String(nextId++)};assert.ok(!record.autoEventKey||!rows.some(r=>r.autoEventKey===record.autoEventKey));rows.push(record);return {toObject:()=>clone(record)};}
 };
 const models={Attendance,Employee:{findOne:f=>query(employees.filter(e=>matches(e,f)))},Rule:{findOne:()=>query([{autoCheckoutEnabled:false}])},EmployeePunchLock:{findOneAndUpdate:async()=>{},deleteOne:async()=>{}}};
 const original=Module._load;
 Module._load=function(request,parent,...rest){if(parent?.filename===servicePath){if(request==='../models')return models;if(request==='../config/zkteco')return {config:{ip:'TEST_F28'}};if(request==='./employee-rule.service')return {effectiveRule:async(_employee,rule)=>rule};if(request==='./shift-assignment.service')return {getEffectiveShift:async()=>null};}return original.call(this,request,parent,...rest);};
 let service;try{delete require.cache[servicePath];service=require(servicePath);}finally{Module._load=original;}
 try{
  assert.equal((await service.midnightCheckoutOpenSessions(dt('2026-12-03T23:59:59'))).checkedOut,0);
  assert.equal((await service.midnightCheckoutOpenSessions(dt('2026-12-04T00:00:20'))).checkedOut,3);
  assert.equal((await service.midnightCheckoutOpenSessions(dt('2026-12-04T00:01:00'))).checkedOut,0);
  const autos=rows.filter(r=>r.rawData?.source==='MIDNIGHT_RESET');assert.equal(autos.length,3);assert.ok(autos.every(r=>+r.timestamp===+dt('2026-12-04T00:00:00')&&r.sessionId==='session-'+r.employeeId));
  const inResult=await service.saveAttendanceLog({userId:'E1',timestamp:dt('2026-12-04T00:00:00'),state:0});assert.equal(inResult.record.punchType,'IN');assert.notEqual(inResult.record.sessionId,'session-E1');
  const outResult=await service.saveAttendanceLog({userId:'E1',timestamp:dt('2026-12-04T02:30:00'),state:1});assert.equal(outResult.record.punchType,'OUT');assert.equal(outResult.record.sessionId,inResult.record.sessionId);
  const next=await service.saveAttendanceLog({userId:'E1',timestamp:dt('2026-12-04T09:00:00'),state:0});assert.equal(next.record.punchType,'IN');assert.notEqual(next.record.sessionId,inResult.record.sessionId);
  const orphan=await service.saveAttendanceLog({userId:'E2',timestamp:dt('2026-12-04T02:30:00'),state:1});assert.equal(orphan.record.punchType,'UNKNOWN');
  const ambiguous=await service.saveAttendanceLog({userId:'E3',timestamp:dt('2026-12-04T02:30:00')});assert.equal(ambiguous.record.punchType,'UNKNOWN');
  assert.equal(rows.filter(r=>r.employeeId==='OLD').length,1);
 }finally{delete require.cache[servicePath];if(old===undefined)delete process.env.MIDNIGHT_RESET_FROM;else process.env.MIDNIGHT_RESET_FROM=old;}
});
