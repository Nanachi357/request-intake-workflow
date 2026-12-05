import fs from 'node:fs';
import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {operate,findIssues} from './operator.mjs';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const exec=promisify(execFile),sleep=ms=>new Promise(r=>setTimeout(r,ms));
const dc=async(...args)=>(await exec('docker',['compose',...args],{maxBuffer:4*1024*1024})).stdout;
await exec(process.execPath,['scripts/demo.mjs','success']);
let killed=false,output='';
try{
  await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['scripts/demo.mjs','uncertain'],{stdio:['ignore','pipe','pipe'],windowsHide:true});
    const timer=setTimeout(()=>{child.kill('SIGKILL');reject(Error('Demo did not reach accepted phase'));},90000);
    child.stdout.on('data',data=>{output+=data.toString();if(!killed&&output.includes('partner.accepted_uncertain')){killed=true;child.kill('SIGKILL');}});
    child.on('error',reject);child.on('exit',()=>{clearTimeout(timer);if(killed)resolve();else reject(Error('Demo exited before interruption point'));});
  });
  const session=JSON.parse(fs.readFileSync('.local/demo-session.json','utf8'));
  assert.ok(session.uncertain_id,'Request ID must survive loss of the demo process');
  assert.equal(session.uncertain_issue,undefined,'The test must interrupt before issue discovery is saved');
  let before;
  for(let i=0;i<100;i++){[before]=await operate(['show',session.uncertain_id]);if(before?.request.state==='needs_review')break;await sleep(250);}
  assert.equal(before?.request.state,'needs_review');assert.equal((await findIssues(session.uncertain_id)).length,1);
  await dc('up','-d','--no-deps','--force-recreate','n8n');
  await exec(process.execPath,['scripts/demo.mjs','recover'],{maxBuffer:4*1024*1024});
  const [after]=await operate(['show',session.uncertain_id]);assert.equal(after.request.state,'done');assert.equal((await findIssues(session.uncertain_id)).length,1);
  const result={result:'PASS',date:new Date().toISOString(),interrupted_after_202:true,persisted_before_post:true,issue_number_not_saved:true,before,after,issue_count:1};
  fs.writeFileSync('evidence/demo-recovery.json',JSON.stringify(result,null,2)+'\n');
  console.log('PASS: killed demo process after 202; recovered persisted ID, discovered the existing issue and attached without duplicate.');
}finally{
  await dc('up','-d','--no-deps','--force-recreate','n8n');await dc('--profile','faults','stop','fault-proxy');
}
