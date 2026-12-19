import fs from 'node:fs';
import assert from 'node:assert/strict';
import {execFile,execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {operate} from './operator.mjs';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const exec=promisify(execFile);
const env=Object.fromEntries(fs.readFileSync('.env','utf8').trim().split(/\r?\n/).filter(l=>l&&!l.startsWith('#')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i),l.slice(i+1)];}));
const n8n=`http://localhost:${env.N8N_PORT||5611}`,gitea=`http://localhost:${env.GITEA_PORT||5612}`;
const target='http://gitea:3000/api/v1/repos/demo/service-requests/issues';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const dc=async(...args)=>(await exec('docker',['compose',...args],{maxBuffer:8*1024*1024})).stdout;
const stopTarget=()=>dc('exec','-T','gitea','s6-svc','-dwD','/etc/s6/gitea');
const startTarget=()=>dc('exec','-T','gitea','s6-svc','-u','/etc/s6/gitea');
const report={started_at:new Date().toISOString(),configuration:{retry_seconds:[5,20],http_timeout_seconds:5,production_stale_seconds:60,test_stale_seconds:8,test_claim_pause_seconds:30},checks:[]};
function record(name,data){report.checks.push({name,...data});fs.mkdirSync('evidence',{recursive:true});fs.writeFileSync('evidence/reliability.json',JSON.stringify(report,null,2)+'\n');console.log(name,JSON.stringify(data));}
async function until(fn,description,seconds=90){const end=Date.now()+seconds*1000;let last;while(Date.now()<end){try{last=await fn();if(last)return last;}catch(error){last=error.message;}await sleep(350);}throw Error('Timeout: '+description+'; last='+JSON.stringify(last));}
async function ready(){await until(async()=>{try{return (await fetch(n8n+'/healthz/readiness')).ok&&(await fetch(n8n+'/webhook/request-status?request_id=REQ-1042')).status===401;}catch{return false;}},'n8n readiness');}
async function giteaReady(){await until(async()=>{try{return (await fetch(gitea+'/api/v1/version')).ok;}catch{return false;}},'Gitea readiness');}
async function configure({url=target,pause=0,stale=60}={}){
  Object.assign(process.env,{DELIVERY_URL:url,CLAIM_PAUSE_SECONDS:String(pause),STALE_SECONDS:String(stale),RETRY_DELAY_1:'5',RETRY_DELAY_2:'20'});
  await dc('up','-d','--no-deps','--force-recreate','n8n');await ready();
}
let next=BigInt(String(Date.now()).slice(-12));
async function submit(label){const id='REQ-'+String(next++);const body={request_id:id,subject:label,details:'Synthetic reliability acceptance '+label,priority:'high'};
  fs.writeFileSync('.local/reliability-last-request.json',JSON.stringify(body,null,2));
  const r=await fetch(n8n+'/webhook/service-requests',{method:'POST',headers:{'X-Partner-Key':env.PARTNER_KEY,'Content-Type':'application/json'},body:JSON.stringify(body)});const json=await r.json();assert.equal(r.status,202);record(label+' accepted',{status:r.status,body:json});return id;}
async function snapshot(id){const [row]=await operate(['show',id]);assert.ok(row);return row;}
async function state(id,value,seconds=90){return until(async()=>{const row=await snapshot(id);return row.request.state===value&&row;},id+' '+value,seconds);}
async function issues(id){const result=[];for(let page=1;;page++){const rows=await (await fetch(gitea+'/api/v1/repos/demo/service-requests/issues?state=all&limit=50&page='+page)).json();assert.ok(Array.isArray(rows));result.push(...rows.filter(i=>(i.body||'').split(/\r?\n/).includes('External-Request-ID: '+id)));if(rows.length<50)return result;}}
async function assertCount(id,count){const rows=await issues(id);assert.equal(rows.length,count);return rows;}
async function reject(args,pattern){let message;try{await operate(args);}catch(e){message=e.message;}assert.match(message||'',pattern);return message;}
async function childOperator(args){try{const r=await exec(process.execPath,['scripts/operator.mjs',...args]);return {ok:true,result:JSON.parse(r.stdout)};}catch(e){return {ok:false,error:e.stderr.trim()};}}
const configKeys=['DELIVERY_URL','CLAIM_PAUSE_SECONDS','STALE_SECONDS','RETRY_DELAY_1','RETRY_DELAY_2'];
const previous=Object.fromEntries(configKeys.map(k=>[k,process.env[k]]));
try{
  await ready();
  await dc('-f','compose.yaml','-f','compose.faults.yaml','up','-d','--no-deps','gitea');await giteaReady();
  // W4: real target down, durable retry, n8n restart between attempts.
  await stopTarget();
  const w4=await submit('W4 target unavailable and worker restart');
  const scheduled=await until(async()=>{const r=await snapshot(w4);return r.attempt_history[0]?.finished_at&&r;},'W4 first safe retry',20);
  assert.equal(scheduled.request.state,'queued',scheduled.request.last_reason);
  assert.equal(scheduled.attempt_history[0].outcome,'safe_before_send');assert.equal(scheduled.attempt_history[0].retry_delay_seconds,5);
  record('W4 persisted safe retry',{snapshot:scheduled});
  await dc('restart','n8n');await startTarget();await Promise.all([ready(),giteaReady()]);
  const w4done=await state(w4,'done');assert.ok(w4done.request.attempts>=2&&w4done.request.attempts<=3);await assertCount(w4,1);
  record('W4 PASS',{snapshot:w4done,issue_count:1,restarted_worker:true});
  // W5: fault injector forwards to REAL Gitea, then drops successful response.
  await dc('--profile','faults','up','-d','fault-proxy');
  await configure({url:'http://fault-proxy:3000/api/v1/repos/demo/service-requests/issues'});
  const w5=await submit('W5 successful POST response lost');const w5review=await state(w5,'needs_review');
  assert.equal(w5review.request.attempts,1);assert.equal(w5review.attempt_history[0].outcome,'uncertain');
  const [created]=await assertCount(w5,1);await sleep(7000);await assertCount(w5,1);
  const stats=JSON.parse(await dc('exec','-T','fault-proxy','node','-e',"fetch('http://localhost:3000/stats').then(r=>r.text()).then(console.log)"));
  assert.deepEqual(stats,{forwarded:1,successful:1,dropped:1});
  const badMarker=await reject(['attach',w5,'--issue','1','--revision',String(w5review.request.revision),'--reason','Wrong marker must fail'],/marker mismatch/);
  const closed=await fetch(gitea+'/api/v1/repos/demo/service-requests/issues/'+created.number,{method:'PATCH',headers:{Authorization:'token '+fs.readFileSync('.local/gitea-token','utf8').trim(),'Content-Type':'application/json'},body:JSON.stringify({state:'closed'})});assert.ok(closed.ok);
  const closedRejected=await reject(['requeue',w5,'--revision',String(w5review.request.revision),'--reason','Closed issue must block recreation','--confirmed-absent'],/Existing open or closed issue/);
  const contenders=await Promise.all([1,2].map(i=>childOperator(['attach',w5,'--issue',String(created.number),'--revision',String(w5review.request.revision),'--reason','Verified closed issue; concurrent operator '+i])));
  assert.equal(contenders.filter(x=>x.ok).length,1);assert.match(contenders.find(x=>!x.ok).error,/state_or_revision_conflict/);
  const w5done=await state(w5,'done');assert.equal(w5done.operator_history.length,1);await assertCount(w5,1);
  record('W5 PASS',{proxy:stats,quarantined:w5review,verified_issue_number:created.number,bad_marker_rejected:badMarker,closed_issue_requeue_rejected:closedRejected,concurrent_operators:contenders,snapshot:w5done,issue_count:1});
  // W6a: three CONFIRMED pre-send refusals exhaust the automatic series.
  await configure();await stopTarget();
  const w6=await submit('W6 three pre-send refusals');const exhausted=await state(w6,'needs_review');
  assert.equal(exhausted.request.attempts,3);assert.equal(exhausted.attempt_history.length,3);
  assert.ok(exhausted.attempt_history.every(a=>a.outcome==='safe_before_send'));
  assert.deepEqual(exhausted.attempt_history.map(a=>a.retry_delay_seconds),[5,20,null]);
  for(let i=1;i<3;i++){const gap=Date.parse(exhausted.attempt_history[i].claimed_at)-Date.parse(exhausted.attempt_history[i-1].finished_at);assert.ok(gap>=exhausted.attempt_history[i-1].retry_delay_seconds*1000-50);}
  await sleep(5000);assert.equal((await snapshot(w6)).request.attempts,3);
  await startTarget();await giteaReady();await assertCount(w6,0);
  await operate(['requeue',w6,'--revision',String(exhausted.request.revision),'--reason','Checked all open and closed issues; Gitea restored','--confirmed-absent']);
  const recovered=await state(w6,'done');assert.equal(recovered.request.series,2);assert.equal(recovered.request.attempts,1);await assertCount(w6,1);
  record('W6 exhausted retries and manual recovery PASS',{exhausted,recovered,issue_count:1});
  // W6b: kill actual n8n AFTER durable claim; restart quarantines expired lease.
  await configure({pause:30,stale:8});const lost=await submit('W6 worker killed after claim');
  const claimed=await state(lost,'sending');assert.equal(claimed.request.attempts,1);
  await dc('kill','-s','SIGKILL','n8n');
  await configure({stale:8});const stale=await state(lost,'needs_review');
  assert.equal(stale.request.attempts,1);assert.equal(stale.attempt_history[0].outcome,'uncertain');await assertCount(lost,0);
  await operate(['requeue',lost,'--revision',String(stale.request.revision),'--reason','No issue in open or closed list after worker interruption; target healthy','--confirmed-absent']);
  const repaired=await state(lost,'done');assert.equal(repaired.request.series,2);await assertCount(lost,1);
  const remaining=Date.parse(claimed.request.claimed_at)+33000-Date.now();if(remaining>0)await sleep(remaining);
  await assertCount(lost,1);
  const sql=`SELECT finish_attempt('${lost}','${claimed.request.attempt_id}'::uuid,'uncertain','Late old worker result') AS result;`;
  const late=JSON.parse(execFileSync('docker',['compose','exec','-T','postgres','psql','-U','postgres','-d','journal','-At','-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8'}).trim());
  assert.equal(late.applied,false);assert.equal(late.error,'stale_attempt');assert.equal((await snapshot(lost)).request.state,'done');
  // A late resumed Wait also passes the current-attempt guard before any POST.
  record('W6 stale sending and manual recovery PASS',{claimed,quarantined:stale,recovered:repaired,late_result:late,issue_count_after_old_wait:1});
  report.result='PASS';
}catch(error){report.result='FAIL';record('FAIL',{error:error.message});process.exitCode=1;}
finally{
  for(const k of configKeys){if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k];}
  await dc('up','-d','--no-deps','--force-recreate','gitea');await giteaReady();await dc('up','-d','--no-deps','--force-recreate','n8n');await ready();
  await dc('--profile','faults','stop','fault-proxy');report.finished_at=new Date().toISOString();
  fs.writeFileSync('evidence/reliability.json',JSON.stringify(report,null,2)+'\n');console.log('Restored direct Gitea delivery and default configuration. Result:',report.result);
}
