import fs from 'node:fs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const classify=new Function('$json',fs.readFileSync('scripts/classify-failure.code.js','utf8'));
const cases=[
  ['connection refused',{error:{code:'ECONNREFUSED'}},'safe_before_send'],
  ['DNS not found',{error:{cause:{code:'ENOTFOUND'}}},'safe_before_send'],
  ['temporary DNS failure',{error:{code:'EAI_AGAIN'}},'safe_before_send'],
  ['timeout',{error:{code:'ECONNABORTED'}},'uncertain'],
  ['reset after send',{error:{code:'ECONNRESET'}},'uncertain'],
  ['contradictory transport codes',{error:{code:'ECONNRESET',cause:{code:'ECONNREFUSED'}}},'uncertain'],
  ['unstructured text mentioning refusal',{error:'ECONNREFUSED'},'uncertain'],
  ['5xx response with untrusted code in body',{statusCode:500,body:{error:{code:'ECONNREFUSED'}}},'uncertain'],
  ['authorization rejected',{statusCode:401},'rejected'],
  ['configuration rejected',{statusCode:404},'rejected'],
];
const classifications=cases.map(([name,input,outcome])=>{const actual=classify(input)[0].json.outcome;assert.equal(actual,outcome);return {name,outcome:actual};});
const denied=[];
const workflow=JSON.parse(fs.readFileSync('workflows/intake.json','utf8'));
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
const emptyKeyChecks=[];
for(const name of ['Validate partner and body','Validate status access']){
  const source=workflow.nodes.find(n=>n.name===name).parameters.jsCode;
  const result=await new AsyncFunction('$json','$env',source)({headers:{'x-partner-key':''},query:{request_id:'REQ-1'}},{PARTNER_KEY:''});
  assert.equal(result[0].json.code,401);emptyKeyChecks.push({name,status:401});
}
const fixtureId='REQ-'+String(Date.now()).slice(-12);
const casSql=`BEGIN; INSERT INTO requests(request_id,subject,details,priority,state) VALUES('${fixtureId}','Review CAS fixture','Synthetic rollback-only fixture','normal','needs_review'); SET LOCAL ROLE intake_operator; SELECT operator_decide('${fixtureId}',NULL,'requeue','Null revision must not bypass CAS'); ROLLBACK;`;
const nullRevision=JSON.parse(execFileSync('docker',['compose','exec','-T','postgres','psql','-U','postgres','-d','journal','-qAt','-v','ON_ERROR_STOP=1'],{input:casSql,encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim());
assert.equal(nullRevision.applied,false);assert.equal(nullRevision.error,'state_or_revision_conflict');
for(const sql of ['SELECT * FROM requests LIMIT 1;','SELECT * FROM claim_request();']){
  let rejected=false;
  try{execFileSync('docker',['compose','exec','-T','postgres','sh','-c',
    'PGPASSWORD="$OPERATOR_DB_PASSWORD" psql -h 127.0.0.1 -U intake_operator -d journal -At -v ON_ERROR_STOP=1'],
    {input:sql,encoding:'utf8',stdio:['pipe','pipe','pipe']});}
  catch(error){rejected=/permission denied/.test(error.stderr||'');}
  assert.ok(rejected,'Operator must not bypass decision functions: '+sql);denied.push({sql,rejected});
}
const restored=JSON.parse(execFileSync('docker',['compose','exec','-T','n8n','node','-e',
  "console.log(JSON.stringify(Object.fromEntries(['DELIVERY_URL','RETRY_DELAY_1','RETRY_DELAY_2','STALE_SECONDS','CLAIM_PAUSE_SECONDS'].map(k=>[k,process.env[k]]))))"],{encoding:'utf8'}));
assert.deepEqual(restored,{DELIVERY_URL:'http://gitea:3000/api/v1/repos/demo/service-requests/issues',RETRY_DELAY_1:'5',RETRY_DELAY_2:'20',STALE_SECONDS:'60',CLAIM_PAUSE_SECONDS:'0'});
const binaryMode=execFileSync('docker',['compose','exec','-T','n8n','node','-e',"process.stdout.write(process.env.N8N_DEFAULT_BINARY_DATA_MODE||'')"],{encoding:'utf8'}).trim();
assert.equal(binaryMode,'default','Request bodies must use inline binary storage to avoid shared temporary-file deletion');
const result={result:'PASS',date:new Date().toISOString(),classifications,empty_key_checks:emptyKeyChecks,null_revision_check:nullRevision,operator_permissions:denied,restored_configuration:restored};
fs.writeFileSync('evidence/boundaries.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
