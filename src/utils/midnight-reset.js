'use strict';
const {localKey,localInstant,addDay}=require('./employee-time');
const ZONE='Asia/Kolkata';
function effectiveDate(value=process.env.MIDNIGHT_RESET_FROM){
 if(!value)return null;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)throw new Error('MIDNIGHT_RESET_FROM must be a valid YYYY-MM-DD date (IST)');
 return value;
}
function midnightDue(timestamp,from=process.env.MIDNIGHT_RESET_FROM){
 const start=effectiveDate(from); if(!start)return null;
 const day=localKey(timestamp,ZONE); if(day<start)return null;
 return localInstant(addDay(day),'00:00',ZONE);
}
function isMidnightOut(p){return p?.punchType==='OUT'&&p.source==='AUTO'&&p.rawData?.source==='MIDNIGHT_RESET';}
function comparePunches(a,b){return +new Date(a.timestamp)-+new Date(b.timestamp)||Number(isMidnightOut(b))-Number(isMidnightOut(a));}
function nextCheckout(timestamp,scheduled,from=process.env.MIDNIGHT_RESET_FROM){const midnight=midnightDue(timestamp,from);return midnight&&(!scheduled||midnight<=scheduled)?midnight:scheduled;}
function validateResetPair(inTime,outTime){
 const boundary=midnightDue(inTime);
 if(boundary && new Date(outTime)>boundary)throw Object.assign(new Error('Midnight reset requires a separate clock-in after 00:00 IST'),{statusCode:409});
}
// A state-less terminal event after a system reset could mean arrival OR a
// forgotten re-entry followed by departure. Require evidence rather than guess.
function classifyAfterReset({timestamp,previous,punchType,hasExplicitState}){
 if(!midnightDue(timestamp))return punchType;
 const boundary=previous?.punchType==='IN'?midnightDue(previous.timestamp):null;
 if(boundary&&boundary<=new Date(timestamp))return 'UNKNOWN';
 if(isMidnightOut(previous)&&!hasExplicitState)return 'UNKNOWN';
 if(punchType==='OUT'&&previous?.punchType!=='IN')return 'UNKNOWN';
 return punchType;
}
module.exports={effectiveDate,midnightDue,isMidnightOut,comparePunches,nextCheckout,validateResetPair,classifyAfterReset};
