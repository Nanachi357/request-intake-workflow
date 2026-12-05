import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFile,execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const exec=promisify(execFile),root=fileURLToPath(new URL('..',import.meta.url));
process.chdir(root);
const run=new Date().toISOString().replaceAll(/[-:.]/g,'');
const project='request-intake-review-'+run.toLowerCase();
const destination=path.join(root,'.local','clean review',run);
const output=path.join(root,'evidence','final-review',run);
fs.mkdirSync(destination,{recursive:true});fs.mkdirSync(output,{recursive:true});
const files=[...new Set(execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{encoding:'utf8'}).split('\0').filter(Boolean))]
  .filter(f=>!f.startsWith('evidence/final-review/'));
const manifest=[];
for(const file of files){
  if(file==='.env'||file.startsWith('.local/')||file.startsWith('node_modules/'))throw Error('Private file in publication candidate: '+file);
  const to=path.resolve(destination,file);if(!to.startsWith(destination+path.sep))throw Error('Unsafe copy path');
  fs.mkdirSync(path.dirname(to),{recursive:true});const bytes=fs.readFileSync(path.join(root,file));fs.writeFileSync(to,bytes);
  manifest.push({file,sha256:crypto.createHash('sha256').update(bytes).digest('hex')});
}
const passwords=['DB_PASSWORD','N8N_DB_PASSWORD','GITEA_DB_PASSWORD','JOURNAL_DB_PASSWORD','N8N_ENCRYPTION_KEY','PARTNER_KEY','GITEA_ADMIN_PASSWORD','OPERATOR_DB_PASSWORD'];
fs.writeFileSync(path.join(destination,'.env'),passwords.map(k=>k+'='+crypto.randomBytes(24).toString('hex')).join('\n')+'\nN8N_PORT=5614\nGITEA_PORT=5615\n');
// Only the child processes see this independent project name and its own env file.
const childEnv={...process.env,COMPOSE_PROJECT_NAME:project};
for(const k of [...passwords,'N8N_PORT','GITEA_PORT','DELIVERY_URL','CLAIM_PAUSE_SECONDS','STALE_SECONDS','RETRY_DELAY_1','RETRY_DELAY_2'])delete childEnv[k];
const report={started_at:new Date().toISOString(),project,ports:{n8n:5614,gitea:5615},fresh_credentials:true,fresh_volumes:true,workspace_contains_space:true,manifest,steps:[]};
async function step(name,args){
  console.log('Running clean check:',name);const started=Date.now();
  try{const {stdout,stderr}=await exec(process.execPath,args,{cwd:destination,env:childEnv,maxBuffer:16*1024*1024});
    fs.writeFileSync(path.join(destination,name+'-pass.log'),stdout+stderr);report.steps.push({name,result:'PASS',seconds:Math.round((Date.now()-started)/100)/10});
    console.log('PASS:',name);
  }catch(error){
    // Logs stay private on failure until the secret scanner has checked them.
    fs.writeFileSync(path.join(destination,name+'-failure.log'),(error.stdout||'')+(error.stderr||''));
    throw Error(name+' failed; private diagnostics in clean workspace');
  }
}
try{
  await step('setup',['scripts/setup.mjs']);
  await step('W1-W3',['scripts/verify.mjs','--canonical']);
  await step('contract',['scripts/verify-contract.mjs']);
  await step('W4-W6',['scripts/verify-reliability.mjs']);
  await step('boundaries',['scripts/verify-boundaries.mjs']);
  await step('setup-rerun',['scripts/setup.mjs']);
  await step('post-rerun',['scripts/verify.mjs']);
  await step('demo-interruption-recovery',['scripts/verify-demo-recovery.mjs']);
  const runtimeFile=file=>/^(scripts\/|db\/|workflows\/|compose(?:\.[^/]+)?\.yaml$)/.test(file);
  const currentRuntime=[...new Set(execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean))].filter(runtimeFile).sort();
  const testedRuntime=manifest.filter(m=>runtimeFile(m.file));
  if(JSON.stringify(currentRuntime)!==JSON.stringify(testedRuntime.map(m=>m.file).sort()))throw Error('Runtime source files changed during review; rerun clean check');
  for(const item of testedRuntime)if(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,item.file))).digest('hex')!==item.sha256)throw Error('Runtime source changed during review: '+item.file);
  report.tested_sources_unchanged=true;
  const freshSecrets=fs.readFileSync(path.join(destination,'.env'),'utf8').split(/\r?\n/).filter(l=>/PASSWORD|KEY/.test(l.split('=')[0])).map(l=>l.slice(l.indexOf('=')+1));
  for(const file of ['gitea-token','operator-token'])freshSecrets.push(fs.readFileSync(path.join(destination,'.local',file),'utf8').trim());
  const artifacts=[...report.steps.map(s=>[path.join(destination,s.name+'-pass.log'),s.name+'.log']),
    ...['latest.json','reliability.json','boundaries.json','contract.json','demo-recovery.json'].map(f=>[path.join(destination,'evidence',f),f])];
  for(const [source,name]of artifacts){const bytes=fs.readFileSync(source);if(freshSecrets.some(s=>s.length>=16&&bytes.includes(Buffer.from(s))))throw Error('Fresh credential found in review evidence; files kept private');fs.writeFileSync(path.join(output,name),bytes);}
  report.clean_credentials_absent_from_evidence=true;
  report.result='PASS';
}catch(error){report.result='FAIL';report.error=error.message;process.exitCode=1;console.log(report.error);}
finally{
  // Removes only resources bearing this unique review project name; source stack is untouched.
  try{await exec('docker',['compose','-p',project,'--profile','faults','down','--volumes','--remove-orphans'],{cwd:destination,env:childEnv,maxBuffer:4*1024*1024});report.review_resources_removed=true;}
  catch{report.review_resources_removed=false;report.result='FAIL';report.cleanup_error='Docker cleanup failed; use the reported review project name to remove only its resources';process.exitCode=1;}
  report.finished_at=new Date().toISOString();
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(report,null,2)+'\n');
  fs.writeFileSync(path.join(root,'evidence','final-review','latest.json'),JSON.stringify({run,result:report.result,report:path.relative(root,path.join(output,'result.json')).replaceAll('\\','/')},null,2)+'\n');
  console.log('Clean review result:',report.result,'Evidence:',path.relative(root,output));
}
