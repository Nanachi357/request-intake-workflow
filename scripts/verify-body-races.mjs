import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));process.chdir(root);
const exec=promisify(execFile),call=(file,args,options={})=>exec(file,args,{maxBuffer:32*1024*1024,windowsHide:true,...options});
const baseline=process.argv.includes('--baseline-filesystem');
const output=path.join(root,'.local','body-races',new Date().toISOString().replaceAll(/[-:.]/g,'')+(baseline?'-before':'-after'));fs.mkdirSync(output,{recursive:true});
const report={mode:baseline?'filesystem':'default',series:[],failures:0,output};
const save=()=>fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(report,null,2)+'\n');save();
for(let series=0;series<2;series++){
 await call(process.execPath,['scripts/ci.mjs','prepare']);const state=JSON.parse(fs.readFileSync(JSON.parse(fs.readFileSync('.local/ci/current.json')).state));
 const project='request-intake-body-'+crypto.randomBytes(8).toString('hex'),env={...process.env,COMPOSE_PROJECT_NAME:project};
 for(const key of ['COMPOSE_FILE','COMPOSE_PROFILES','N8N_DEFAULT_BINARY_DATA_MODE','N8N_PORT','GITEA_PORT','DB_PASSWORD','N8N_DB_PASSWORD','GITEA_DB_PASSWORD','JOURNAL_DB_PASSWORD','N8N_ENCRYPTION_KEY','PARTNER_KEY','GITEA_ADMIN_PASSWORD','OPERATOR_DB_PASSWORD','DELIVERY_URL','CLAIM_PAUSE_SECONDS','STALE_SECONDS','RETRY_DELAY_1','RETRY_DELAY_2'])delete env[key];
 fs.writeFileSync(path.join(state.workspace,'.env'),['DB_PASSWORD','N8N_DB_PASSWORD','GITEA_DB_PASSWORD','JOURNAL_DB_PASSWORD','N8N_ENCRYPTION_KEY','PARTNER_KEY','GITEA_ADMIN_PASSWORD','OPERATOR_DB_PASSWORD'].map(k=>k+'='+crypto.randomBytes(24).toString('hex')).join('\n')+'\nN8N_PORT=5614\nGITEA_PORT=5615\n');
 if(baseline){const file=path.join(state.workspace,'compose.yaml');fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace("N8N_DEFAULT_BINARY_DATA_MODE: 'default'","N8N_DEFAULT_BINARY_DATA_MODE: 'filesystem'"));}
 const current={series,project,cases:[],cleanup:'NOT_RUN'};report.series.push(current);save();
 const dc=args=>call('docker',['compose','-p',project,...args],{cwd:state.workspace,env});
 try{
  for(let setup=0;setup<3;setup++){
   const setupResult=await call(process.execPath,['scripts/setup.mjs'],{cwd:state.workspace,env});fs.writeFileSync(path.join(output,`${series}-${setup}-setup.log`),setupResult.stdout+setupResult.stderr);
   for(let index=0;index<4;index++){
    for(const f of ['repeat-observation.json','race-observation.json','race-journal.json'])fs.rmSync(path.join(state.workspace,'.local',f),{force:true});
    let code=0;try{const result=await call(process.execPath,['scripts/verify.mjs'],{cwd:state.workspace,env});fs.writeFileSync(path.join(output,`${series}-${setup}-${index}.log`),result.stdout+result.stderr);}catch(e){code=e.code||1;fs.writeFileSync(path.join(output,`${series}-${setup}-${index}.log`),(e.stdout||'')+(e.stderr||''));}
    const read=name=>{try{return JSON.parse(fs.readFileSync(path.join(state.workspace,'.local',name)));}catch{return null;}};
    current.cases.push({setup,index,immediately_after_setup:index===0,exit:code,repeat:read('repeat-observation.json'),race:read('race-observation.json'),race_journal:read('race-journal.json')});if(code)report.failures++;save();console.log('Body race case:',series,setup,index,'exit',code);
   }
  }
  let rows=[];const deadline=Date.now()+40000;
  do{rows=JSON.parse((await dc(['exec','-T','postgres','psql','-U','postgres','-d','journal','-Atc',"SELECT coalesce(json_agg(t),'[]') FROM (SELECT request_id,state,attempts,issue_number,issue_url FROM requests ORDER BY request_id) t"])).stdout);if(rows.every(r=>r.state==='done'))break;await new Promise(resolve=>setTimeout(resolve,250));}while(Date.now()<deadline);
  const issues=[];for(let page=1;;page++){const response=await fetch('http://localhost:5615/api/v1/repos/demo/service-requests/issues?state=all&limit=50&page='+page);if(response.status!==200)throw Error('Issue verification failed');const batch=await response.json();issues.push(...batch);if(batch.length<50)break;}
  current.journal=rows.map(row=>({...row,issues:issues.filter(i=>i.body?.split('\n').includes('External-Request-ID: '+row.request_id)).map(i=>({number:i.number,url:i.html_url}))}));
  current.journal_verified=current.journal.length>0&&current.journal.every(r=>r.state==='done'&&r.attempts===1&&r.issues.length===1&&r.issues[0].number===r.issue_number&&r.issues[0].url===r.issue_url);if(!current.journal_verified)report.failures++;
 }catch{current.harness_error=true;report.failures++;}
 finally{
  try{const logs=await dc(['logs','--no-color','--timestamps','n8n']);fs.writeFileSync(path.join(output,`${series}-body-markers.log`),(logs.stdout+logs.stderr).split('\n').filter(l=>l.includes('INTAKE_BODY_FAILURE')).join('\n'));}catch{}
  try{await dc(['--profile','faults','down','--volumes','--remove-orphans']);current.cleanup='PASS';for(const args of [['ps','-a','--filter','label=com.docker.compose.project='+project,'--format','{{.ID}}'],['volume','ls','--filter','label=com.docker.compose.project='+project,'--format','{{.Name}}'],['network','ls','--filter','label=com.docker.compose.project='+project,'--format','{{.ID}}']])if((await call('docker',args)).stdout.trim())throw Error('Resources remain');}catch{current.cleanup='FAIL';report.failures++;}save();
 }
}
report.result=report.failures?'FAIL':'PASS';save();console.log('Body race series:',report.result,'cases:',report.series.reduce((n,s)=>n+s.cases.length,0),'failures:',report.failures,'evidence:',path.relative(root,output));if(report.failures)process.exitCode=1;
