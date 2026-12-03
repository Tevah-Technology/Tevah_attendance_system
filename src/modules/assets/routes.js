const express=require('express');
const {requirePermission,audit}=require('../../middleware/auth');
const {Employee}=require('../../models');
const {Category,CustomField,Template,Asset,Counter}=require('./models');
const {fail,text,money,date,definition,options,mergeValues,value}=require('./fields');
const {photos,categoryImage}=require('./photos');
const router=express.Router();
const p=requirePermission;
const wrap=fn=>async(req,res)=>{try{const data=await fn(req);res.json({success:true,data});}catch(e){const status=e.status|| (['VersionError','DocumentNotFoundError'].includes(e.name)||e.code===11000?409:['CastError','ValidationError'].includes(e.name)?400:500);if(status===500)console.error('Asset API:',e);res.status(status).json({success:false,message:status===500?'Asset operation failed':e.message});}};
// Inventory management is company-wide; scoped managers must not receive unrestricted data.
const all=(req,res,next)=>req.access?.roleCode==='SUPER_ADMIN'||req.access?.dataScope?.type==='ALL'?next():res.status(403).json({success:false,message:'Company-wide asset access required'});
const route=(method,path,permission,fn)=>router[method](path,p('assets.view'),p(permission),all,wrap(fn));
const find=async(Model,id)=>{const d=await Model.findById(id);if(!d)fail('Record not found',404);return d;};
const category=async id=>{const c=await find(Category,id);if(!c.active)fail('Category archived',409);return c;};
async function fields(id,includeArchived=false){return (await CustomField.find({...(!includeArchived?{'definition.active':true}:{}),$or:[{'definition.global':true},{'definition.categoryIds':String(id)}]}).lean()).map(x=>x.definition);}
const log=(a,req,action,details={})=>a.history.push({action,at:new Date(),actor:String(req.user._id),details});
const save=async(a,req,action,details)=>{log(a,req,action,details);await a.save();await audit(req,'assets.'+action,{targetId:a.assetId});return a;};
const safe=(a,req)=>{const o=a.toObject?a.toObject():a; if(req.access.roleCode!=='SUPER_ADMIN'&&!req.permissions.includes('assets.finance.view')){delete o.purchasePricePaise;delete o.vendor;delete o.invoiceNumber;delete o.history;}return o;};
route('get','/categories','assets.view',()=>Category.find().sort({name:1}).lean());
route('post','/categories','assets.settings',async req=>{const name=text(req.body.name,100,true);const prefix=text(req.body.prefix,12,true).toUpperCase();if(!/^[A-Z0-9]+$/.test(prefix))fail('Invalid prefix');return Category.create({name,normalized:name.toLowerCase(),prefix,image:req.body.image===undefined?'':categoryImage(req.body.image)});});
route('patch','/categories/:id','assets.settings',async req=>{const c=await find(Category,req.params.id);if(req.body.name!==undefined){c.name=text(req.body.name,100,true);c.normalized=c.name.toLowerCase();}if(typeof req.body.active==='boolean')c.active=req.body.active;if(req.body.image!==undefined)c.image=categoryImage(req.body.image);return c.save();});
route('get','/categories/:id/fields','assets.view',async req=>{await find(Category,req.params.id);return fields(req.params.id,req.query.includeArchived==='true');});
route('post','/fields','assets.settings',async req=>{const f=definition(req.body);f.global=req.body.global===true;f.categoryIds=f.global?[]:[...new Set(Array.isArray(req.body.categoryIds)?req.body.categoryIds.map(String):[])];if(!f.global&&!f.categoryIds.length)fail('Select categories');for(const id of f.categoryIds)await category(id);return CustomField.create({definition:f});});
route('get','/fields','assets.settings',()=>CustomField.find().lean());
route('patch','/fields/:id','assets.settings',async req=>{const d=await find(CustomField,req.params.id);const f=d.definition,b=req.body;if(b.name!==undefined)f.name=text(b.name,100,true);if(b.description!==undefined)f.description=text(b.description,500);if(typeof b.required==='boolean')f.required=b.required;if(typeof b.active==='boolean')f.active=b.active;if(b.addOptions!==undefined){if(!['select','multiselect'].includes(f.type))fail('Not a dropdown');f.options=options([...f.options,...options(b.addOptions)]);}if(b.defaultValue!==undefined)f.defaultValue=value(f,b.defaultValue);if(b.global!==undefined||b.categoryIds!==undefined){const global=b.global===undefined?f.global:b.global===true;const ids=global?[]:[...new Set(Array.isArray(b.categoryIds)?b.categoryIds.map(String):f.categoryIds)];if(!global&&!ids.length)fail('Select categories');for(const id of ids)await category(id);f.global=global;f.categoryIds=ids;}return d.save();});
route('get','/templates','assets.view',async req=>{const q=req.query.includeArchived==='true'&&(req.access.roleCode==='SUPER_ADMIN'||req.permissions.includes('assets.settings'))?{}:{active:true};if(req.query.categoryId)q.categoryId=String(req.query.categoryId);return Template.find(q).limit(500).lean();});
route('post','/templates','assets.settings',async req=>{const b=req.body,c=await category(b.categoryId);return Template.create({categoryId:String(c._id),name:text(b.name,150,true),brand:text(b.brand),model:text(b.model),customValues:mergeValues(await fields(c._id),{},b.customValues||{},false)});});
route('patch','/templates/:id','assets.settings',async req=>{const t=await find(Template,req.params.id);const b=req.body;for(const k of ['name','brand','model'])if(b[k]!==undefined)t[k]=text(b[k],150,k==='name');if(typeof b.active==='boolean')t.active=b.active;if(b.customValues)t.customValues=mergeValues(await fields(t.categoryId),t.customValues,b.customValues,false);return t.save();});
async function withEmployeeNames(rows,req){
 const showPhotos=req.access.roleCode==='SUPER_ADMIN'||req.permissions.includes('employees.view');
 const ids=[...new Set(rows.map(a=>a.employeeId).filter(Boolean))];
 const people=ids.length?await Employee.find({employeeId:{$in:ids}}).select(showPhotos?'employeeId name profilePhoto':'employeeId name').lean():[];
 const names=new Map(people.map(e=>[e.employeeId,e]));
 return rows.map(a=>({...a,employeeName:names.get(a.employeeId)?.name||'',...(showPhotos?{employeePhoto:names.get(a.employeeId)?.profilePhoto||''}:{})}));
}
route('get','/employees','assets.assign',async()=>Employee.find({active:true}).select('employeeId name').sort({name:1}).limit(2000).lean());
route('get','/','assets.view',async req=>{const q={status:{$ne:'RETIRED'}};for(const k of ['categoryId','employeeId','status'])if(typeof req.query[k]==='string')q[k]=req.query[k];
if(typeof req.query.brand==='string'&&req.query.brand.trim())q.brand=text(req.query.brand,200);
if(req.query.condition){if(!['NEW','GOOD','FAIR','DAMAGED','NOT_WORKING'].includes(req.query.condition))fail('Invalid condition');q.condition=req.query.condition;}
if(req.query.minPrice!==undefined||req.query.maxPrice!==undefined){if(req.access.roleCode!=='SUPER_ADMIN'&&!req.permissions.includes('assets.finance.view'))fail('Finance permission required',403);const parsePrice=v=>{if(typeof v!=='string'||!/^\d+(?:\.\d{1,2})?$/.test(v))fail('Invalid price filter');return money(Number(v));};const min=req.query.minPrice===undefined?null:parsePrice(req.query.minPrice),max=req.query.maxPrice===undefined?null:parsePrice(req.query.maxPrice);if(min!==null&&max!==null&&min>max)fail('Invalid price range');q.purchasePricePaise={...(min!==null?{$gte:min}:{}),...(max!==null?{$lte:max}:{})};}
const page=Math.max(1,Math.min(100000,parseInt(req.query.page)||1));const limit=Math.max(1,Math.min(100,parseInt(req.query.limit)||50));const [rows,total]=await Promise.all([Asset.find(q).select({images:{$slice:1},history:0,localFields:0,customValues:0,notes:0}).sort({createdAt:-1}).skip((page-1)*limit).limit(limit).lean(),Asset.countDocuments(q)]);return {rows:await withEmployeeNames(rows.map(a=>safe(a,req)),req),total,page,limit};});
route('get','/dashboard','assets.view',async req=>{const counts=await Asset.aggregate([{$group:{_id:'$status',count:{$sum:1},value:{$sum:'$purchasePricePaise'}}}]);return counts.map(x=>({status:x._id,count:x.count,...(req.access.roleCode==='SUPER_ADMIN'||req.permissions.includes('assets.finance.view')?{valuePaise:x.value}:{})}));});
route('get','/:id','assets.view',async req=>(await withEmployeeNames([safe(await find(Asset,req.params.id),req)],req))[0]);
// Serial numbers identify physical units; blanks remain valid for unnumbered equipment.
function serialPattern(v){return new RegExp('^'+String(v||'').trim().replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$','i');}
async function checkSerial(a,session){
 if(!String(a.serialNumber||'').trim())return;
 const q={_id:{$ne:a._id},categoryId:a.categoryId,serialNumber:serialPattern(a.serialNumber),
  $and:[...['brand','model'].map(k=>String(a[k]||'').trim()?{[k]:serialPattern(a[k])}:{$or:[{[k]:serialPattern('')},{[k]:null}]})]};
 const query=Asset.exists(q); if(session)query.session(session); const existing=await query;
 if(existing)fail('Serial number already exists for this product',409);
}
function basic(a,b,req){if(b.images!==undefined)a.images=photos(b.images);for(const k of ['name','brand','model','serialNumber','vendor','invoiceNumber','location','notes'])if(b[k]!==undefined){if(['vendor','invoiceNumber'].includes(k)&&req.access.roleCode!=='SUPER_ADMIN'&&!req.permissions.includes('assets.finance.edit'))fail('Finance permission required',403);a[k]=text(b[k],k==='notes'?5000:200,k==='name');}for(const k of ['purchaseDate','warrantyExpiry','nextServiceDate'])if(b[k]!==undefined)a[k]=date(b[k]);if(b.purchasePrice!==undefined){if(req.access.roleCode!=='SUPER_ADMIN'&&!req.permissions.includes('assets.finance.edit'))fail('Finance permission required',403);a.purchasePricePaise=money(b.purchasePrice);}if(b.condition!==undefined){if(!['NEW','GOOD','FAIR','DAMAGED','NOT_WORKING'].includes(b.condition))fail('Invalid condition');a.condition=b.condition;}}
route('post','/','assets.create',async req=>{const b=req.body,c=await category(b.categoryId);const f=await fields(c._id);let t=null;if(b.templateId){t=await find(Template,b.templateId);if(!t.active||t.categoryId!==String(c._id))fail('Invalid template');}const local=[];if(b.localFields!==undefined)fail('Add individual fields after asset creation');const allFields=[...f,...local];const base={};for(const x of f)if(t?.customValues?.[x.key]!==undefined)base[x.key]=value(x,t.customValues[x.key]);const a=new Asset({categoryId:String(c._id),templateId:t?String(t._id):undefined,name:text(b.name||t?.name,200,true),brand:t?.brand,model:t?.model,status:'AVAILABLE',condition:'GOOD',localFields:local,customValues:mergeValues(allFields,base,b.customValues||{},true)});basic(a,b,req);let assignment=null;if(b.employeeId){if(req.access.roleCode!=='SUPER_ADMIN'&&!req.permissions.includes('assets.assign'))fail('Assignment permission required',403);const employeeId=text(b.employeeId,100,true);if(!await Employee.exists({employeeId,active:true}))fail('Active employee not found',404);a.employeeId=employeeId;a.assignedAt=new Date();a.status='ASSIGNED';assignment={employeeId,condition:a.condition,notes:text(b.assignmentNotes,1000)};}const n=await Counter.findOneAndUpdate({_id:String(c._id)},{$inc:{seq:1}},{upsert:true,new:true});a.assetId=`TEV-${c.prefix}-${String(n.seq).padStart(5,'0')}`;await checkSerial(a);log(a,req,'create');if(assignment)log(a,req,'assign',assignment);await a.save();await audit(req,'assets.create',{targetId:a.assetId});if(assignment)await audit(req,'assets.assign',{targetId:a.assetId});return safe(a,req);});
// Duplicate physical units atomically. Never copy custody, serial, service or audit history.
route('post','/:id/duplicate','assets.create',async req=>{
 const b=req.body||{}, units=b.units;
 if(!Array.isArray(units)||units.length<1||units.length>20)fail('Choose 1 to 20 units');
 const source=await find(Asset,req.params.id);
 if(source.status==='RETIRED')fail('Archived asset cannot be duplicated',409);
 const c=await category(source.categoryId), defs=await fields(c._id);
 const sourceValues=source.customValues||{};
 const local=(source.localFields||[]).filter(f=>f.active!==false).map(f=>f.toObject?f.toObject():f);
 const active=[...defs,...local].filter(f=>f.active!==false);
 const copiedValues=mergeValues(active,{},Object.fromEntries(active.filter(f=>sourceValues[f.key]!==undefined).map(f=>[f.key,sourceValues[f.key]])),true);
 const finance=req.access.roleCode==='SUPER_ADMIN'||(req.permissions.includes('assets.finance.view')&&req.permissions.includes('assets.finance.edit'));
 if(b.copyPurchase===true&&!finance)fail('Finance permission required',403);
 const copyImages=b.copyImages===true?photos([...source.images]):[];
 const template=source.templateId?await Template.findById(source.templateId).lean():null;
 const prepared=[],serials=new Set();
 for(const u of units){
  if(!u||typeof u!=='object'||Array.isArray(u))fail('Invalid unit');
  const serialNumber=text(u.serialNumber,200,Boolean(String(source.serialNumber||'').trim()));
  const normalized=serialNumber.toLowerCase();
  if(normalized&&serials.has(normalized))fail('Repeated serial number in batch',409);
  if(normalized)serials.add(normalized);
  const employeeId=text(u.employeeId,100)||null;
  if(employeeId){if(req.access.roleCode!=='SUPER_ADMIN'&&!req.permissions.includes('assets.assign'))fail('Assignment permission required',403);if(!await Employee.exists({employeeId,active:true}))fail('Active employee not found',404);}
  const condition=u.condition||'GOOD'; if(!['NEW','GOOD','FAIR','DAMAGED','NOT_WORKING'].includes(condition))fail('Invalid condition');
  prepared.push({serialNumber,employeeId,condition});
 }
 const created=await Asset.db.transaction(async session=>{
  const result=[];
  for(const u of prepared){
   const n=await Counter.findOneAndUpdate({_id:String(c._id)},{$inc:{seq:1}},{upsert:true,new:true,session});
   const a=new Asset({assetId:`TEV-${c.prefix}-${String(n.seq).padStart(5,'0')}`,categoryId:String(c._id),
    templateId:template?.active&&template.categoryId===String(c._id)?String(template._id):undefined,
    name:source.name,brand:source.brand,model:source.model,serialNumber:u.serialNumber,condition:u.condition,
    images:copyImages,customValues:copiedValues,localFields:local,status:u.employeeId?'ASSIGNED':'AVAILABLE',
    employeeId:u.employeeId,assignedAt:u.employeeId?new Date():undefined,
    ...(b.copyPurchase===true?{purchasePricePaise:source.purchasePricePaise,vendor:source.vendor}:{}),
   });
   await checkSerial(a,session); log(a,req,'create',{duplicatedFrom:source.assetId});
   if(u.employeeId)log(a,req,'assign',{employeeId:u.employeeId,condition:u.condition});
   await a.save({session}); result.push({assetId:a.assetId,_id:String(a._id),employeeId:a.employeeId});
  }
  return result;
 });
 for(const a of created){await audit(req,'assets.create',{targetId:a.assetId,duplicatedFrom:source.assetId});if(a.employeeId)await audit(req,'assets.assign',{targetId:a.assetId});}
 return {created,count:created.length};
});
route('patch','/:id','assets.edit',async req=>{const a=await find(Asset,req.params.id);if(a.status==='RETIRED')fail('Asset retired',409);const before=a.toObject();basic(a,req.body,req);const f=[...await fields(a.categoryId),...a.localFields];if(req.body.customValues!==undefined)a.customValues=mergeValues(f,a.customValues,req.body.customValues);if(['serialNumber','brand','model'].some(k=>req.body[k]!==undefined&&String(before[k]||'')!==String(a[k]||'')))await checkSerial(a);const changed={};for(const k of ['name','brand','model','serialNumber','vendor','invoiceNumber','location','notes','purchaseDate','warrantyExpiry','nextServiceDate','purchasePricePaise','condition','customValues'])if(JSON.stringify(before[k])!==JSON.stringify(a[k]))changed[k]={before:before[k],after:a[k]};if(req.body.images!==undefined)changed.photos={beforeCount:before.images?.length||0,afterCount:a.images.length};return safe(await save(a,req,'edit',changed),req);});
route('post','/:id/local-fields','assets.edit',async req=>{const a=await find(Asset,req.params.id);if(a.status==='RETIRED')fail('Asset retired',409);if(a.localFields.length>=50)fail('Too many local fields');const f=definition(req.body);a.localFields.push(f);a.customValues=mergeValues([f],a.customValues,{[f.key]:req.body.value??f.defaultValue??null});return safe(await save(a,req,'local_field',{key:f.key}),req);});
route('delete','/:id/local-fields/:key','assets.edit',async req=>{const a=await find(Asset,req.params.id);if(a.status==='RETIRED')fail('Asset retired',409);const f=a.localFields.find(x=>x.key===req.params.key);if(!f)fail('Field not found',404);f.active=false;return safe(await save(a,req,'archive_local_field',{key:f.key}),req);});
// Hard deletion is restricted to unused inventory; audit and removal commit together.
route('delete','/:id/permanent','assets.delete',async req=>{
 const reason=text(req.body?.reason,1000,true);
 if(reason.length<8)fail('Enter a deletion reason of at least 8 characters');
 const AuditLog=require('../../models/AuditLog');
 return Asset.db.transaction(async session=>{
  const a=await Asset.findById(req.params.id).session(session);
  if(!a)fail('Record not found',404);
  if(req.body?.confirmAssetId!==a.assetId)fail('Asset ID confirmation does not match');
  if(a.employeeId||a.assignedAt||a.lastServiceDate||!['AVAILABLE','RETIRED'].includes(a.status)||!Array.isArray(a.history)||!a.history.length||a.history.some(h=>!['create','edit','local_field','archive_local_field','archive','restore'].includes(h.action)))fail('Only unused equipment can be permanently deleted. Archive this record instead.',409);
  const result=await Asset.deleteOne({_id:a._id,__v:a.__v},{session});
  if(result.deletedCount!==1)fail('Asset changed; refresh and try again',409);
  await AuditLog.create([{actorId:String(req.user._id),actorEmail:req.user.email||'',actorRole:req.access.roleCode,action:'assets.delete',method:req.method,path:req.originalUrl,ip:req.ip,targetId:a.assetId,metadata:{targetId:a.assetId,name:a.name,reason}}],{session});
  return {deleted:true,assetId:a.assetId};
 });
});
route('delete','/:id','assets.status',async req=>{const a=await find(Asset,req.params.id);if(a.employeeId||a.status==='ASSIGNED')fail('Return the asset before archiving',409);if(a.status==='RETIRED')fail('Asset already archived',409);const previous=a.status;a.status='RETIRED';a.archivedAt=new Date();return safe(await save(a,req,'archive',{previous,reason:text(req.body?.reason,1000,true)}),req);});
route('post','/:id/restore','assets.status',async req=>{const a=await find(Asset,req.params.id);if(a.status!=='RETIRED'||!a.archivedAt||a.employeeId)fail('Only archived unassigned assets can be restored',409);const last=[...a.history].reverse().find(h=>h.action==='archive');const previous=last?.details?.previous;if(!['AVAILABLE','MAINTENANCE','MISSING'].includes(previous))fail('Original inventory status unavailable',409);a.status=previous;a.archivedAt=null;return safe(await save(a,req,'restore',{status:previous}),req);});
route('post','/:id/assign','assets.assign',async req=>{const a=await find(Asset,req.params.id);if(!['AVAILABLE','ASSIGNED'].includes(a.status))fail('Asset not available',409);const employeeId=text(req.body.employeeId,100,true);if(!await Employee.exists({employeeId,active:true}))fail('Active employee not found',404);if(a.employeeId===employeeId)fail('Already assigned',409);const previous=a.employeeId;basic(a,{condition:req.body.condition},req);a.employeeId=employeeId;a.assignedAt=new Date();a.status='ASSIGNED';return safe(await save(a,req,previous?'transfer':'assign',{previous,employeeId,condition:a.condition,notes:text(req.body.notes,1000)}),req);});
route('post','/:id/return','assets.assign',async req=>{const a=await find(Asset,req.params.id);if(a.status!=='ASSIGNED')fail('Asset not assigned',409);const previous=a.employeeId;basic(a,{condition:req.body.condition},req);a.employeeId=null;a.assignedAt=null;a.status='AVAILABLE';return safe(await save(a,req,'return',{previous,condition:a.condition,notes:text(req.body.notes,1000)}),req);});
route('post','/:id/status','assets.status',async req=>{const a=await find(Asset,req.params.id);const s=req.body.status;if(a.employeeId||a.status==='RETIRED'||!['AVAILABLE','MAINTENANCE','MISSING','RETIRED'].includes(s))fail('Return assigned assets first; invalid transition',409);const previous=a.status;a.status=s;return safe(await save(a,req,'status',{previous,status:s,reason:text(req.body.reason,1000,true)}),req);});
route('post','/:id/service','assets.maintenance',async req=>{const a=await find(Asset,req.params.id),b=req.body;if(a.status==='RETIRED')fail('Asset retired',409);const serviced=date(b.serviceDate);if(!serviced)fail('Service date required');if(b.cost!==undefined&&req.access.roleCode!=='SUPER_ADMIN'&&!req.permissions.includes('assets.finance.edit'))fail('Finance permission required',403);const next=date(b.nextServiceDate);if(next&&next<serviced)fail('Next service must follow service');if(!a.lastServiceDate||serviced>=a.lastServiceDate){a.lastServiceDate=serviced;a.nextServiceDate=next;}return safe(await save(a,req,'service',{serviceDate:serviced,nextServiceDate:next,costPaise:money(b.cost),provider:text(b.provider),description:text(b.description,2000,true),invoice:text(b.invoice)}),req);});
const self=express.Router();self.get('/',p('self.assets.view'),wrap(async req=>{const id=String(req.user.employeeId||'');if(!id)fail('Employee link required',403);return Asset.find({employeeId:id,status:'ASSIGNED'}).select('assetId categoryId name brand model serialNumber condition assignedAt location lastServiceDate nextServiceDate images').lean();}));
module.exports={router,self};
