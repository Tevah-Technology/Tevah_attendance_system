const {test, beforeEach}=require('node:test');
const assert=require('node:assert/strict');
const {router,self}=require('../src/modules/assets/routes');
const {Asset,Category,CustomField,Counter}=require('../src/modules/assets/models');
const {Employee,Settings}=require('../src/models');
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aYd4AAAAASUVORK5CYII=';
const categoryId='507f1f77bcf86cd799439011';
const assetId='507f1f77bcf86cd799439012';
let item, persisted, employeeLookups;
function fixture(overrides={}) {
  return new Asset({_id:assetId,assetId:'TEV-MON-00001',categoryId,name:'Monitor',condition:'GOOD',status:'AVAILABLE',employeeId:null,customValues:{},images:[png],history:[],...overrides});
}
beforeEach(()=>{
  item=fixture();persisted=[];employeeLookups=[];
  // Mock the storage boundary. No MongoDB connection is used by this test file.
  Asset.findById=async()=>item;
  Asset.prototype.save=async function(){const e=this.validateSync();if(e)throw e;persisted.push(this.toObject());return this;};
  Settings.findOne=()=>({lean:async()=>({security:{auditLogging:false}})});
  Category.findById=async()=>({_id:categoryId,active:true,prefix:'MON'});
  CustomField.find=()=>({lean:async()=>[]});
  Counter.findOneAndUpdate=async()=>({seq:2});
  Employee.exists=async q=>{employeeLookups.push(q);return q.employeeId==='EMP002'&&q.active===true?{_id:assetId}:null;};
  Employee.find=q=>({select:()=>({lean:async()=>{assert.deepEqual(q,{employeeId:{$in:['EMP002']}});return [{employeeId:'EMP002',name:'Example staff'}];}})});
});
function invoke(method,path,{body={},query={},params={id:assetId},permissions=[],scope='ALL',roleCode='ADMIN',employeeId,tree=router}={}) {
  const layer=tree.stack.find(x=>x.route?.path===path&&x.route.methods[method]);
  assert.ok(layer,`${method} ${path} route registered`);
  const req={method:method.toUpperCase(),body,query,params,permissions,user:{_id:'test-user',employeeId},access:{roleCode,permissions,dataScope:{type:scope}}};
  return new Promise((resolve,reject)=>{let i=0;const res={statusCode:200,status(n){this.statusCode=n;return this;},json(data){resolve({status:this.statusCode,...data});}};const next=e=>{if(e){reject(e);return;}const h=layer.route.stack[i++];if(!h){reject(new Error('Handler finished without JSON'));return;}try{Promise.resolve(h.handle(req,res,next)).catch(reject);}catch(e){reject(e);}};next();});
}
const statusPerm=['assets.view','assets.status'];
test('archive blocks assigned assets, missing permission and scoped users',async()=>{
  item.employeeId='EMP002';item.status='ASSIGNED';
  assert.equal((await invoke('delete','/:id',{permissions:statusPerm,body:{reason:'Test'}})).status,409);
  assert.equal((await invoke('delete','/:id',{permissions:['assets.view'],body:{reason:'Test'}})).status,403);
  assert.equal((await invoke('delete','/:id',{permissions:statusPerm,scope:'OWN_RECORDS',body:{reason:'Test'}})).status,403);
  assert.equal(persisted.length,0);
});
test('archive preserves image/history and restore restores previous status',async()=>{
  item.status='MAINTENANCE';
  assert.equal((await invoke('delete','/:id',{permissions:statusPerm,body:{reason:'Temporary removal'}})).status,200);
  assert.equal(item.status,'RETIRED');assert.ok(item.archivedAt);assert.deepEqual([...item.images],[png]);assert.equal(item.history.at(-1).action,'archive');
  assert.equal((await invoke('post','/:id/restore',{permissions:statusPerm})).status,200);
  assert.equal(item.status,'MAINTENANCE');assert.equal(item.archivedAt,null);assert.equal(item.history.at(-1).action,'restore');assert.equal(persisted.length,2);
});
test('create with assignment requires permission and active employee',async()=>{
  const body={categoryId,name:'New monitor',employeeId:'EMP002',images:[png]};
  assert.equal((await invoke('post','/',{permissions:['assets.view','assets.create'],body})).status,403);
  const permissions=['assets.view','assets.create','assets.assign'];
  assert.equal((await invoke('post','/',{permissions,body:{...body,employeeId:'UNKNOWN'}})).status,404);
  assert.equal(persisted.length,0);
  const result=await invoke('post','/',{permissions,body});assert.equal(result.status,200);
  assert.equal(result.data.status,'ASSIGNED');assert.equal(result.data.employeeId,'EMP002');assert.deepEqual(result.data.images,[png]);assert.equal(persisted.length,1);assert.deepEqual(persisted[0].history.map(h=>h.action),['create','assign']);assert.deepEqual(employeeLookups.at(-1),{employeeId:'EMP002',active:true});
});
test('edit can remove photos without storing raw photos in history',async()=>{
  const permissions=['assets.view','assets.edit','assets.finance.view'];
  const result=await invoke('patch','/:id',{permissions,body:{images:[]}});assert.equal(result.status,200);assert.deepEqual(result.data.images,[]);assert.deepEqual(result.data.history.at(-1).details.photos,{beforeCount:1,afterCount:0});assert.ok(!JSON.stringify(result.data.history).includes('base64'));
});
test('list hides archived by default, returns employee name and limits cover photos',async()=>{
  item.employeeId='EMP002';item.status='ASSIGNED';item.purchasePricePaise=5000;
  let projection,filter;
  Asset.find=q=>{filter=q;return {select:p=>{projection=p;return {sort:()=>({skip:()=>({limit:()=>({lean:async()=>[item.toObject()]})})})};}};};
  Asset.countDocuments=async()=>1;
  const result=await invoke('get','/',{permissions:['assets.view']});assert.equal(result.status,200);assert.deepEqual(filter,{status:{$ne:'RETIRED'}});assert.deepEqual(projection,{images:{$slice:1},history:0,localFields:0,customValues:0,notes:0});assert.equal(result.data.rows[0].employeeName,'Example staff');assert.equal(result.data.rows[0].purchasePricePaise,undefined);
  await invoke('get','/',{permissions:['assets.view'],query:{status:'RETIRED'}});assert.deepEqual(filter,{status:'RETIRED'});
});
test('employee self-service query is limited to own assigned assets',async()=>{
  let filter;Asset.find=q=>{filter=q;return {select:()=>({lean:async()=>[]})};};
  const result=await invoke('get','/',{tree:self,permissions:['self.assets.view'],employeeId:'EMP002',query:{employeeId:'EMP003'}});assert.equal(result.status,200);assert.deepEqual(filter,{employeeId:'EMP002',status:'ASSIGNED'});
  assert.equal((await invoke('get','/',{tree:self,permissions:['self.assets.view']})).status,403);
});

test('asset price filters require finance access and parse INR query values',async()=>{
 let query;Asset.find=q=>{query=q;return {select:()=>({sort:()=>({skip:()=>({limit:()=>({lean:async()=>[]})})})})};};Asset.countDocuments=async()=>0;
 const filters={brand:'Apple',condition:'GOOD',minPrice:'100.25',maxPrice:'200'};
 assert.equal((await invoke('get','/',{permissions:['assets.view'],query:filters})).status,403);
 const permissions=['assets.view','assets.finance.view'];
 assert.equal((await invoke('get','/',{permissions,query:filters})).status,200);
 assert.deepEqual(query,{status:{$ne:'RETIRED'},brand:'Apple',condition:'GOOD',purchasePricePaise:{$gte:10025,$lte:20000}});
 assert.equal((await invoke('get','/',{permissions,query:{minPrice:'300',maxPrice:'200'}})).status,400);
 assert.equal((await invoke('get','/',{permissions,query:{minPrice:'invalid'}})).status,400);
});
test('employee photo requires personnel view permission',async()=>{
 item.employeeId='EMP002';item.status='ASSIGNED';
 Employee.find=()=>({select:()=>({lean:async()=>[{employeeId:'EMP002',name:'Example staff',profilePhoto:png}]})});
 const hidden=await invoke('get','/:id',{permissions:['assets.view']});assert.equal(hidden.data.employeePhoto,undefined);
 const shown=await invoke('get','/:id',{permissions:['assets.view','employees.view']});assert.equal(shown.data.employeePhoto,png);
});

const createPerm=['assets.view','assets.create'];
function mockDuplicateStore(){
 let seq=1;
 Counter.findOneAndUpdate=async()=>({seq:++seq});
 Asset.exists=q=>({session:async()=>[item.toObject(),...persisted].find(a=>String(a._id)!==String(q._id.$ne)&&q.serialNumber.test(a.serialNumber||''))||null});
 Asset.db.transaction=async fn=>{const old=persisted.length;try{return await fn({});}catch(e){persisted.splice(old);throw e;}};
}
test('duplicate copies specifications but creates independent custody and IDs',async()=>{
 mockDuplicateStore(); item.serialNumber='ORIGINAL';item.brand='BenQ';item.model='GW';item.employeeId='EMP002';item.status='ASSIGNED';item.history.push({action:'assign'});
 const result=await invoke('post','/:id/duplicate',{permissions:[...createPerm,'assets.assign'],body:{copyImages:true,units:[{serialNumber:'NEW1',employeeId:'EMP002',condition:'NEW'},{serialNumber:'NEW2',condition:'GOOD'}]}});
 assert.equal(result.status,200);assert.equal(result.data.count,2);assert.equal(persisted.length,2);assert.notEqual(persisted[0].assetId,persisted[1].assetId);assert.equal(persisted[0].status,'ASSIGNED');assert.equal(persisted[1].status,'AVAILABLE');assert.equal(persisted[1].employeeId,null);assert.equal(persisted[0].history[0].details.duplicatedFrom,item.assetId);assert.equal(persisted[1].history.length,1);assert.deepEqual(persisted[0].images,[png]);assert.equal(item.serialNumber,'ORIGINAL');
});
test('duplicate denies missing permission, scoped access, serial reuse, and unauthorized assignment',async()=>{
 mockDuplicateStore();item.serialNumber='ORIGINAL';
 const body={units:[{serialNumber:'NEW'}]};
 assert.equal((await invoke('post','/:id/duplicate',{permissions:['assets.view'],body})).status,403);
 assert.equal((await invoke('post','/:id/duplicate',{permissions:createPerm,scope:'OWN_RECORDS',body})).status,403);
 assert.equal((await invoke('post','/:id/duplicate',{permissions:createPerm,body:{units:[{serialNumber:'original'}]}})).status,409);
 assert.equal((await invoke('post','/:id/duplicate',{permissions:createPerm,body:{units:[{serialNumber:'new'},{serialNumber:'NEW'}]}})).status,409);
 assert.equal((await invoke('post','/:id/duplicate',{permissions:createPerm,body:{units:[{serialNumber:'new',employeeId:'EMP002'}]}})).status,403);
 assert.equal((await invoke('post','/:id/duplicate',{permissions:createPerm,body:{copyPurchase:true,units:[{serialNumber:'new'}]}})).status,403);
 assert.equal(persisted.length,0);
});
test('bulk failure rolls back previously created units in mocked transaction',async()=>{
 mockDuplicateStore();item.serialNumber='ORIGINAL';
 const result=await invoke('post','/:id/duplicate',{permissions:createPerm,body:{units:[{serialNumber:'new'},{serialNumber:'original'}]}});
 assert.equal(result.status,409);assert.equal(persisted.length,0);
});
