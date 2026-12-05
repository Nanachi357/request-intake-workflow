import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {issueMatchesRequest} from './issue-marker.mjs';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const env=Object.fromEntries(fs.readFileSync('.env','utf8').trim().split(/\r?\n/).filter(l=>l&&!l.startsWith('#')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i),l.slice(i+1)];}));
const literal=v=>v==null?'NULL':"'"+String(v).replaceAll("'","''")+"'";
function query(sql){
  return JSON.parse(execFileSync('docker',['compose','exec','-T','postgres','sh','-c',
    'PGPASSWORD="$OPERATOR_DB_PASSWORD" psql -h 127.0.0.1 -U intake_operator -d journal -At -v ON_ERROR_STOP=1'],
    {input:sql+';\n',encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim());
}
const base=`http://localhost:${env.GITEA_PORT||5612}/api/v1/repos/demo/service-requests`;
async function api(path){
  const token=fs.readFileSync('.local/operator-token','utf8').trim();
  const r=await fetch(base+path,{headers:{Authorization:'token '+token}});
  if(!r.ok)throw Error('Issue verification failed: HTTP '+r.status);
  return r.json();
}
export async function findIssues(id){
  const matches=[];
  for(let page=1;page<=1000;page++){
    const issues=await api('/issues?state=all&type=issues&limit=50&page='+page);
    if(!Array.isArray(issues))throw Error('Invalid issue list');
    matches.push(...issues.filter(i=>issueMatchesRequest(i,id)));
    if(issues.length<50)return matches;
  }
  throw Error('Issue scan incomplete; leave request in review');
}
export async function operate(args){
  const [command,id,...rest]=args;
  if(command==='list')return query('SELECT operator_snapshot()');
  if(!/^REQ-[0-9]{1,12}$/.test(id||'')||id.trim()!==id)throw Error('Valid request ID required');
  if(command==='show')return query('SELECT operator_snapshot('+literal(id)+')');
  if(!['attach','requeue'].includes(command))throw Error('Commands: list | show ID | attach ID --issue N --revision V --reason TEXT | requeue ID --revision V --reason TEXT --confirmed-absent');
  const options={};
  for(let i=0;i<rest.length;i++){
    const k=rest[i];
    if(k==='--confirmed-absent')options[k]=true;
    else if(['--issue','--revision','--reason'].includes(k)&&rest[i+1])options[k]=rest[++i];
    else throw Error('Unknown or incomplete option: '+k);
  }
  if(!/^\d+$/.test(options['--revision']||''))throw Error('Expected revision from operator show/list is required');
  if(!options['--reason']?.trim()||options['--reason'].length>2000)throw Error('Decision reason (1–2000 characters) required');
  let issue;
  if(command==='attach'){
    if(!/^[1-9]\d*$/.test(options['--issue']||''))throw Error('Issue number required');
    issue=await api('/issues/'+options['--issue']);
    if(!issueMatchesRequest(issue,id))throw Error('Issue marker mismatch');
    const expected=`http://localhost:${env.GITEA_PORT||5612}/demo/service-requests/issues/${options['--issue']}`;
    if(issue.html_url!==expected||issue.number!==Number(options['--issue']))throw Error('Issue repository or URL mismatch');
  }else{
    if(!options['--confirmed-absent'])throw Error('Manual absence confirmation required: --confirmed-absent');
    const matches=await findIssues(id);
    if(matches.length)throw Error('Existing open or closed issue found: '+matches.map(i=>i.number).join(',')+'; attach it instead');
  }
  const result=query(`SELECT operator_decide(${literal(id)},${literal(options['--revision'])}::bigint,${literal(command)},${literal(options['--reason'])},${issue?.number||'NULL'},${literal(issue?.html_url)})`);
  if(!result.applied)throw Error(result.error);
  return result;
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===fs.realpathSync(process.argv[1])){
  try{console.log(JSON.stringify(await operate(process.argv.slice(2)),null,2));}
  catch(error){console.error(error instanceof Error?error.message:'Operator action failed');process.exitCode=1;}
}
