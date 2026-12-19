import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
fs.mkdirSync('workflows',{recursive:true});
let seq=0;
const node=(name,type,parameters,extra={})=>({id:String(++seq),name,type:'n8n-nodes-base.'+type,typeVersion:1,position:[seq*160,240],parameters,...extra});
const code=(name,jsCode)=>node(name,'code',{jsCode},{typeVersion:2});
const pg=(name,query,options={})=>node(name,'postgres',{operation:'executeQuery',query,options},{typeVersion:2.6,credentials:{postgres:{id:'journal-local',name:'Journal PostgreSQL'}}});
const respond=()=>node('Respond','respondToWebhook',{respondWith:'json',responseBody:'={{ $json.body }}',options:{responseCode:'={{ $json.code }}'}});
const iff=(name,expr)=>node(name,'if',{conditions:{options:{caseSensitive:true,typeValidation:'strict',version:2},conditions:[{id:name,leftValue:expr,rightValue:true,operator:{type:'boolean',operation:'true',singleValue:true}}],combinator:'and'},options:{}},{typeVersion:2.2});
function workflow(id,name,nodes,edges){const connections={};for(const [a,b,out=0]of edges){connections[a]??={main:[]};connections[a].main[out]??=[];connections[a].main[out].push({node:b,type:'main',index:0});}return {id,name,active:false,nodes,connections,settings:{executionOrder:'v1',saveDataErrorExecution:'none',saveDataSuccessExecution:'none',saveManualExecutions:false},versionId:crypto.randomUUID()};}
const validate=code('Validate partner and body',`const x=$json; const fail=(code,error)=>[{json:{code,body:{error}}}];
if(!$env.PARTNER_KEY||x.headers['x-partner-key']!==$env.PARTNER_KEY) return fail(401,'unauthorized');
let b,raw;
const diagnose=(stage,error)=>{const binary=$input.first().binary?.data;const className=error?.constructor?.name;const text=typeof error==='string'?error:(error?.message||'');console.log('INTAKE_BODY_FAILURE',JSON.stringify({stage,binary_present:!!binary,storage:binary?.id?.startsWith('filesystem')?'filesystem':'inline',error_type:typeof error,error_class:typeof className==='string'&&/^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/.test(className)?className:'UnknownError',error_family:/ENOENT|not.*found|does.*not.*exist|cannot find|not.*available/i.test(text)?'missing_file':'other'}));};
try { raw=await this.helpers.getBinaryDataBuffer(0,'data'); }
catch (error) { diagnose('binary_read',error); return fail(400,'invalid_json'); }
try { b=JSON.parse(raw.toString('utf8')); }
catch (error) { diagnose('json_parse',error); return fail(400,'invalid_json'); }
if(!b||Array.isArray(b)||typeof b!=='object'||Object.keys(b).sort().join(',')!=='details,priority,request_id,subject')return fail(400,'invalid_body');
if(typeof b.request_id!=='string'||!/^REQ-[0-9]{1,12}$/.test(b.request_id)||b.request_id.trim()!==b.request_id)return fail(400,'invalid_request_id');
for(const [key,max] of [['subject',120],['details',2000]]){if(typeof b[key]!=='string'||!b[key].isWellFormed()||b[key].includes(String.fromCharCode(0)))return fail(400,'invalid_'+key);b[key]=b[key].trim();if([...b[key]].length<1||[...b[key]].length>max)return fail(400,'invalid_'+key);}
if(!['normal','high'].includes(b.priority))return fail(400,'invalid_priority');
return [{json:{valid:true,...b}}];`);
const admit=pg('Commit intake','SELECT accept_request($1,$2,$3,$4) AS result',{queryReplacement:'={{ [$json.request_id,$json.subject,$json.details,$json.priority] }}'});
admit.onError='continueErrorOutput';
const statusValidate=code('Validate status access',`if(!$env.PARTNER_KEY||$json.headers['x-partner-key']!==$env.PARTNER_KEY)return [{json:{code:401,body:{error:'unauthorized'}}}];const id=$json.query?.request_id;if(typeof id!=='string'||!/^REQ-[0-9]{1,12}$/.test(id)||id.trim()!==id)return [{json:{code:400,body:{error:'invalid_request_id'}}}];return [{json:{valid:true,request_id:id}}];`);
const status=pg('Read status',`SELECT CASE WHEN count(*)=0 THEN jsonb_build_object('code',404,'body',jsonb_build_object('error','not_found')) ELSE jsonb_build_object('code',200,'body',jsonb_build_object('request_id',max(request_id),'state',max(state),'issue_url',max(issue_url))) END AS result FROM requests WHERE request_id=$1`,{queryReplacement:'={{ [$json.request_id] }}'});status.onError='continueErrorOutput';
const intake=workflow('intake-local','Service requests - intake and status',[
node('Partner POST','webhook',{httpMethod:'POST',path:'service-requests',responseMode:'responseNode',options:{binaryData:true,binaryPropertyName:'data'}},{typeVersion:1,webhookId:'partner-post'}),validate,iff('Valid intake?','={{ $json.valid === true }}'),admit,
code('Database response','return [{json:$json.result}];'),code('Journal unavailable',"return [{json:{code:503,body:{error:'journal_unavailable'}}}];"),respond(),
node('Partner status','webhook',{httpMethod:'GET',path:'request-status',responseMode:'responseNode',options:{}},{typeVersion:2,webhookId:'partner-status'}),statusValidate,iff('Valid status?','={{ $json.valid === true }}'),status
],[['Partner POST',validate.name],[validate.name,'Valid intake?'],['Valid intake?',admit.name],['Valid intake?','Respond',1],[admit.name,'Database response'],[admit.name,'Journal unavailable',1],['Database response','Respond'],['Journal unavailable','Respond'],['Partner status',statusValidate.name],[statusValidate.name,'Valid status?'],['Valid status?',status.name],['Valid status?','Respond',1],[status.name,'Database response'],[status.name,'Journal unavailable',1]]);
const claim=pg('Claim one ready request','SELECT * FROM claim_request()');
const http=node('Create Gitea issue','httpRequest',{method:'POST',url:'http://gitea:3000/api/v1/repos/demo/service-requests/issues',authentication:'genericCredentialType',genericAuthType:'httpHeaderAuth',sendBody:true,specifyBody:'json',jsonBody:'={{ {title:"["+$json.request_id+"] "+$json.subject, body:"Priority: "+$json.priority+"\\n\\n"+$json.details+"\\n\\nExternal-Request-ID: "+$json.request_id} }}',options:{timeout:5000,response:{response:{fullResponse:true,neverError:true}}}},{typeVersion:4.2,retryOnFail:false,onError:'continueErrorOutput',credentials:{httpHeaderAuth:{id:'gitea-local',name:'Gitea demo issue token'}}});
const done=pg('Commit issue result',`UPDATE requests SET state='done',issue_number=$1,issue_url=$2,last_reason=NULL,updated_at=now() WHERE request_id=$3 AND state='sending' AND attempt_id=$4::uuid RETURNING request_id,state,issue_url`,{queryReplacement:"={{ [$json.body.number,$json.body.html_url,$('Claim one ready request').item.json.request_id,$('Claim one ready request').item.json.attempt_id] }}"});
http.parameters.url='={{ $env.DELIVERY_URL }}';
done.parameters.query="SELECT finish_attempt($3,$4::uuid,'delivered','Gitea returned 201',$1,$2) AS result";
const classify=code('Classify delivery failure',fs.readFileSync('scripts/classify-failure.code.js','utf8'));
const failureParams="={{ [$('Claim one ready request').item.json.request_id,$('Claim one ready request').item.json.attempt_id,$json.outcome,$json.reason,Number($env.RETRY_DELAY_1),Number($env.RETRY_DELAY_2)] }}";
const finishFailure=name=>pg(name,'SELECT finish_attempt($1,$2::uuid,$3,$4,NULL,NULL,$5::int,$6::int) AS result',{queryReplacement:failureParams});
const retry=finishFailure('Schedule safe retry or exhaust budget');
const review=finishFailure('Quarantine uncertain or rejected delivery');
const lease=pg('Check current sending lease',"SELECT * FROM requests WHERE request_id=$1 AND state='sending' AND attempt_id=$2::uuid AND claimed_at>now()-make_interval(secs=>$3::int)",{queryReplacement:"={{ [$('Claim one ready request').item.json.request_id,$('Claim one ready request').item.json.attempt_id,Number($env.STALE_SECONDS)] }}"});
const worker=workflow('delivery-local','Service requests - delivery',[
node('Every two seconds','scheduleTrigger',{rule:{interval:[{field:'seconds',secondsInterval:2}]}},{typeVersion:1.2}),
pg('Quarantine stale sending','SELECT quarantine_stale($1::int)',{queryReplacement:'={{ [Number($env.STALE_SECONDS)] }}'}),claim,
iff('Claim acquired?','={{ typeof $json.request_id === "string" && typeof $json.attempt_id === "string" && $json.state === "sending" }}'),http,
iff('Test pause enabled?','={{ Number($env.CLAIM_PAUSE_SECONDS) > 0 }}'),
node('Test pause after claim','wait',{resume:'timeInterval',amount:'={{ Number($env.CLAIM_PAUSE_SECONDS) }}',unit:'seconds'},{typeVersion:1.1,webhookId:'claim-pause'}),lease,
iff('Lease still owned?','={{ typeof $json.request_id === "string" && typeof $json.attempt_id === "string" }}'),
iff('Issue created?','={{ $json.statusCode === 201 && Number.isInteger($json.body?.number) && typeof $json.body?.html_url === "string" }}'),done,classify,
iff('Confirmed before send?','={{ $json.outcome === "safe_before_send" }}'),retry,review
],[['Every two seconds','Quarantine stale sending'],['Quarantine stale sending',claim.name],[claim.name,'Claim acquired?'],['Claim acquired?','Test pause enabled?'],['Test pause enabled?','Test pause after claim'],['Test pause enabled?',lease.name,1],['Test pause after claim',lease.name],[lease.name,'Lease still owned?'],['Lease still owned?',http.name],[http.name,'Issue created?'],[http.name,classify.name,1],['Issue created?',done.name],['Issue created?',classify.name,1],[classify.name,'Confirmed before send?'],['Confirmed before send?',retry.name],['Confirmed before send?',review.name,1]]);
const intakeLayout={'Partner POST':[0,0],'Validate partner and body':[240,0],'Valid intake?':[480,0],'Commit intake':[720,0],'Database response':[1000,100],'Journal unavailable':[1000,320],'Respond':[1260,200],'Partner status':[0,600],'Validate status access':[240,600],'Valid status?':[480,600],'Read status':[720,600]};
const deliveryLayout={'Every two seconds':[0,0],'Quarantine stale sending':[240,0],'Claim one ready request':[480,0],'Claim acquired?':[720,0],'Test pause enabled?':[960,0],'Test pause after claim':[1200,-240],'Check current sending lease':[1440,0],'Lease still owned?':[1680,0],'Create Gitea issue':[1920,0],'Issue created?':[2160,0],'Commit issue result':[2400,-240],'Classify delivery failure':[2400,240],'Confirmed before send?':[2640,240],'Schedule safe retry or exhaust budget':[2880,120],'Quarantine uncertain or rejected delivery':[2880,400]};
for(const [file,w,layout]of [['intake',intake,intakeLayout],['delivery',worker,deliveryLayout]]){for(const n of w.nodes)n.position=layout[n.name];fs.writeFileSync(`workflows/${file}.json`,JSON.stringify(w,null,2)+'\n');}
console.log('Built two credential-free workflow exports.');
