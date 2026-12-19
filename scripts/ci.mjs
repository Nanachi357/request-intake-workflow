import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const exec=promisify(execFile),root=fileURLToPath(new URL('..',import.meta.url));
process.chdir(root);
const stages=['setup','W1-W3','contract','W4-W6','boundaries','setup-rerun','post-rerun','demo-interruption-recovery'];
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const write=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');
const childExec=(file,args,options={})=>exec(file,args,{maxBuffer:16*1024*1024,windowsHide:true,...options});
const candidate=async()=>[...new Set((await childExec('git',['ls-files','--cached','--others','--exclude-standard','-z'])).stdout.split('\0').filter(Boolean))];
let statePath=process.env.CI_STATE_PATH;
function load(){
  if(!/^\.local\/ci\/[a-f0-9-]{36}\/state\.json$/.test(statePath||''))throw Error('ATTEMPT_STATE_MISSING');
  const s=json(statePath),id=statePath.split('/')[2];if(s.id!==id||path.resolve(s.directory)!==path.dirname(path.resolve(statePath))||s.prefix!=='request-intake-ci-'+id.replaceAll('-','').slice(0,16))throw Error('ATTEMPT_STATE_INVALID');return s;
}
const store=s=>write(statePath,s);
async function prepare(){
  const id=crypto.randomUUID(),directory=path.join(root,'.local','ci',id),workspace=path.join(directory,'workspace');
  fs.mkdirSync(directory,{recursive:true});statePath=path.relative(root,path.join(directory,'state.json')).replaceAll('\\','/');
  const s={id,directory,workspace,prefix:'request-intake-ci-'+id.replaceAll('-','').slice(0,16),prepared_at:new Date().toISOString(),run_result:'NOT_RUN',audit:'NOT_RUN',fallback_cleanup:'NOT_RUN',first_error:null,steps:stages.map(name=>({name,result:'NOT_RUN'})),w5:'NOT_RUN'};
  store(s);write(path.join(root,'.local','ci','current.json'),{state:statePath});
  if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'state='+statePath+'\n');
  try{
    // Preserve history for audit; overlay every tracked/untracked candidate without committing it.
    await childExec('git',['clone','--no-hardlinks','--no-checkout',root,workspace]);
    for(const file of await candidate()){
      if(/^(?:\.env$|\.local\/|node_modules\/)/.test(file))throw Error('PRIVATE_CANDIDATE_PATH');
      const target=path.resolve(workspace,file);if(!target.startsWith(workspace+path.sep))throw Error('UNSAFE_CANDIDATE_PATH');
      fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(file,target);fs.chmodSync(target,fs.statSync(file).mode&0o777);
    }
    await childExec('git',['reset','--mixed','HEAD'],{cwd:workspace});
    s.prepared=true;store(s);console.log('Prepared isolated CI candidate.');
  }catch{ s.first_error='PREPARE_FAILED';s.run_result='FAIL';store(s);throw Error('PREPARE_FAILED'); }
}
function registry(s){
  const r=json(path.join(s.workspace,'.local','ci-clean-state.json'));
  if(!/^\d{8}T\d{9}Z$/.test(r.run)||r.project!==s.prefix+'-'+r.run.toLowerCase()||!Number.isFinite(Date.parse(r.started_at))||Date.parse(r.started_at)<Date.parse(s.run_started_at||s.prepared_at))throw Error('CLEAN_REGISTRY_INVALID');
  const destination=path.join(s.workspace,'.local','clean review',r.run),output=path.join(s.workspace,'evidence','final-review',r.run);
  if(path.resolve(r.destination)!==destination||path.resolve(r.output)!==output)throw Error('CLEAN_REGISTRY_INVALID');return r;
}
function normalize(s,r){
  const steps=Array.isArray(r.steps)?r.steps:[];
  s.steps=stages.map(name=>{const value=steps.find(x=>x.name===name)?.result;return {name,result:value==='RUNNING'?'FAIL':['PASS','FAIL'].includes(value)?value:'NOT_RUN'};});
}
function w5Result(s,r){
  try{
    const fresh=json(path.join(r.destination,'evidence','reliability.json'));
    if(!Number.isFinite(Date.parse(fresh.started_at))||Date.parse(fresh.started_at)<Date.parse(r.started_at))return 'NOT_RUN';
    const c=fresh.checks.find(c=>c.name==='W5 PASS');if(!c)return 'NOT_RUN';
    const q=c.quarantined?.request,a=c.snapshot?.request,events=c.snapshot?.operator_history;
    return c.proxy.forwarded===1&&c.proxy.successful===1&&c.proxy.dropped===1&&q?.state==='needs_review'&&q.attempts===1&&q.issue_url===null&&a?.state==='done'&&a.attempts===1&&a.issue_number===c.verified_issue_number&&c.issue_count===1&&events?.length===1&&events[0].decision==='attach'?'PASS':'FAIL';
  }catch{return 'NOT_RUN';}
}
async function run(){
  const s=load();if(!s.prepared)throw Error('PREPARE_FAILED');
  if(s.started){s.run_result='FAIL';s.first_error='ATTEMPT_REUSED';s.steps=stages.map(name=>({name,result:'NOT_RUN'}));s.w5='NOT_RUN';store(s);throw Error('ATTEMPT_REUSED');}
  s.started=true;s.run_started_at=new Date().toISOString();s.run_result='RUNNING';store(s);
  let exit=0;
  try{const result=await childExec(process.execPath,['scripts/verify-clean.mjs'],{cwd:s.workspace,env:{...process.env,VERIFY_CLEAN_STATE:path.join(s.workspace,'.local','ci-clean-state.json'),VERIFY_CLEAN_PROJECT_PREFIX:s.prefix}});fs.writeFileSync(path.join(s.directory,'verify-private.log'),result.stdout+result.stderr);}
  catch(e){exit=e.code||1;fs.writeFileSync(path.join(s.directory,'verify-private.log'),(e.stdout||'')+(e.stderr||''));}
  try{
    const r=registry(s);normalize(s,r);s.w5=w5Result(s,r);
    const report=json(path.join(r.output,'result.json'));
    if(report.project!==r.project||report.started_at!==r.started_at||report.result!=='PASS'||report.review_resources_removed!==true||s.steps.some(x=>x.result!=='PASS')||s.w5!=='PASS')exit=1;
    s.primary_cleanup=report.review_resources_removed===true?'PASS':'FAIL';
  }catch{exit=1;s.first_error='FRESH_REPORT_MISSING_OR_INVALID';}
  try{const result=await childExec(process.execPath,['scripts/audit-secrets.mjs'],{cwd:s.workspace});fs.writeFileSync(path.join(s.directory,'audit-private.log'),result.stdout+result.stderr);const audit=json(path.join(s.workspace,'evidence','final-review','secrets.json'));s.audit=audit.result==='PASS'?'PASS':'FAIL';}
  catch{s.audit='FAIL';}
  s.run_result=!exit&&s.audit==='PASS'?'PASS':'FAIL';
  s.first_error ||= s.steps.find(x=>x.result==='FAIL')?.name||(s.run_result==='FAIL'?'VERIFY_OR_AUDIT_FAILED':null);
  store(s);console.log('CI verification:',s.run_result);if(s.run_result!=='PASS')process.exitCode=1;
}
async function cleanup(){
  const s=load();
  if(!s.started){s.fallback_cleanup='NOT_NEEDED';store(s);return;}
  try{
    const r=registry(s);
    normalize(s,r);s.w5=w5Result(s,r);
    if(s.run_result!=='PASS')s.first_error ||= s.steps.find(x=>x.result==='FAIL')?.name||'VERIFY_OR_AUDIT_FAILED';
    await childExec('docker',['compose','-p',r.project,'--profile','faults','down','--volumes','--remove-orphans'],{cwd:r.destination});
    for(const args of [['ps','-a','--filter','label=com.docker.compose.project='+r.project,'--format','{{.ID}}'],['volume','ls','--filter','label=com.docker.compose.project='+r.project,'--format','{{.Name}}'],['network','ls','--filter','label=com.docker.compose.project='+r.project,'--format','{{.ID}}']]){
      if((await childExec('docker',args)).stdout.trim())throw Error('RESOURCES_REMAIN');
    }
    s.fallback_cleanup='PASS';
  }catch{s.fallback_cleanup='FAIL';s.first_error ||= 'CLEANUP_FAILED';process.exitCode=1;}
  store(s);console.log('Scoped fallback cleanup:',s.fallback_cleanup);
}
function secrets(s){
  const values=[];let r;try{r=registry(s);}catch{return values;}
  for(const file of [path.join(r.destination,'.env'),path.join(r.destination,'.local','credentials.json'),path.join(r.destination,'.local','gitea-token'),path.join(r.destination,'.local','operator-token')]){
    if(!fs.existsSync(file))continue;const text=fs.readFileSync(file,'utf8');
    if(file.endsWith('.env'))for(const line of text.split(/\r?\n/)){const i=line.indexOf('=');if(i>0&&/PASSWORD|KEY/.test(line.slice(0,i)))values.push(line.slice(i+1));}
    else if(file.endsWith('credentials.json')){for(const c of JSON.parse(text))for(const value of Object.values(c.data||{}))if(typeof value==='string')values.push(value.replace(/^token /,''));}
    else values.push(text.trim());
  }return values.filter(v=>v.length>=16);
}
async function summary(){
  let s;try{s=load();}catch{const text='## Request intake acceptance\n\nFAIL — current attempt state is missing or invalid. No prior PASS was reused.\n';if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,text);console.log(text);process.exitCode=1;return;}
  const allowed=new Set(['PASS','FAIL','NOT_RUN','RUNNING','NOT_NEEDED']);
  const clean=value=>allowed.has(value)?value:'FAIL';
  const first=stages.includes(s.first_error)?s.first_error:['PREPARE_FAILED','FRESH_REPORT_MISSING_OR_INVALID','VERIFY_OR_AUDIT_FAILED','CLEANUP_FAILED','ATTEMPT_REUSED'].includes(s.first_error)?s.first_error:'NONE';
  const ok=s.run_result==='PASS'&&s.fallback_cleanup==='PASS'&&s.audit==='PASS'&&s.primary_cleanup==='PASS'&&s.w5==='PASS'&&stages.every(name=>s.steps.find(x=>x.name===name)?.result==='PASS');
  let text=`## Request intake acceptance\n\n**${ok?'PASS':'FAIL'}** — current attempt only.\n\n| Stage | Result |\n| --- | --- |\n`;
  for(const name of stages)text+=`| ${name} | ${clean(s.steps.find(x=>x.name===name)?.result||'NOT_RUN')} |\n`;
  text+=`\nFirst failure: ${first==='NONE'&&!ok?'INCOMPLETE_ATTEMPT':first}.\n\nPrimary cleanup: ${clean(s.primary_cleanup||'NOT_RUN')}. Fallback cleanup: ${clean(s.fallback_cleanup)}. Credential scan: ${clean(s.audit)}.\n\nW5: ${clean(s.w5)}${s.w5==='PASS'?' — real issue created, response dropped, needs_review after one attempt, verified attach to the same issue, done; matching issues = 1.':''}\n\nReproduce: \`node scripts/ci.mjs\` from the repository root. Raw logs and credentials are private and are not uploaded.\n`;
  if(secrets(s).some(v=>text.includes(v))||/\b(?:gh[pousr]_|github_pat_)\w{20,}/.test(text)||/(?<![a-f0-9])[a-f0-9]{48}(?![a-f0-9])/i.test(text)){text='## Request intake acceptance\n\nFAIL — summary safety check rejected output.\n';process.exitCode=1;}
  fs.writeFileSync(path.join(s.directory,'summary.md'),text);if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,text);console.log(text);if(!ok)process.exitCode=1;
}
const mode=process.argv[2];
try{
  if(mode==='prepare')await prepare();else if(mode==='run')await run();else if(mode==='cleanup')await cleanup();else if(mode==='summary')await summary();
  else if(!mode){await prepare();try{await run();}finally{await cleanup();await summary();}}
  else throw Error('UNKNOWN_CI_COMMAND');
}catch{console.error('CI command failed; private diagnostics or current attempt state may be inspected locally.');process.exitCode=1;}
