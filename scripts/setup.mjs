import fs from 'node:fs';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const secret=()=>crypto.randomBytes(24).toString('hex');
fs.mkdirSync('.local',{recursive:true});
if(!fs.existsSync('.env'))fs.writeFileSync('.env',['DB_PASSWORD','N8N_DB_PASSWORD','GITEA_DB_PASSWORD','JOURNAL_DB_PASSWORD','N8N_ENCRYPTION_KEY','PARTNER_KEY','GITEA_ADMIN_PASSWORD'].map(k=>`${k}=${secret()}`).join('\n')+'\n');
if(!/^OPERATOR_DB_PASSWORD=/m.test(fs.readFileSync('.env','utf8')))fs.appendFileSync('.env','\nOPERATOR_DB_PASSWORD='+secret()+'\n');
const env=Object.fromEntries(fs.readFileSync('.env','utf8').trim().split(/\r?\n/).filter(s=>s&&!s.startsWith('#')).map(s=>{const i=s.indexOf('=');return [s.slice(0,i),s.slice(i+1)];}));
for(const name of ['DB_PASSWORD','N8N_DB_PASSWORD','GITEA_DB_PASSWORD','JOURNAL_DB_PASSWORD','N8N_ENCRYPTION_KEY','PARTNER_KEY','GITEA_ADMIN_PASSWORD','OPERATOR_DB_PASSWORD']){
  if(!/^[a-f0-9]{48}$/.test(env[name]||''))throw Error('Missing or invalid generated secret: '+name+'; expected 48 hexadecimal characters. Restore .env or reset only this demo stack.');
}
const docker=(args,quiet=false)=>{try{return execFileSync('docker',['compose',...args],{stdio:quiet?['ignore','pipe','pipe']:'inherit',encoding:'utf8'});}catch(error){if(quiet)throw Error('Setup command failed; details withheld to protect credentials. Check the demo account and .env consistency.');throw error;}};
async function wait(url){for(let i=0;i<120;i++){try{if((await fetch(url)).ok)return;}catch{} await new Promise(r=>setTimeout(r,1000));}throw Error('Service not ready: '+url);}
const gitea=`http://localhost:${env.GITEA_PORT||5612}`;
const n8n=`http://localhost:${env.N8N_PORT||5611}`;
docker(['up','-d']);
await Promise.all([wait(gitea+'/api/v1/version'),wait(n8n+'/healthz/readiness')]);
// Import and schema maintenance happen with the delivery scheduler stopped.
docker(['stop','n8n']);
const operatorPassword=env.OPERATOR_DB_PASSWORD;
if(!/^[a-f0-9]{48}$/.test(operatorPassword))throw Error('Operator password must be generated hexadecimal');
execFileSync('docker',['compose','exec','-T','postgres','psql','-U','postgres','-d','journal','-v','ON_ERROR_STOP=1'],{input:`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='intake_operator') THEN CREATE ROLE intake_operator LOGIN; END IF; END $$; ALTER ROLE intake_operator PASSWORD '${operatorPassword}';\n`+fs.readFileSync('db/reliability.sql','utf8'),stdio:['pipe','pipe','pipe']});
const basic='Basic '+Buffer.from('demo:'+env.GITEA_ADMIN_PASSWORD).toString('base64');
async function api(path,method='GET',body){const r=await fetch(gitea+'/api/v1'+path,{method,headers:{Authorization:basic,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});if(!r.ok)throw Error(`Gitea ${method} ${path}: ${r.status}`);return r.json();}
let userExists=false;try{await api('/user');userExists=true;}catch{}
if(!userExists)docker(['exec','-T','--user','git','gitea','gitea','admin','user','create','--username','demo','--password',env.GITEA_ADMIN_PASSWORD,'--email','demo@example.invalid','--must-change-password=false'],true);
let repo;try{repo=await api('/repos/demo/service-requests');}catch{repo=await api('/user/repos','POST',{name:'service-requests',private:false,auto_init:true,description:'Synthetic service intake demo'});}
// This dedicated account owns only the demonstration repository.
let token;
if(fs.existsSync('.local/gitea-token'))token=fs.readFileSync('.local/gitea-token','utf8').trim();
else{const t=await api('/users/demo/tokens','POST',{name:'n8n-service-requests',scopes:['write:issue']});token=t.sha1;fs.writeFileSync('.local/gitea-token',token);}
if(!fs.existsSync('.local/operator-token')){const t=await api('/users/demo/tokens','POST',{name:'operator-issue-verification',scopes:['read:issue']});fs.writeFileSync('.local/operator-token',t.sha1);}
const credentials=[{id:'journal-local',name:'Journal PostgreSQL',type:'postgres',data:{host:'postgres',database:'journal',user:'journal',password:env.JOURNAL_DB_PASSWORD,port:5432,ssl:'disable'}},{id:'gitea-local',name:'Gitea demo issue token',type:'httpHeaderAuth',data:{name:'Authorization',value:'token '+token}}];
fs.writeFileSync('.local/credentials.json',JSON.stringify(credentials));
// Direct Issues API smoke test is separate from the workflow's W1 issue.
if(!fs.existsSync('.local/api-smoke.json')){
const issue=await api('/repos/demo/service-requests/issues','POST',{title:'[API-SMOKE] Direct Issues API verification',body:'Synthetic setup check; not a partner request.'});
await api('/repos/demo/service-requests/issues/'+issue.number,'PATCH',{state:'closed'});
fs.writeFileSync('.local/api-smoke.json',JSON.stringify({number:issue.number,url:issue.html_url},null,2));
}
docker(['run','--rm','--no-deps','n8n','import:credentials','--input=/bootstrap/credentials.json']);
docker(['run','--rm','--no-deps','n8n','import:workflow','--separate','--input=/workflows']);
docker(['run','--rm','--no-deps','n8n','publish:workflow','--id=intake-local']);
docker(['run','--rm','--no-deps','n8n','publish:workflow','--id=delivery-local']);
docker(['up','-d','n8n']);
await wait(n8n+'/healthz/readiness');
for(let i=0;i<30;i++){
  const r=await fetch(n8n+'/webhook/request-status?request_id=REQ-1042');
  if(r.status===401)break;
  if(i===29)throw Error('Production status webhook did not become ready');
  await new Promise(r=>setTimeout(r,1000));
}
console.log(`Ready: n8n ${n8n}, Gitea ${repo.html_url}. Secrets are in ignored local files.`);
