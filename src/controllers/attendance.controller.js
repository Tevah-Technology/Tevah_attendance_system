const { canSelectAttendanceDate, allowDates, todayBounds } = require('../utils/attendance-access');
const { Attendance, Employee } = require('../models');
const { decoratePunches, withAttendanceDisplay } = require('../utils/attendance-time-display');
const attendanceService = require('../services/attendance.service');
const { startOfDay, endOfDay } = require('../utils/time');

const {
  buildReport,
} = require('../services/report.service');

const {
  restrictEmployeeFilter,
  assertEmployeeAllowed,
  getAllowedEmployeeIds,
} = require('../services/access-scope.service');


// ============================================================
// LIST ATTENDANCE
// ============================================================

async function list(req, res) {
  try {
    let filter = {};

    if (req.query.employeeId) {
      filter.employeeId = req.query.employeeId;
    }

    if (req.query.userId) {
      filter.userId = req.query.userId;
    }

    if (req.query.punchType) {
      filter.punchType = req.query.punchType;
    }

    if (req.query.from || req.query.to) {
      filter.timestamp = {};

      if (req.query.from) {
        filter.timestamp.$gte = new Date(req.query.from);
      }

      if (req.query.to) {
        filter.timestamp.$lte = new Date(req.query.to);
      }
    }

    if (!canSelectAttendanceDate(req.access)) {
      const dates = [req.query.from, req.query.to].filter(value => value !== undefined);
      if (!allowDates(req, res, dates)) return;
      const bounds = todayBounds();
      const requested = filter.timestamp || {};
      filter.timestamp = { $gte: requested.$gte && requested.$gte > bounds.$gte ? requested.$gte : bounds.$gte, $lt: bounds.$lt };
      if (requested.$lte) filter.timestamp.$lte = requested.$lte;
    }

    // Apply employee access scope.
    filter = await restrictEmployeeFilter(
      req,
      filter
    );

    const page = Math.max(
      Number(req.query.page || 1),
      1
    );

    const limit = Math.min(
      Math.max(
        Number(req.query.limit || 100),
        1
      ),
      500
    );

    const skip =
      (page - 1) * limit;

    const [data, total] =
      await Promise.all([
        Attendance.find(filter)
          .sort({ timestamp: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),

        Attendance.countDocuments(filter),
      ]);

    res.json({
      success: true,
      page,
      limit,
      total,
      data: await decoratePunches(data, Employee),
    });
  } catch (error) {
    console.error(
      'Attendance list error:',
      error
    );

    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}


// ============================================================
// LATEST ATTENDANCE
// ============================================================

async function latest(req, res) {
  try {
    let filter = {};
    if (!canSelectAttendanceDate(req.access)) filter.timestamp = todayBounds();

    filter = await restrictEmployeeFilter(
      req,
      filter
    );

    const limit = Math.min(
      Math.max(
        Number(req.query.limit || 20),
        1
      ),
      100
    );

    const data =
      await Attendance.find(filter)
        .sort({ timestamp: -1 })
        .limit(limit)
        .lean();

    res.json({
      success: true,
      data: await decoratePunches(data, Employee),
    });
  } catch (error) {
    console.error(
      'Attendance latest error:',
      error
    );

    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
}


// ============================================================
// LIVE ATTENDANCE SSE STREAM
// ============================================================

async function stream(req, res) {
  try {
    const ids =
      await getAllowedEmployeeIds(req);

    res.setHeader(
      'Content-Type',
      'text/event-stream'
    );

    res.setHeader(
      'Cache-Control',
      'no-cache'
    );

    res.setHeader(
      'Connection',
      'keep-alive'
    );

    res.setHeader(
      'X-Accel-Buffering',
      'no'
    );

    res.flushHeaders?.();

    res.write(
      'data: {"connected":true}\n\n'
    );

    const client = {
      res,
      allowedEmployeeIds: ids,
      roleCode: req.access?.roleCode,
      canSelectAttendanceDate: canSelectAttendanceDate(req.access),
    };

    req.app.locals.sseClients.add(
      client
    );

    req.on('close', () => {
      req.app.locals.sseClients.delete(
        client
      );
    });
  } catch (error) {
    console.error(
      'Attendance stream error:',
      error
    );

    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        message: error.message,
      });
    } else {
      res.end();
    }
  }
}


// ============================================================
// EMPLOYEE DAY / PUNCH LOGS
// ============================================================
//
// GET:
//
// /api/attendance/employee/:employeeId/day/:date
//
// Example:
//
// /api/attendance/employee/EMP001/day/2026-09-25
//
// Returns:
//
// 1. Calculated attendance summary from buildReport()
// 2. Every raw Attendance punch for that employee/date
//
// ============================================================

async function employeeDay(req, res) {
  try {
    const employeeId =
      String(req.params.employeeId || '')
        .trim();

    const date =
      String(req.params.date || '')
        .trim();

    if (!employeeId) {
      return res.status(400).json({
        success: false,
        message: 'Employee ID is required',
      });
    }

    if (!date) {
      return res.status(400).json({
        success: false,
        message: 'Date is required',
      });
    }

    // --------------------------------------------------------
    // Validate date format
    // --------------------------------------------------------

    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date)
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Date must use YYYY-MM-DD format',
      });
    }

    // --------------------------------------------------------
    // Security / employee scope
    // --------------------------------------------------------

    const allowed =
      await assertEmployeeAllowed(
        req,
        employeeId
      );

    if (!allowed) {
      return res.status(403).json({
        success: false,
        message:
          'Employee is outside your assigned data scope',
        code: 'SCOPE_FORBIDDEN',
      });
    }

    // --------------------------------------------------------
    // BUILD ATTENDANCE REPORT
    // --------------------------------------------------------
    //
    // We keep your existing reporting engine.
    //
    // This is important because your dashboard/reports
    // already depend on buildReport().
    //

    const rows =
      await buildReport({
        from: date,
        to: date,
        employeeId,
      });

    const reportRows =
      Array.isArray(rows)
        ? rows
        : [];

    /*
     * Usually there will be one report row for the
     * employee/date combination.
     *
     * We keep the complete data array in the response
     * for compatibility.
     */

    const record =
      reportRows.length > 0
        ? reportRows[0]
        : null;

    // --------------------------------------------------------
    // DATE RANGE
    // --------------------------------------------------------
    //
    // We use a local calendar range here instead of relying
    // on string matching.
    //

    const start =
      new Date(`${date}T00:00:00.000`);

    const end =
      new Date(`${date}T23:59:59.999`);

    if (
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime())
    ) {
      return res.status(400).json({
        success: false,
        message: 'Invalid date',
      });
    }

    // --------------------------------------------------------
    // RAW F28 / ATTENDANCE PUNCHES
    // --------------------------------------------------------
    //
    // These are the actual Attendance documents stored
    // by the synchronization process.
    //

    // Reuse the report's actual punch grouping so overnight OUT events are
    // visible on their attributed attendance date, not a second calendar day.
    const punches=record?.punches || [];

    // --------------------------------------------------------
    // ATTENDANCE CALCULATED SUMMARY
    // --------------------------------------------------------

    const attendance = record
      ? {
          status:
            record.status ||
            'ABSENT',

          firstIn:
            record.firstIn ||
            null,

          lastOut:
            record.lastOut ||
            null,

          workingMinutes:
            Number(
              record.workedMinutes ||
              record.workingMinutes ||
              record.totalWorkingMinutes ||
              0
            ),

          overtimeMinutes:
            Number(
              record.overtimeMinutes ||
              0
            ),

          lateMinutes:
            Number(
              record.lateMinutes ||
              0
            ),

          earlyDepartureMinutes:
            Number(
              record.earlyDepartureMinutes ||
              0
            ),
        }
      : {
          status: 'ABSENT',

          firstIn: null,

          lastOut: null,

          workingMinutes: 0,

          overtimeMinutes: 0,

          lateMinutes: 0,

          earlyDepartureMinutes: 0,
        };

    // --------------------------------------------------------
    // NORMALIZE RAW PUNCHES
    // --------------------------------------------------------

    const normalizedPunches =
      punches.map((punch) => ({
        id:
          punch._id
            ? String(punch._id)
            : null,

        employeeId:
          punch.employeeId ||
          employeeId,

        userId:
          punch.userId ||
          null,

        employeeName:
          punch.employeeName ||
          null,

        timestamp:
          punch.timestamp ||
          null,

        punchType:
          punch.punchType ||
          null,

        state:
          punch.state ??
          null,

        source:
          punch.source ||
          null,

        correctionReason:
          punch.correctionReason ||
          null,

        correctedAt:
          punch.correctedAt ||
          null,

        lateCompensationMinutes:
          Number(punch.lateCompensationMinutes || 0),

        lateCompensationReason:
          punch.lateCompensationReason || '',

        lateCompensatedAt:
          punch.lateCompensatedAt || null,

        lateCompensatedBy:
          punch.lateCompensatedBy || null,
      }));

    // --------------------------------------------------------
    // RESPONSE
    // --------------------------------------------------------

    return res.json({
      success: true,

      date,

      employeeId,

      attendance: withAttendanceDisplay(attendance, record?.timezone),

      punches: withAttendanceDisplay({ punches: normalizedPunches }, record?.timezone).punches,

      /*
       * Keep original report data.
       *
       * This allows the endpoint to remain compatible
       * with anything already consuming `data`.
       */
      data: reportRows,

      meta: {
        punchCount:
          normalizedPunches.length,

        hasPunches:
          normalizedPunches.length > 0,

        source:
          normalizedPunches.length > 0
            ? 'ATTENDANCE_DATABASE'
            : 'NO_ATTENDANCE_RECORDS',
      },
    });
  } catch (error) {
    console.error(
      'Employee day attendance error:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        error.message ||
        'Failed to load employee attendance',
    });
  }
}


// ============================================================
// COMPENSATE LATE ARRIVAL
// ============================================================
// POST /api/attendance/employee/:employeeId/day/:date/compensate-late
// Body: { minutes: 10, reason: 'Approved by manager' }
// The original biometric timestamp is never changed.
// ============================================================

async function compensateLate(req, res) {
  try {
    const employeeId = String(req.params.employeeId || '').trim();
    const date = String(req.params.date || '').trim();

    if (!employeeId) {
      return res.status(400).json({ success: false, message: 'Employee ID is required' });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, message: 'Date must use YYYY-MM-DD format' });
    }

    const allowed = await assertEmployeeAllowed(req, employeeId);
    if (!allowed) {
      return res.status(403).json({
        success: false,
        message: 'Employee is outside your assigned data scope',
        code: 'SCOPE_FORBIDDEN'
      });
    }

    const requestedMinutes = Number(req.body?.minutes ?? 0);
    if (!Number.isFinite(requestedMinutes) || requestedMinutes < 0) {
      return res.status(400).json({ success: false, message: 'minutes must be a number greater than or equal to 0' });
    }

    const minutes = Math.round(requestedMinutes);
    if (minutes > 240) {
      return res.status(400).json({ success: false, message: 'Late compensation cannot exceed 240 minutes' });
    }

    const reason = String(req.body?.reason || '').trim();
    if (minutes > 0 && !reason) {
      return res.status(400).json({ success: false, message: 'A reason is required when compensating late time' });
    }

    const dateValue = new Date(`${date}T00:00:00`);
    const start = startOfDay(dateValue);
    const end = endOfDay(dateValue);

    const firstIn = await Attendance.findOne({
      employeeId,
      punchType: 'IN',
      timestamp: { $gte: start, $lte: end }
    }).sort({ timestamp: 1 });

    if (!firstIn) {
      return res.status(404).json({ success: false, message: 'No IN punch found for this employee/date' });
    }

    const rows = await buildReport({ from: date, to: date, employeeId });
    const day = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    const rawLateMinutes = Math.max(0, Number(day?.rawLateMinutes ?? day?.lateMinutes ?? 0));
    const appliedMinutes = Math.min(minutes, rawLateMinutes);

    firstIn.lateCompensationMinutes = appliedMinutes;
    firstIn.lateCompensationReason = appliedMinutes > 0 ? reason : '';
    firstIn.lateCompensatedAt = appliedMinutes > 0 ? new Date() : null;
    firstIn.lateCompensatedBy = appliedMinutes > 0 ? (req.user?._id || null) : null;
    await firstIn.save();

    const refreshedRows = await buildReport({ from: date, to: date, employeeId });
    const refreshed = Array.isArray(refreshedRows) && refreshedRows.length > 0 ? refreshedRows[0] : null;

    return res.json({
      success: true,
      message: appliedMinutes > 0
        ? `${appliedMinutes} late minute(s) compensated`
        : 'Late compensation cleared',
      employeeId,
      date,
      compensation: {
        rawLateMinutes,
        requestedMinutes: minutes,
        appliedMinutes,
        reason: appliedMinutes > 0 ? reason : '',
        compensatedAt: firstIn.lateCompensatedAt,
        compensatedBy: firstIn.lateCompensatedBy
      },
      attendance: refreshed
    });
  } catch (error) {
    console.error('Late compensation error:', error);
    return res.status(400).json({
      success: false,
      message: error.message || 'Failed to compensate late time'
    });
  }
}


// ============================================================
// UPDATE ATTENDANCE
// ============================================================

async function resolveUnknown(req,res,existing) {
 try {
  if(req.access?.roleCode==='EMPLOYEE')return res.status(403).json({success:false,message:'Management correction required'});
  const resolution=String(req.body.resolution||'');
  const reason=String(req.body.correctionReason||'').trim();
  if(!['IN','OUT','DUPLICATE','EXCLUDED'].includes(resolution)||reason.length<8||reason.length>1000)return res.status(400).json({success:false,message:'Resolution and reason (8–1000 characters) required'});
  if(existing.punchType!=='UNKNOWN')return res.status(409).json({success:false,message:'Only unresolved UNKNOWN punches can be resolved'});
  if(!allowDates(req,res,[existing.timestamp]))return;
  const actorId=String(req.user?._id||req.user?.id||'');
  if(!actorId)return res.status(403).json({success:false,message:'Authenticated actor required'});
  const result=await attendanceService.withPunchLock(existing.employeeId,async()=>{
   const timestamp=new Date(existing.timestamp);
   const rows=await Attendance.find({employeeId:existing.employeeId,_id:{$ne:existing._id},timestamp:{$gte:new Date(+timestamp-86400000),$lte:new Date(+timestamp+86400000)}}).sort({timestamp:1}).lean();
   let sessionId=existing.sessionId;
   if(resolution==='DUPLICATE'){
    const match=rows.find(p=>['IN','OUT'].includes(p.punchType)&&p.sessionId&&p.sessionId===sessionId&&Math.abs(+new Date(p.timestamp)-+timestamp)<=5*60000);
    if(!match)throw Object.assign(new Error('No matching typed punch within five minutes in this session'),{statusCode:409});
   }else if(resolution!=='EXCLUDED'){
    const {previous,next}=require('../utils/manual-punch').validateInsertion(rows,timestamp,resolution);
    const pair=resolution==='OUT'?previous:next;
    if(pair?.punchType===(resolution==='OUT'?'IN':'OUT')){
     if(!allowDates(req,res,[pair.timestamp]))return null;
     require('../utils/midnight-reset').validateResetPair(resolution==='OUT'?pair.timestamp:timestamp,resolution==='OUT'?timestamp:pair.timestamp);
     if(Math.abs(+timestamp-+new Date(pair.timestamp))>12*3600000)throw Object.assign(new Error('Session exceeds 12 hours; review separately'),{statusCode:409});
     sessionId=pair.sessionId||require('crypto').randomUUID();
    }else sessionId=require('crypto').randomUUID();
   }
   const at=new Date();
   const autoCheckoutAt=resolution==='IN'?await attendanceService.getScheduledCheckoutAt(timestamp,await require('../models').Employee.findOne({employeeId:existing.employeeId}).lean()):null;
   const updated=await Attendance.findOneAndUpdate({_id:existing._id,punchType:'UNKNOWN',timestamp:existing.timestamp},{$set:{punchType:resolution,sessionId,autoCheckoutAt,correctionReason:reason,correctedAt:at},$push:{punchTypeHistory:{oldType:'UNKNOWN',newType:resolution,reason,actorId,at}}},{new:true,runValidators:true}).lean();
   if(!updated)throw Object.assign(new Error('Punch changed; refresh and retry'),{statusCode:409});
   try{await require('../models').AuditLog.create({actorId,actorEmail:String(req.user?.email||''),action:'ATTENDANCE_UNKNOWN_RESOLVED',method:req.method,path:req.originalUrl,targetId:String(existing._id),metadata:{employeeId:existing.employeeId,resolution,reason,previousSessionId:existing.sessionId,sessionId}});}catch(e){console.error('Audit log failed; embedded resolution retained',e.message);}
   return updated;
  });
  if(!result)return;
  require('../services/realtime.service').publish('attendance',existing.employeeId);
  return res.json({success:true,message:'UNKNOWN resolved; review approved compensation',data:result});
 }catch(e){return res.status(e.statusCode||400).json({success:false,message:e.message});}
}

async function update(req,res) {
 try {
  const existing=await Attendance.findById(req.params.id);
  if(!existing)return res.status(404).json({success:false,message:'Attendance record not found'});
  if(!(await assertEmployeeAllowed(req,existing.employeeId)))return res.status(403).json({success:false,message:'Attendance outside your data scope'});
  if(req.body.resolution !== undefined) return resolveUnknown(req,res,existing);
  if(req.access?.roleCode==='EMPLOYEE')return res.status(403).json({success:false,message:'Management correction required'});
  const timestamp=new Date(req.body.timestamp);
  const reason=String(req.body.correctionReason||'').trim();
  if(!req.body.timestamp || Number.isNaN(timestamp.getTime()) || reason.length<8)return res.status(400).json({success:false,message:'Valid timestamp and correction reason (8+ characters) required'});
  if(!allowDates(req,res,[existing.timestamp,timestamp]))return;
  if(timestamp>new Date() || reason.length>1000 || !['IN','OUT'].includes(existing.punchType))return res.status(400).json({success:false,message:'Use a past timestamp and a typed punch; resolve UNKNOWN separately'});
  if(timestamp.getTime()===existing.timestamp.getTime())return res.status(400).json({success:false,message:'New timestamp is unchanged'});
  // No arbitrary employee reassignment or punch-type changes through corrections.
  const before=existing.timestamp;
  const actorId=String(req.user?._id||req.user?.id||req.user?.email||'unknown');
  const entry={oldTimestamp:before,newTimestamp:timestamp,reason,actorId,at:new Date()};
  const {createNotice}=require('../services/attendance-adjustment-notify');
  const {AuditLog}=require('../models');
  const updated=await attendanceService.withPunchLock(existing.employeeId,async()=>{
   const rows=await Attendance.find({employeeId:existing.employeeId,_id:{$ne:existing._id},timestamp:{$gte:new Date(Math.min(+before,+timestamp)-86400000),$lte:new Date(Math.max(+before,+timestamp)+86400000)}}).sort({timestamp:1}).lean();
   const typed=rows.filter(p=>['IN','OUT'].includes(p.punchType));
   const {previous,next}=require('../utils/manual-punch').validateInsertion(typed,timestamp,existing.punchType);
   const pair=existing.punchType==='OUT'?previous:next;
   if(pair?.punchType===(existing.punchType==='OUT'?'IN':'OUT') && !allowDates(req,res,[pair.timestamp]))return null;
   if(pair?.punchType===(existing.punchType==='OUT'?'IN':'OUT')) require('../utils/midnight-reset').validateResetPair(existing.punchType==='OUT'?pair.timestamp:timestamp,existing.punchType==='OUT'?timestamp:pair.timestamp);
   if(pair?.punchType===(existing.punchType==='OUT'?'IN':'OUT') && existing.sessionId && pair.sessionId && existing.sessionId!==pair.sessionId)throw Object.assign(new Error('Correction would change the linked session'),{statusCode:409});
   if(pair && Math.abs(+timestamp-+new Date(pair.timestamp))>12*3600000 && require('../utils/attendance-access').localDay(pair.timestamp)!==require('../utils/attendance-access').localDay(timestamp))throw Object.assign(new Error('Overnight session exceeds 12 hours; review separately'),{statusCode:409});
   return Attendance.findOneAndUpdate({_id:existing._id,timestamp:before,punchType:existing.punchType},{
   $set:{timestamp,correctionReason:reason,correctedAt:entry.at,
     originalTimestamp:existing.originalTimestamp||before,originalSource:existing.originalSource||existing.source},
   $push:{correctionHistory:entry}
  },{new:true,runValidators:true}).lean();
  });
  if(res.headersSent)return;
  if(!updated)return res.status(409).json({success:false,message:'Attendance changed during correction; refresh and retry'});
  try{await AuditLog.create({actorId,actorEmail:String(req.user?.email||''),action:'ATTENDANCE_TIME_CORRECTED',method:req.method,path:req.originalUrl,targetId:String(existing._id),metadata:{employeeId:existing.employeeId,...entry}});}catch(e){console.error('Audit log failed; embedded correction retained',e.message);}
  try{await createNotice(existing.employeeId,'TIME_CORRECTION','Attendance time corrected',`Attendance was corrected from ${before.toISOString()} to ${timestamp.toISOString()}. Reason: ${reason}`,{attendanceId:String(existing._id),oldTimestamp:before,newTimestamp:timestamp});}catch(e){console.error('Correction notice failed',e.message);}
  require('../services/realtime.service').publish('attendance',existing.employeeId);
  return res.json({success:true,message:'Attendance corrected',data:updated});
 }catch(error){console.error('Attendance correction failed',error);return res.status(400).json({success:false,message:error.message});}
}


// ============================================================
// EMPLOYEE SELF-SERVICE CHECK IN / CHECK OUT
// ============================================================

function getSelfEmployeeId(req) {
  return String(req.user?.employeeId || '').trim();
}

async function selfStatus(req, res) {
  try {
    const employeeId = getSelfEmployeeId(req);
    if (!employeeId) {
      return res.status(404).json({
        success: false,
        message: 'No employee profile is linked to this account'
      });
    }

    const status = await attendanceService.getTodayStatus(employeeId);
    return res.json({ success: true, data: status });
  } catch (error) {
    console.error('Attendance self status error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function selfCheckIn(req, res) {
  try {
    const employeeId = getSelfEmployeeId(req);
    if (!employeeId) {
      return res.status(404).json({
        success: false,
        message: 'No employee profile is linked to this account'
      });
    }

    const locationRule = await attendanceService.getRule(employeeId);
    const {location: validatedLocation, geofence} = require('../utils/geofence').validateForAttendance(req.body, locationRule, 'in');
    const location = await require('../utils/reverse-geocode').enrichWebLocation(validatedLocation);
    const result = await attendanceService.webCheckIn(employeeId, {
      location,
      ...(geofence ? {geofence} : {}),
      accountId: String(req.user?._id || ''),
      ip: req.ip,
      userAgent: req.get('user-agent') || ''
    });

    if (result.alreadyCheckedIn) {
      return res.status(409).json({
        success: false,
        message: 'Employee is already checked in',
        data: await attendanceService.getTodayStatus(employeeId)
      });
    }

    return res.status(201).json({
      success: true,
      message: 'Attendance check-in recorded',
      data: await attendanceService.getTodayStatus(employeeId)
    });
  } catch (error) {
    console.error('Attendance self check-in error:', error);
    return res.status(400).json({ success: false, message: error.message });
  }
}

async function selfCheckOut(req, res) {
  try {
    const employeeId = getSelfEmployeeId(req);
    if (!employeeId) {
      return res.status(404).json({
        success: false,
        message: 'No employee profile is linked to this account'
      });
    }

    const locationRule = await attendanceService.getRule(employeeId);
    const {location: validatedLocation, geofence} = require('../utils/geofence').validateForAttendance(req.body, locationRule, 'out');
    const location = await require('../utils/reverse-geocode').enrichWebLocation(validatedLocation);
    const result = await attendanceService.webCheckOut(employeeId, {
      manualWorkReportCheck: true,
      location,
      ...(geofence ? {geofence} : {}),
      accountId: String(req.user?._id || ''),
      ip: req.ip,
      userAgent: req.get('user-agent') || ''
    });

    if (result.notCheckedIn) {
      return res.status(409).json({
        success: false,
        message: 'Employee is not currently checked in',
        data: await attendanceService.getTodayStatus(employeeId)
      });
    }

    return res.status(201).json({
      success: true,
      message: 'Attendance check-out recorded',
      data: await attendanceService.getTodayStatus(employeeId)
    });
  } catch (error) {
    console.error('Attendance self check-out error:', error);
    return res.status(400).json({ success: false, message: error.message });
  }
}

// ============================================================
// EXPORTS
// ============================================================

module.exports = {
  list,
  latest,
  stream,
  employeeDay,
  update,
  compensateLate,
  selfStatus,
  selfCheckIn,
  selfCheckOut,
};