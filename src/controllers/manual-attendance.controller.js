'use strict';
const crypto = require('crypto');
const {Attendance, Employee, AuditLog} = require('../models');
const {assertEmployeeAllowed} = require('../services/access-scope.service');
const {allowDates} = require('../utils/attendance-access');
const {parseManualPunch,validateInsertion} = require('../utils/manual-punch');
const service = require('../services/attendance.service');
const {publish} = require('../services/realtime.service');
async function create(req,res) {
  try {
    const data = parseManualPunch(req.body || {});
    const {employeeId,punchType,reason,date,timestamp} = data;
    const role = req.access?.roleCode;
    const scope = req.access?.dataScope?.type;
    const admin = ['SUPER_ADMIN','ADMIN'].includes(role);
    if (role === 'EMPLOYEE') return res.status(403).json({success:false,message:'Employee accounts cannot add manual management punches'});
    if (!admin && !['OWN_DEPARTMENT','SELECTED_DEPARTMENTS','ASSIGNED_EMPLOYEES','SELECTED_EMPLOYEES'].includes(scope)) return res.status(403).json({success:false,message:'Manual attendance requires an assigned employee or department scope'});
    if (!(await assertEmployeeAllowed(req,employeeId))) return res.status(403).json({success:false,message:'Employee outside your data scope'});
    const attendanceDate = String(req.body.attendanceDate || date);
    const anchor = new Date(`${attendanceDate}T00:00:00+05:30`);
    const actualDay = new Date(`${date}T00:00:00+05:30`);
    const overnight = attendanceDate !== date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(attendanceDate) || !Number.isFinite(+anchor) || new Date(+anchor+19800000).toISOString().slice(0,10)!==attendanceDate || (overnight && (punchType!=='OUT' || +actualDay-+anchor!==86400000))) return res.status(400).json({success:false,message:'Select the same date or the next date for an overnight clock-out'});
    if (!allowDates(req,res,[attendanceDate,date])) return;
    const employee = await Employee.findOne({employeeId,active:true}).lean();
    if (!employee) return res.status(404).json({success:false,message:'Active employee not found'});
    if (employee.timezone && employee.timezone !== 'Asia/Kolkata' && employee.timezone !== 'Asia/Calcutta') return res.status(400).json({success:false,message:'Manual entry currently supports IST employees only'});
    const actorId = String(req.user?._id || req.user?.id || '');
    if (!actorId) return res.status(403).json({success:false,message:'Authenticated actor required'});
    const record = await service.withPunchLock(employeeId,async()=>{
      const start = anchor; const end = new Date(+actualDay+86400000);
      const rows = await Attendance.find({employeeId,timestamp:{$gte:start,$lt:end}}).sort({timestamp:1}).lean();
      const {previous,next} = validateInsertion(rows,timestamp,punchType);
      const pair=punchType==='OUT'?previous:next;
      if(pair?.punchType===(punchType==='OUT'?'IN':'OUT'))require('../utils/midnight-reset').validateResetPair(punchType==='OUT'?pair.timestamp:timestamp,punchType==='OUT'?timestamp:pair.timestamp);
      if (overnight && (!previous?.sessionId || new Date(previous.timestamp)>=actualDay || +timestamp-+new Date(previous.timestamp)>12*3600000)) throw Object.assign(new Error('Overnight clock-out must close a linked previous-day session within 12 hours'),{statusCode:409});
      const boundaries = await service.getShiftBoundaries(employee,timestamp);
      // Overnight shifts require a separate session-aware workflow.
      if (!overnight && punchType==='IN' && (boundaries.shift?.shiftType === 'WORKING_HOURS_ONLY' || (boundaries.shiftStart && boundaries.shiftEnd && boundaries.shiftEnd >= end))) throw Object.assign(new Error('Overnight and working-hours-only shifts require session-aware correction; this feature supports same-day scheduled shifts'),{statusCode:409});
      if (punchType==='IN' && await service.isBlockedLunchIn(employee,timestamp)) throw Object.assign(new Error('Clock-in is blocked during the configured lunch break'),{statusCode:409});
      const today = new Date(Date.now()+19800000).toISOString().slice(0,10);
      const autoCheckoutAt = punchType==='IN' && date===today && !next ? await service.getScheduledCheckoutAt(timestamp,employee) : null;
      const source = admin ? 'MANUAL_ADMIN' : 'MANUAL_MANAGER';
      const record = await Attendance.create({employeeId,employeeName:employee.name,userId:employeeId,deviceIp:'MANUAL',timestamp,punchType,source,autoCheckoutAt,sessionId:punchType==='OUT'?(previous?.sessionId||crypto.randomUUID()):crypto.randomUUID(),correctionReason:reason,correctedAt:new Date(),manualEntry:{actorId,actorEmail:String(req.user?.email||''),actorRole:role,reason,at:new Date()}});
      // The audit evidence lives on the punch itself even if the secondary audit log fails.
      try { await AuditLog.create({actorId,actorEmail:String(req.user?.email||''),actorRole:role,action:'ATTENDANCE_MANUAL_PUNCH_CREATED',method:req.method,path:req.originalUrl,targetId:String(record._id),metadata:{employeeId,punchType,timestamp,reason,source}}); }
      catch(err) { console.error('Manual punch audit log failed; embedded evidence retained:',err.message); }
      return record;
    });
    publish('attendance',employeeId);
    return res.status(201).json({success:true,message:'Manual punch saved. Review any previously approved compensation.',data:record});
  } catch(error) {
    if (error.code===11000) return res.status(409).json({success:false,message:'Punch already exists; refresh attendance'});
    console.error('Manual attendance:',error.message);
    return res.status(error.statusCode || 500).json({success:false,message:error.statusCode?error.message:'Unable to save manual punch; refresh before retrying'});
  }
}
module.exports={create};
