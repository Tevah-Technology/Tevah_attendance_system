// Run from the backend root after copying src/modules/assets and tests.
const fs=require('node:fs');
const path=require('node:path');
const edits=[
 ['src/config/permissions.js','const MODULES = [',`const MODULES = [
  { key: 'assets', name: 'Asset Management', permissions: [
    ['assets.view','View Company Assets'], ['assets.create','Register Assets'],
    ['assets.edit','Edit Assets'], ['assets.settings','Manage Asset Categories and Fields'],
    ['assets.assign','Assign, Transfer and Return Assets'], ['assets.status','Change Asset Status'],
    ['assets.maintenance','Manage Asset Maintenance'], ['assets.finance.view','View Asset Financial Details and Full History'],
    ['assets.finance.edit','Edit Asset Financial Details'], ['self.assets.view','View Own Equipment']
  ] },`],
 ['src/config/permissions.js',"ADMIN: ALL_PERMISSIONS.filter(p => !['backup.restore', 'settings.backup.restore'].includes(p)),","ADMIN: ALL_PERMISSIONS.filter(p => !['backup.restore', 'settings.backup.restore'].includes(p) && !p.startsWith('assets.') && p !== 'self.assets.view'),"],
 ['src/services/self-workspace-permissions.js',"const SELF_WORKSPACE_PERMISSIONS = Object.freeze([","const SELF_WORKSPACE_PERMISSIONS = Object.freeze([\n  'self.assets.view',"],
 ['src/routes/index.js','router.use(authenticate);',"router.use(authenticate);\nrouter.use('/assets', require('../modules/assets/routes').router);\nrouter.use('/me/assets', require('../modules/assets/routes').self);"],
];
const files=new Map();
for(const [file,anchor,replacement] of edits){const s=files.get(file)??fs.readFileSync(file,'utf8');if(s.includes(replacement)){files.set(file,s);continue;}if(s.split(anchor).length!==2)throw new Error('Unexpected source layout: '+file);files.set(file,s.replace(anchor,replacement));}
if(!fs.existsSync('src/modules/assets/routes.js'))throw new Error('Copy module first');
for(const [file,s] of files)fs.writeFileSync(file,s);
console.log('Asset integration added. Run syntax checks and local tests. No database operations executed.');
