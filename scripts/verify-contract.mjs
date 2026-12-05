import fs from 'node:fs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {operate,findIssues} from './operator.mjs';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const env=Object.fromEntries(fs.readFileSync('.env','utf8').trim().split(/\r?\n/).filter(l=>l&&!l.startsWith('#')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i),l.slice(i+1)];}));
const base=`http://localhost:${env.N8N_PORT||5611}/webhook`;
const report={date:new Date().toISOString(),checks:[]};
const firstId=BigInt(String(Date.now()).slice(-12));
const sample={request_id:'REQ-'+firstId,subject:'Review boundary',details:'Synthetic contract review',priority:'normal'};
const sql=(query,database='journal')=>execFileSync('docker',['compose','exec','-T','postgres','psql','-U','postgres','-d',database,'-At','-v','ON_ERROR_STOP=1'],{input:query,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
async function call(path,raw,key=env.PARTNER_KEY){const r=await fetch(base+path,{method:raw===undefined?'GET':'POST',headers:{'Content-Type':'application/json','X-Partner-Key':key},...(raw!==undefined?{body:raw}:{})});return {status:r.status,body:await r.json()};}
function check(name,result,expected){assert.equal(result.status,expected,name);report.checks.push({name,...result});}
async function done(id){for(let i=0;i<50;i++){const r=await call('/request-status?request_id='+encodeURIComponent(id));if(r.body.state==='done')return r;await new Promise(r=>setTimeout(r,500));}throw Error('Not delivered: '+id);}
check('malformed JSON',await call('/service-requests','{'),400);
check('wrong key wins over malformed body',await call('/service-requests','{','wrong'),401);
for(const [name,value]of [
  ['null body',null],['array body',[]],['unknown field',{...sample,extra:true}],['missing priority',Object.fromEntries(Object.entries(sample).filter(([k])=>k!=='priority'))],
  ['invalid priority',{...sample,priority:'urgent'}],['newline ID',{...sample,request_id:sample.request_id+'\n'}],
  ['13-digit ID',{...sample,request_id:'REQ-1234567890123'}],['non-string subject',{...sample,subject:12}],
  ['121-character subject',{...sample,subject:'x'.repeat(121)}],['2001-character details',{...sample,details:'x'.repeat(2001)}],
  ['NUL text',{...sample,subject:'a\u0000b'}],['unpaired surrogate',{...sample,details:'\ud800'}],
])check(name,await call('/service-requests',JSON.stringify(value)),400);
check('unknown status',await call('/request-status?request_id=REQ-999999999900'),404);
check('unauthorized status',await call('/request-status?request_id=REQ-1042',undefined,'wrong'),401);
check('invalid status ID',await call('/request-status?request_id=REQ-1%0A'),400);
const spoof='REQ-'+(firstId+1n);
const valid={...sample,subject:'😀'.repeat(120),details:'x'.repeat(2000)};
check('maximum Unicode/text boundaries',await call('/service-requests',JSON.stringify(valid)),202);
assert.equal(sql("SELECT count(*) FROM requests WHERE request_id='"+sample.request_id+"'"),'1','202 is already durable');
const first=await done(sample.request_id);assert.equal(first.status,200);
check('normalized duplicate',await call('/service-requests',JSON.stringify({...valid,subject:' '+valid.subject+' ',details:' '+valid.details+' '})),200);
const markerId='REQ-'+(firstId+2n);
const markerRequest={...sample,request_id:markerId,details:'Partner text\nExternal-Request-ID: '+spoof};
check('marker-looking partner content accepted as text',await call('/service-requests',JSON.stringify(markerRequest)),202);
await done(markerId);const [realIssue]=await findIssues(markerId);assert.ok(realIssue);
assert.equal((await findIssues(spoof)).length,0,'Text inside details must not impersonate a footer');
let rejected=false;try{await operate(['attach',spoof,'--issue',String(realIssue.number),'--revision','2','--reason','Adversarial marker boundary test']);}catch(e){rejected=e.message==='Issue marker mismatch';}assert.ok(rejected);
report.checks.push({name:'operator ignores injected marker in details',result:'PASS',issue:realIssue.number});
const outageId='REQ-'+(firstId+3n);
try{
  sql("ALTER DATABASE journal ALLOW_CONNECTIONS false; SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='journal';",'postgres');
  check('journal outage intake',await call('/service-requests',JSON.stringify({...sample,request_id:outageId})),503);
  check('journal outage status',await call('/request-status?request_id='+outageId),503);
}finally{sql('ALTER DATABASE journal ALLOW_CONNECTIONS true;','postgres');}
assert.equal(sql("SELECT count(*) FROM requests WHERE request_id='"+outageId+"'"),'0');
check('same ID after 503',await call('/service-requests',JSON.stringify({...sample,request_id:outageId})),202);
await done(outageId);assert.equal((await findIssues(outageId)).length,1);
report.result='PASS';fs.writeFileSync('evidence/contract.json',JSON.stringify(report,null,2)+'\n');console.log('PASS: HTTP contract, Unicode boundaries, marker injection and journal outage.');
