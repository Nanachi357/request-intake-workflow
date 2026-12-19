import fs from 'node:fs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const env=Object.fromEntries(fs.readFileSync('.env','utf8').trim().split(/\r?\n/).filter(l=>l&&!l.startsWith('#')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i),l.slice(i+1)];}));
const n8n=`http://localhost:${env.N8N_PORT||5611}/webhook`;
const gitea=`http://localhost:${env.GITEA_PORT||5612}`;
const sample=JSON.parse(fs.readFileSync('fixtures/request.json','utf8'));
const id=process.argv.includes('--canonical')?sample.request_id:'REQ-'+String(Date.now()).slice(-12);
const request={...sample,request_id:id};
fs.mkdirSync('.local',{recursive:true});fs.writeFileSync('.local/verification-request.json',JSON.stringify(request,null,2));
const evidence={date:new Date().toISOString(),request,checks:[]};
async function call(path,body,key=env.PARTNER_KEY){const r=await fetch(n8n+path,{method:body?'POST':'GET',headers:{'X-Partner-Key':key,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const text=await r.text();try{return {status:r.status,body:JSON.parse(text)};}catch{throw Error(`Non-JSON response: ${r.status} ${text}`);}}
function check(name,data){evidence.checks.push({name,...data});console.log(name,JSON.stringify(data));}
const first=await call('/service-requests',request);assert.equal(first.status,202);assert.equal(first.body.state,'queued');check('W1 accepted after commit',first);
let delivered;
for(let i=0;i<40;i++){delivered=await call('/request-status?request_id='+id);if(delivered.body.state==='done')break;await new Promise(r=>setTimeout(r,1000));}
assert.equal(delivered.body.state,'done');check('W1 delivered',delivered);
// Fetch the API by known repository and issue number, rather than scraping HTML.
const number=Number(delivered.body.issue_url.split('/').at(-1));
const issue=await (await fetch(gitea+'/api/v1/repos/demo/service-requests/issues/'+number)).json();
assert.equal(issue.title,`[${id}] ${sample.subject}`);assert.equal(issue.body,`Priority: high\n\n${sample.details}\n\nExternal-Request-ID: ${id}`);
check('W1 real Gitea issue',{number:issue.number,url:issue.html_url,title:issue.title,body:issue.body});
const repeatStarted=new Date().toISOString();
const repeatResults=await Promise.allSettled(Array.from({length:10},()=>call('/service-requests',{priority:'high',details:'  '+sample.details+'  ',subject:' '+sample.subject+' ',request_id:id})));
const repeats=repeatResults.map(r=>r.status==='fulfilled'?r.value:{status:0,body:{error:'transport_or_non_json'}});
const repeatJournal=JSON.parse(execFileSync('docker',['compose','exec','-T','postgres','psql','-U','postgres','-d','journal','-Atc',`SELECT row_to_json(r) FROM requests r WHERE request_id='${id}'`],{encoding:'utf8'}).trim());
const matchingIssues=[];
for(let page=1;;page++){
  const response=await fetch(gitea+`/api/v1/repos/demo/service-requests/issues?state=all&limit=50&page=${page}`);assert.equal(response.status,200);
  const rows=await response.json();assert.ok(Array.isArray(rows));matchingIssues.push(...rows.filter(i=>i.body?.split('\n').includes('External-Request-ID: '+id)).map(i=>({number:i.number,url:i.html_url})));if(rows.length<50)break;
}
const observation={started_at:repeatStarted,finished_at:new Date().toISOString(),request_id:id,accepted:first,delivered,expected_issue:{number:issue.number,url:issue.html_url},responses:repeats,journal:repeatJournal,matching_issues:matchingIssues};
fs.writeFileSync('.local/repeat-observation.json',JSON.stringify(observation,null,2)+'\n');
check('W2 concurrent repeat observation',observation);
assert.ok(repeats.every(r=>r.status===200&&r.body.issue_url===issue.html_url),'Repeat responses: '+JSON.stringify(repeats.map(r=>({status:r.status,state:r.body.state,error:r.body.error,same_issue:r.body.issue_url===issue.html_url}))));
assert.ok(repeats.every(r=>r.body.state==='done'&&r.body.request_id===id));
assert.equal(delivered.status,200);assert.equal(delivered.body.issue_url,issue.html_url);
assert.equal(repeatJournal.state,'done');assert.equal(repeatJournal.issue_number,issue.number);assert.equal(repeatJournal.issue_url,issue.html_url);
assert.equal(repeatJournal.attempts,1);
assert.deepEqual(matchingIssues,[{number:issue.number,url:issue.html_url}]);
const conflict=await call('/service-requests',{...request,details:'Changed description'});assert.equal(conflict.status,409);
check('W2 ten concurrent normalized repeats and conflict',{repeatStatuses:repeats.map(r=>r.status),conflict});
const raceId='REQ-'+String(BigInt(id.slice(4))+1n);
const raceResults=await Promise.allSettled(Array.from({length:10},()=>call('/service-requests',{...request,request_id:raceId})));
const racing=raceResults.map(r=>r.status==='fulfilled'?r.value:{status:0,body:{error:'transport_or_non_json'}});
const raceObservation={request_id:raceId,responses:racing};
fs.writeFileSync('.local/race-observation.json',JSON.stringify(raceObservation,null,2)+'\n');check('W2 concurrent first intake observation',raceObservation);
assert.equal(racing.filter(r=>r.status===202).length,1);assert.equal(racing.filter(r=>r.status===200).length,9);
let raced;
for(let i=0;i<40;i++){raced=await call('/request-status?request_id='+raceId);if(raced.body.state==='done')break;await new Promise(r=>setTimeout(r,1000));}
assert.equal(raced.body.state,'done');
const raceRows=execFileSync('docker',['compose','exec','-T','postgres','psql','-U','postgres','-d','journal','-Atc',`SELECT count(*) FROM requests WHERE request_id='${raceId}'`],{encoding:'utf8'}).trim();assert.equal(raceRows,'1');
const raceJournal=JSON.parse(execFileSync('docker',['compose','exec','-T','postgres','psql','-U','postgres','-d','journal','-Atc',`SELECT row_to_json(r) FROM requests r WHERE request_id='${raceId}'`],{encoding:'utf8'}).trim());assert.equal(raceJournal.attempts,1);assert.equal(raceJournal.state,'done');assert.equal(raceJournal.issue_url,raced.body.issue_url);
const raceIssue=await(await fetch(gitea+'/api/v1/repos/demo/service-requests/issues/'+raceJournal.issue_number)).json();assert.equal(raceIssue.html_url,raceJournal.issue_url);
fs.writeFileSync('.local/race-journal.json',JSON.stringify(raceJournal,null,2));
check('W2 concurrent first intake',{request_id:raceId,statuses:racing.map(r=>r.status),journalRows:Number(raceRows),result:raced.body});
const before=execFileSync('docker',['compose','exec','-T','postgres','psql','-U','postgres','-d','journal','-Atc','SELECT count(*) FROM requests'],{encoding:'utf8'}).trim();
const issuesBefore=await (await fetch(gitea+'/api/v1/repos/demo/service-requests/issues?state=all&limit=50')).json();
const badKey=await call('/service-requests',{...request,request_id:'REQ-999999999991'},'wrong-key');assert.equal(badKey.status,401);
const badSubject=await call('/service-requests',{...request,request_id:'REQ-999999999992',subject:'   '});assert.equal(badSubject.status,400);
const after=execFileSync('docker',['compose','exec','-T','postgres','psql','-U','postgres','-d','journal','-Atc','SELECT count(*) FROM requests'],{encoding:'utf8'}).trim();assert.equal(after,before);
const issues=await (await fetch(gitea+'/api/v1/repos/demo/service-requests/issues?state=all&limit=50')).json();
assert.equal(issues.length,issuesBefore.length);
assert.equal(issues.filter(i=>i.body?.split('\n').includes('External-Request-ID: '+id)).length,1);
assert.equal(issues.filter(i=>i.body?.split('\n').includes('External-Request-ID: '+raceId)).length,1);
check('W3 invalid inputs leave journal and Gitea unchanged',{badKey,badSubject,rowsBefore:Number(before),rowsAfter:Number(after),issuesBefore:issuesBefore.length,issuesAfter:issues.length});
await new Promise(r=>setTimeout(r,6500));
const afterIdle=await (await fetch(gitea+'/api/v1/repos/demo/service-requests/issues?state=all&limit=50')).json();
assert.equal(afterIdle.length,issues.length,'Empty queue must not create issues');
assert.ok(afterIdle.every(i=>i.title==='[API-SMOKE] Direct Issues API verification'||/^\[REQ-[0-9]{1,12}\] /.test(i.title)||i.title==='[MANUAL-BASELINE] Replace barcode scanner'),'No malformed issues allowed');
check('Empty queue is idle',{waitMs:6500,issuesBefore:issues.length,issuesAfter:afterIdle.length});
const rows=execFileSync('docker',['compose','exec','-T','postgres','psql','-U','postgres','-d','journal','-Atc',`SELECT row_to_json(r) FROM requests r WHERE request_id='${id}'`],{encoding:'utf8'}).trim();
evidence.journal=JSON.parse(rows);
fs.mkdirSync('evidence',{recursive:true});fs.writeFileSync('evidence/latest.json',JSON.stringify(evidence,null,2)+'\n');
console.log('PASS. Evidence: evidence/latest.json');
