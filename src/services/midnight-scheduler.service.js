'use strict';
let started=false;
function startMidnightScheduler(){
 if(started)return; started=true;
 const run=async()=>{
  try{const r=await require('./attendance.service').midnightCheckoutOpenSessions();if(r.checkedOut)console.log('[MIDNIGHT RESET]',r);}
  catch(e){console.error('[MIDNIGHT RESET]',e.message);}
  finally{setTimeout(run,30000).unref();}
 };
 console.log('[MIDNIGHT RESET] Enabled from',process.env.MIDNIGHT_RESET_FROM,'IST; independent of device polling');
 void run();
}
module.exports={startMidnightScheduler};
