const test = require('node:test');
const assert = require('node:assert/strict');
const {canReconcileFirstIn} = require('../src/utils/cross-source');
const {buildIntervals,analyzePunchSequence} = require('../src/utils/punches');
const d = t => new Date('2026-11-30T'+t+'+05:30');
const base = {previous:null,next:{source:'WEB',punchType:'IN',timestamp:d('09:49:19')},timestamp:d('09:31:33'),dayStart:d('00:00:00'),dayEnd:new Date('2026-12-01T00:00:00+05:30'),sameBoundary:true};
test('Milan delayed first device punch can be inferred under opt-in policy',()=>assert.equal(canReconcileFirstIn(base),true));
test('Godwin delayed first device punch can be inferred',()=>assert.equal(canReconcileFirstIn({...base,timestamp:d('08:58:12'),next:{...base.next,timestamp:d('09:47:54')}}),true));
test('ambiguous prior session, non-web successor, distant event or boundary crossing remains unresolved',()=>{
 for(const x of [{previous:{punchType:'IN',timestamp:d('08:00:00')}},{previous:{punchType:'OUT',timestamp:d('08:00:00')}},{next:{...base.next,source:'DEVICE'}},{next:{...base.next,punchType:'OUT'}},{sameBoundary:false},{timestamp:d('06:00:00')}]) assert.equal(canReconcileFirstIn({...base,...x}),false);
});
test('two IN sources retain earliest session and flag inference for review',()=>{
 const p=[{timestamp:base.timestamp,punchType:'IN',source:'DEVICE',punchTypeHistory:[{actorId:'SYSTEM_INFERENCE'}]},base.next,{timestamp:d('10:39:55'),punchType:'OUT'}];
 assert.equal(+new Date(buildIntervals(p)[0].in),+base.timestamp);
 assert.equal(buildIntervals(p)[0].minutes,68);
 assert.ok(analyzePunchSequence(p).some(x=>x.type==='INFERRED_DEVICE_IN_REVIEW'));
});
