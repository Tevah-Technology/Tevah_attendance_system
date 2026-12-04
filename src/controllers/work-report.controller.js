const {Employee,Attendance,AuditLog}=require('../models');
const Report=require('../models/DailyWorkReport');
const svc=require('../services/work-report.service');
const {getAllowedEmployeeIds,assertEmployeeAllowed}=require('../services/access-scope.service');
const fail=(res,status,message)=>res.status(status).json({success:false,message});
const wrap=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){console.error('Work report:',e.message);return fail(res,e.code===11000?409:500,e.code===11000?'Report already exists; refresh and retry':'Unable to process work report');}};
const employeeFor=async id=>id?Employee.findOne({employeeId:String(id)}).lean():null;
const today=e=>svc.day(new Date(),e);
const past=(e,n)=>{const d=new Date(today(e)+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-n);return d.toISOString().slice(0,10);};
const requirement=wrap(async(req,res)=>{
 const e=await employeeFor(req.user.employeeId);if(!e)return fail(res,403,'Employee profile required');
 const previous=await Attendance.findOne({employeeId:e.employeeId,punchType:{$in:['IN','OUT']}}).sort({timestamp:-1,_id:-1}).lean();
 res.json({success:true,data:await svc.requirement(e,previous,new Date())});
});
const mine=wrap(async(req,res)=>{
 const e=await employeeFor(req.user.employeeId);if(!e)return fail(res,403,'Employee profile required');
 const from=past(e,30),to=today(e);
 const data=await Report.find({employeeId:e.employeeId,date:{$gte:from,$lte:to}}).select('-history -reviewHistory').sort({date:-1}).lean();
 const pending=await svc.pendingDates(e,from,to);
 res.json({success:true,enabled:svc.enabled(),today:to,data,pending});
});
async function save(req,res){
 if(!svc.enabled())return fail(res,409,'Work reports are not enabled');
 const id=req.user.employeeId;
 if(!id)return fail(res,400,'Employee required');
 const e=await employeeFor(id);if(!e)return fail(res,404,'Employee not found');
 const {date,completed,pending=''}=req.body||{};
 if(!svc.validDate(date)||date>today(e)||date<process.env.WORK_REPORT_FROM)return fail(res,400,'Invalid report date');
 if(typeof completed!=='string'||!completed.trim()||completed.trim().length>5000||typeof pending!=='string'||pending.length>2000)return fail(res,400,'Enter work completed (1–5000 characters) and optional remarks (up to 2000)');
 const actor=String(req.user._id),at=new Date(),filter={employeeId:e.employeeId,date};
 const entry={actorId:actor,at,reason:'Employee submission',completed:completed.trim(),pending:pending.trim()};
 await Report.init();
 if(await Report.exists({...filter,reviewStatus:'REVIEWED'}))return fail(res,409,'Reviewed reports are locked');
 const record=await Report.findOneAndUpdate({...filter,reviewStatus:{$ne:'REVIEWED'}},{$set:{completed:entry.completed,pending:entry.pending,submittedBy:actor,submittedAt:at,reviewStatus:'SUBMITTED'},$unset:{reviewedBy:1,reviewedAt:1,reviewComments:1},$push:{history:entry}}, {upsert:true,new:true,runValidators:true,setDefaultsOnInsert:true});
 try{await AuditLog.create({actorId:actor,actorEmail:req.user.email||'',actorRole:req.access?.roleCode,action:'work_report.saved',method:req.method,path:req.originalUrl,targetId:String(record._id),metadata:{employeeId:e.employeeId,date,reason:entry.reason}});}catch(e){console.error('Work report audit mirror:',e.message);}
 res.json({success:true,data:{employeeId:e.employeeId,date,completed:entry.completed,pending:entry.pending,submittedAt:at}});
}
const list=wrap(async(req,res)=>{
 const date=req.query.date;if(!svc.validDate(date))return fail(res,400,'Valid date required');
 const ids=await getAllowedEmployeeIds(req);const filter=ids===null?{}:{employeeId:{$in:ids}};
 const employees=await Employee.find(filter).select('employeeId name department timezone active').sort({employeeId:1}).limit(201).lean();
 if(employees.length>200)return fail(res,400,'Scope exceeds 200 employees; narrow role scope');
 const records=await Report.find({date,employeeId:{$in:employees.map(e=>e.employeeId)}}).select('-history -reviewHistory').lean();const byId=new Map(records.map(r=>[r.employeeId,r]));
 // Sequential queries avoid overloading the small production server.
 const data=[];for(const e of employees){const r=byId.get(e.employeeId);const pending=!r&&(await svc.pendingDates(e,date,date)).length>0; if(e.active!==false||r||pending)data.push({employeeId:e.employeeId,name:e.name,department:e.department,date,status:r?(r.reviewStatus||'SUBMITTED'):pending?'PENDING':'NOT_DUE',report:r||null});}
 const rank={SUBMITTED:0,REVISION_REQUIRED:1,PENDING:2,REVIEWED:3,NOT_DUE:4};
 data.sort((a,b)=>rank[a.status]-rank[b.status] || (+new Date(b.report?.submittedAt||0)-+new Date(a.report?.submittedAt||0)) || String(a.name).localeCompare(String(b.name)));
 res.json({success:true,enabled:svc.enabled(),data});
});
const review=wrap(async(req,res)=>{
 if(!svc.enabled())return fail(res,409,'Work reports are not enabled');
 const {employeeId,date,status,comments='',submittedAt}=req.body||{};
 if(typeof employeeId!=='string'||!svc.validDate(date)||!['REVIEWED','REVISION_REQUIRED'].includes(status)||typeof comments!=='string'||comments.length>2000|| (status==='REVISION_REQUIRED'&&!comments.trim())||typeof submittedAt!=='string'||!Number.isFinite(Date.parse(submittedAt)))return fail(res,400,'Invalid review; revision requires feedback');
 if(String(req.user.employeeId||'')===employeeId)return fail(res,403,'You cannot review your own report');
 if(!await assertEmployeeAllowed(req,employeeId))return fail(res,403,'Employee outside your scope');
 const actorId=String(req.user._id),at=new Date();
 const record=await Report.findOneAndUpdate({employeeId,date,submittedAt:new Date(submittedAt),$or:[{reviewStatus:'SUBMITTED'},{reviewStatus:{$exists:false}}]},{$set:{reviewStatus:status,reviewComments:comments.trim(),reviewedBy:actorId,reviewedAt:at},$push:{reviewHistory:{actorId,at,status,comments:comments.trim()}}},{new:true,runValidators:true});
 if(!record)return fail(res,409,'Report changed or already reviewed. Refresh and retry.');
 res.json({success:true,data:{employeeId,date,reviewStatus:status}});
});
module.exports={requirement,mine,submit:wrap(save),review,list};
