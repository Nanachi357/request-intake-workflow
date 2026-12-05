import fs from 'node:fs';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {operate,findIssues} from './operator.mjs';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const exec=promisify(execFile),sleep=ms=>new Promise(r=>setTimeout(r,ms));
const env=Object.fromEntries(fs.readFileSync('.env','utf8').trim().split(/\r?\n/).filter(l=>l&&!l.startsWith('#')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i),l.slice(i+1)];}));
const base=`http://localhost:${env.N8N_PORT||5611}`;
const dc=async(...args)=>(await exec('docker',['compose',...args],{maxBuffer:4*1024*1024})).stdout;
async function until(fn,label){for(let i=0;i<180;i++){const value=await fn();if(value)return value;await sleep(500);}throw Error('Timeout: '+label);}
async function ready(){await until(async()=>{try{return (await fetch(base+'/healthz/readiness')).ok&&(await fetch(base+'/webhook/request-status?request_id=REQ-1042')).status===401;}catch{return false;}},'production webhook');}
async function partner(path,body){const r=await fetch(base+'/webhook/'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','X-Partner-Key':env.PARTNER_KEY},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,body:await r.json()};}
async function snapshot(id){const [row]=await operate(['show',id]);return row;}
async function waitState(id,state){return until(async()=>{const row=await snapshot(id);return row?.request.state===state&&row;},state);}
const sessionPath='.local/demo-session.json';
const command=process.argv[2];
if(!['success','uncertain','recover'].includes(command))throw Error('Usage: node scripts/demo.mjs success | uncertain | recover');
let session;
if(command==='success'){
  if(fs.existsSync(sessionPath)){const previous=JSON.parse(fs.readFileSync(sessionPath,'utf8'));if(previous.uncertain_id&&!previous.recovered)throw Error('Recover the previous demo request first');}
  const run=new Date().toISOString().replaceAll(/[-:.]/g,'');
  session={run,directory:'evidence/demo/'+run,success_id:'REQ-'+String(Date.now()).slice(-12)};
  fs.mkdirSync(session.directory,{recursive:true});
}else{session=JSON.parse(fs.readFileSync(sessionPath,'utf8'));}
const save=(name,data)=>fs.writeFileSync(session.directory+'/'+name+'.json',JSON.stringify(data,null,2)+'\n');
const persist=()=>{
  save('session',session);fs.writeFileSync(sessionPath,JSON.stringify(session,null,2));
  fs.mkdirSync('evidence/demo',{recursive:true});fs.writeFileSync('evidence/demo/latest.json',JSON.stringify(session,null,2)+'\n');
};
const note=(event,data)=>{const entry={at:new Date().toISOString(),event,...data};fs.appendFileSync(session.directory+'/transcript.jsonl',JSON.stringify(entry)+'\n');console.log(event,JSON.stringify(data));};
await ready();const started=performance.now();
if(command==='success'){
  const request={request_id:session.success_id,subject:'Replace barcode scanner',details:'Scanner at desk 3 no longer reads labels.',priority:'high'};
  save('success-request',request);note('partner.submit',{request});
  const accepted=await partner('service-requests',request);assert.equal(accepted.status,202);note('partner.accepted',accepted);
  const delivered=await waitState(request.request_id,'done');
  const repeated=await partner('service-requests',request);assert.equal(repeated.status,200);assert.equal(repeated.body.issue_url,delivered.request.issue_url);
  const issues=await findIssues(request.request_id);assert.equal(issues.length,1);
  note('partner.identical_repeat',repeated);note('delivery.done',{request_id:request.request_id,issue_url:delivered.request.issue_url,issue_count:1});
  const result={captured_at:new Date().toISOString(),request,accepted,repeated,journal:delivered,issue_count:1,elapsed_seconds:Number(((performance.now()-started)/1000).toFixed(2))};
  save('success',result);session.success_url=delivered.request.issue_url;
}else if(command==='uncertain'){
  if(session.uncertain_id)throw Error('Uncertain phase already captured; run recover');
  session.uncertain_id='REQ-'+String(BigInt(session.success_id.slice(4))+1n);
  // Persist BEFORE any possible external POST, including across Ctrl+C or a failed capture.
  persist();
  const request={request_id:session.uncertain_id,subject:'Replace label printer',details:'Printer at desk 4 stops halfway through a label.',priority:'normal'};
  save('uncertain-request',request);
  const previousDelivery=process.env.DELIVERY_URL;
  try{
    await dc('--profile','faults','up','-d','--force-recreate','fault-proxy');
    process.env.DELIVERY_URL='http://fault-proxy:3000/api/v1/repos/demo/service-requests/issues';
    await dc('up','-d','--no-deps','--force-recreate','n8n');await ready();
    const accepted=await partner('service-requests',request);assert.equal(accepted.status,202);note('partner.accepted_uncertain',{request,...accepted});
    const review=await waitState(request.request_id,'needs_review');assert.equal(review.request.attempts,1);
    const issues=await findIssues(request.request_id);assert.equal(issues.length,1);session.uncertain_url=issues[0].html_url;session.uncertain_issue=issues[0].number;
    persist();
    await sleep(6500);assert.equal((await findIssues(request.request_id)).length,1);
    const proxy=JSON.parse(await dc('exec','-T','fault-proxy','node','-e',"fetch('http://localhost:3000/stats').then(r=>r.text()).then(console.log)"));assert.deepEqual(proxy,{forwarded:1,successful:1,dropped:1});
    save('uncertain',{captured_at:new Date().toISOString(),request,accepted,journal:review,gitea_issue:{number:issues[0].number,url:issues[0].html_url,title:issues[0].title,body:issues[0].body},issue_count:1,proxy});
    note('delivery.needs_review',{request_id:request.request_id,state:review.request.state,attempts:1,issue_url:session.uncertain_url,issue_count:1,proxy});
  }finally{
    if(previousDelivery===undefined)delete process.env.DELIVERY_URL;else process.env.DELIVERY_URL=previousDelivery;
    await dc('up','-d','--no-deps','--force-recreate','n8n');await ready();await dc('--profile','faults','stop','fault-proxy');
    note('configuration.restored',{delivery:'original Compose configuration'});
  }
}else{
  if(!session.uncertain_id||session.recovered)throw Error('Run uncertain first; recovery can be captured only once');
  const before=await snapshot(session.uncertain_id);assert.equal(before.request.state,'needs_review');
  // A capture may have been interrupted before the issue number was saved.
  const existing=await findIssues(session.uncertain_id);assert.equal(existing.length,1,'Exactly one verified issue is required for recovery');
  session.uncertain_issue=existing[0].number;session.uncertain_url=existing[0].html_url;
  const decision=await operate(['attach',session.uncertain_id,'--issue',String(session.uncertain_issue),'--revision',String(before.request.revision),'--reason','Portfolio demo: verified exact external marker and target repository; attach existing issue']);
  const after=await snapshot(session.uncertain_id);assert.equal(after.request.state,'done');assert.equal((await findIssues(session.uncertain_id)).length,1);
  save('recovered',{captured_at:new Date().toISOString(),before,decision,after,issue_count:1});session.recovered=true;
  note('operator.attach',{request_id:session.uncertain_id,decision,state:after.request.state,issue_url:after.request.issue_url,issue_count:1});
}
persist();
console.log('Evidence:',session.directory);
