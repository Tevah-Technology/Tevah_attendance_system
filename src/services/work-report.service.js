const {Attendance,Employee}=require('../models');
const Report=require('../models/DailyWorkReport');
const {employeeLabel,labelKey}=require('../utils/employee-time');
const validDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const enabled=()=>validDate(process.env.WORK_REPORT_FROM);
const day=(t,e)=>labelKey(employeeLabel(t,e));
async function finalDate(employee, start, end, source){
 if(!enabled()||!start||!end)return null;
 const date=day(start,employee);
 if(date<process.env.WORK_REPORT_FROM)return null;
 if(source==='MIDNIGHT_RESET')return null;
 const b=await require('./attendance.service').getShiftBoundaries(employee,start);
 // Flexible shifts have no fixed shift end: a manual or automatic session end is reportable.
 if(b.shift?.shiftType==='WORKING_HOURS_ONLY')return date;
 return b.shiftEnd && +new Date(end)>=+b.shiftEnd ? date:null;
}
async function requirement(employee, previous, now){
 if(!previous||previous.punchType!=='IN')return {enabled:enabled(),required:false};
 const date=await finalDate(employee,previous.timestamp,now);
 if(!date)return {enabled:enabled(),required:false};
 const report=await Report.findOne({employeeId:employee.employeeId,date}).select('submittedAt').lean();
 return {enabled:true,date,required:!report};
}
async function pendingDates(employee, from, to){
 if(!enabled())return [];
 // Include preceding sessions so overnight OUTs can be attributed to their IN date.
 const low=new Date(from+'T00:00:00Z'); low.setUTCDate(low.getUTCDate()-2);
 const high=new Date(to+'T00:00:00Z'); high.setUTCDate(high.getUTCDate()+2);
 const punches=await Attendance.find({employeeId:employee.employeeId,punchType:{$in:['IN','OUT']},timestamp:{$gte:low,$lt:high}}).select('timestamp punchType sessionId source rawData.source').sort({timestamp:1,_id:1}).lean();
 const sessions=new Map(); let open=null; const dates=new Set();
 for(const p of punches){
  if(p.punchType==='IN'){open=p;if(p.sessionId)sessions.set(p.sessionId,p);continue;}
  const start=p.sessionId?sessions.get(p.sessionId):open;
  if(p.sessionId)sessions.delete(p.sessionId);open=null;
  if(!start)continue;
  const d=day(start.timestamp,employee);if(d<from||d>to||dates.has(d))continue;
  const final=await finalDate(employee,start.timestamp,p.timestamp,p.rawData?.source);if(final)dates.add(final);
 }
 const existing=await Report.find({employeeId:employee.employeeId,date:{$in:[...dates]}}).select('date').lean();
 const saved=new Set(existing.map(r=>r.date));return [...dates].filter(d=>!saved.has(d)).sort().reverse();
}
module.exports={validDate,enabled,day,finalDate,requirement,pendingDates};
