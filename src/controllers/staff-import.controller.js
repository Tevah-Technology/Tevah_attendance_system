const { Employee, AdminUser, Shift } = require('../models');
const { generateEmployeeId } = require('../services/employee-id.service');
const { audit } = require('../middleware/auth');
const XLSX = require('xlsx');
const { spawn } = require('node:child_process');
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_ROWS = 100;
const clean = v => String(v ?? '').trim();
const normalized = v => clean(v).toLowerCase().replace(/[^a-z0-9]/g, '');
const aliases = {name:['name','fullname','fulllegalname','employeename','staffname'],email:['email','corporateemail','workemail','emailaddress'],phone:['phone','phonecontact','phonenumber','mobile','contactnumber'],department:['department','departmentallocation'],designation:['designation','jobdesignation','jobtitle'],shift:['shift','assignedshift','assignedshiftrule'],status:['status','initialstatus','employeestatus','active'],sourceId:['employeeid','assignedemployeeid','staffid']};
const fields = Object.keys(aliases);
function allScope(req) {return req.access?.roleCode === 'SUPER_ADMIN' || req.access?.dataScope?.type === 'ALL';}
function tableToRows(table) {
  const headerIndex = table.findIndex(row => row.some(v => aliases.name.includes(normalized(v))));
  if (headerIndex < 0) throw Error('No Full name or Name column found. Use the staff import template.');
  const header = table[headerIndex].map(normalized);
  const map = Object.fromEntries(fields.map(k=>[k,header.findIndex(v=>aliases[k].includes(v))]));
  const rows = [];
  for (const row of table.slice(headerIndex+1)) {
    if (!row.some(v=>clean(v))) continue;
    if (row.map(normalized).join('|')===header.join('|')) continue;
    rows.push(Object.fromEntries(fields.map(k=>[k,map[k]<0?'':clean(row[map[k]])])));
    if (rows.length>MAX_ROWS) throw Error('Maximum 100 staff rows per upload. Split the file into smaller batches.');
  }
  if (!rows.length) throw Error('No employee rows found.');
  return rows;
}
function extractPdf(bytes) {
  return new Promise((resolve,reject)=>{
    const child=spawn('pdftotext',['-layout','-enc','UTF-8','-','-'],{stdio:['pipe','pipe','pipe']});
    let output='', ended=false;
    const finish=(err,result)=>{if(ended)return;ended=true;clearTimeout(timer);err?reject(err):resolve(result);};
    const timer=setTimeout(()=>{child.kill('SIGKILL');finish(Error('PDF extraction timed out. Use CSV or Excel.'));},10000);
    child.on('error',()=>finish(Error('PDF parser unavailable. Install Poppler (pdftotext) on the backend server.')));
    child.stdin.on('error',()=>{}); child.stderr.resume();
    child.stdout.setEncoding('utf8'); child.stdout.on('data',chunk=>{output+=chunk;if(output.length>1000000){child.kill('SIGKILL');finish(Error('PDF text is too large.'));}});
    child.on('close',code=>code===0?finish(null,output):finish(Error('Unable to extract PDF text. Use an unencrypted text PDF or CSV.')));
    child.stdin.end(bytes);
  });
}
async function parseFile(filename,base64) {
  if(typeof filename!=='string'||typeof base64!=='string'||base64.length>Math.ceil(MAX_BYTES/3)*4) throw Error('Select a file of at most 3 MB.');
  const bytes=Buffer.from(base64,'base64'); if(!bytes.length||bytes.length>MAX_BYTES)throw Error('Invalid or oversized file.');
  const ext=filename.split('.').pop().toLowerCase();
  if(ext==='pdf') {
    if(!bytes.subarray(0,5).equals(Buffer.from('%PDF-')))throw Error('Invalid PDF file.');
    const text=await extractPdf(bytes);
    const lines=text.split(/\r?\n|\f/).map(s=>s.trim()).filter(Boolean);
    const split=s=>s.split(/\s{2,}/).map(clean);
    const start=lines.findIndex(s=>split(s).some(v=>aliases.name.includes(normalized(v))));
    if(start<0)throw Error('No readable PDF table found. Scanned PDFs and unstructured layouts are not supported; use CSV or Excel.');
    const header=split(lines[start]); const table=[header];
    for(const line of lines.slice(start+1)) {
      if(/^(page\s+\d+\s+of\s+\d+|Tevah Core - Staff Directory|Exported:)/i.test(line))continue;
      const row=split(line); if(row.map(normalized).join('|')===header.map(normalized).join('|'))continue;
      if(row.length!==header.length)throw Error('PDF has blank, wrapped or ambiguous columns. Export it as CSV/Excel or use a simple table with all cells filled.');
      table.push(row);
    }
    return tableToRows(table);
  }
  if(!['csv','xlsx'].includes(ext))throw Error('Supported formats: CSV, XLSX and text-based PDF.');
  if(ext==='xlsx' && bytes.subarray(0,2).toString()!=='PK')throw Error('Invalid XLSX file.');
  // Read only a bounded number of worksheet rows; XLSX decompression still requires ordinary server resource limits.
  const wb=XLSX.read(ext==='csv'?bytes.toString('utf8').replace(/^\uFEFF/,''):bytes,{type:ext==='csv'?'string':'buffer',raw:true,sheetRows:MAX_ROWS+2});
  const sheet=wb.Sheets[wb.SheetNames[0]]; if(!sheet)throw Error('No worksheet found.');
  if (sheet['!fullref'] && XLSX.utils.decode_range(sheet['!fullref']).e.r >= MAX_ROWS+1) throw Error('Maximum 100 staff rows per upload.');
  const table=XLSX.utils.sheet_to_json(sheet,{header:1,raw:false,defval:'',blankrows:true});
  if (table.length >= MAX_ROWS+2) throw Error('Maximum 100 staff rows per upload, including blank lines.');
  return tableToRows(table);
}
async function validate(rows) {
  if(!Array.isArray(rows)||!rows.length||rows.length>MAX_ROWS)throw Error('Provide 1 to 100 employee rows.');
  const [staff,logins,shifts]=await Promise.all([Employee.find().select('employeeId name email phone department').lean(),AdminUser.find().select('email').lean(),Shift.find({active:true}).select('name').lean()]);
  const emails=new Set([...staff,...logins].map(v=>clean(v.email).toLowerCase()).filter(Boolean));
  const ids=new Set(staff.map(v=>clean(v.employeeId).toUpperCase()));
  const names=new Set(staff.map(v=>clean(v.name).toLowerCase()));
  const phones=new Set(staff.map(v=>clean(v.phone).replace(/\D/g,'')).filter(Boolean));
  const departments=new Map(['IT & Systems','Accounts','Human Resources','Sales & Ops','Unassigned',...staff.map(v=>clean(v.department)).filter(Boolean)].map(v=>[v.toLowerCase(),v]));
  const shiftMap=new Map(shifts.map(v=>[v.name.toLowerCase(),v]));
  return rows.map((input,index)=>{
    const row=Object.fromEntries(fields.map(k=>[k,clean(input?.[k])]));
    row.email=row.email.toLowerCase(); const errors=[];
    const name=row.name.toLowerCase(), phone=row.phone.replace(/\D/g,'');
    if(Object.values(row).some(v=>v.length>250))errors.push('Field exceeds 250 characters');
    if(!name)errors.push('Name is required');
    if(row.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email))errors.push('Invalid email');
    if((row.sourceId&&ids.has(row.sourceId.toUpperCase()))||(row.email&&emails.has(row.email))||(phone&&phones.has(phone))||names.has(name))errors.push('Possible duplicate (ID, name, email or phone)');
    if(row.department&&!departments.has(row.department.toLowerCase()))errors.push('Unknown department');
    if(row.shift&&!shiftMap.has(row.shift.toLowerCase()))errors.push('Unknown or inactive shift');
    if(row.status&&!['active','inactive','true','false'].includes(row.status.toLowerCase()))errors.push('Status must be Active or Inactive');
    if(!errors.length){names.add(name);if(row.email)emails.add(row.email);if(phone)phones.add(phone);if(row.sourceId)ids.add(row.sourceId.toUpperCase());}
    const data={name:row.name,email:row.email,phone:row.phone,department:departments.get(row.department.toLowerCase())||'',designation:row.designation,shiftId:shiftMap.get(row.shift.toLowerCase())?._id||null,active:!['inactive','false'].includes(row.status.toLowerCase())};
    return {index,row,errors,data};
  });
}
async function preview(req,res){
  if(!allScope(req))return res.status(403).json({success:false,message:'Import requires all-employee data scope'});
  try{const rows=req.body.rows??await parseFile(req.body.filename,req.body.base64);const checked=await validate(rows);return res.json({success:true,rows:checked.map(({row,errors})=>({row,errors}))});}catch(e){return res.status(400).json({success:false,message:e.message});}
}
let importing=false;
async function commit(req,res){
  if(!allScope(req))return res.status(403).json({success:false,message:'Import requires all-employee data scope'});
  if(importing)return res.status(409).json({success:false,message:'Another import is running. Retry after it completes.'});
  importing=true;
  try{
    const checked=await validate(req.body.rows);const results=[];
    for(const item of checked){
      if(item.errors.length){results.push({index:item.index,name:item.row.name,errors:item.errors});continue;}
      try{await new Employee({...item.data,employeeId:'EMP000'}).validate();const employee=await Employee.create({...item.data,employeeId:await generateEmployeeId()});results.push({index:item.index,name:item.row.name,employeeId:employee.employeeId,errors:[]});}catch(e){results.push({index:item.index,name:item.row.name,errors:['Could not create record; review and retry only failed rows.']});}
    }
    const imported=results.filter(v=>v.employeeId).length;
    await audit(req,'employees.import',{imported,failed:results.length-imported,employeeIds:results.filter(v=>v.employeeId).map(v=>v.employeeId)});
    return res.json({success:true,imported,failed:results.length-imported,results});
  }catch(e){return res.status(400).json({success:false,message:e.message});}finally{importing=false;}
}
module.exports={preview,commit,parseFile,tableToRows};
