import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']});
const files=[...new Set(git('ls-files','--cached','--others','--exclude-standard','-z').split('\0').filter(Boolean))];
const known=[];
if(fs.existsSync('.env'))for(const line of fs.readFileSync('.env','utf8').split(/\r?\n/)){const p=line.indexOf('=');if(p>0&&/PASSWORD|KEY/.test(line.slice(0,p))&&line.slice(p+1).length>=16)known.push(line.slice(p+1));}
for(const file of ['.local/gitea-token','.local/operator-token'])if(fs.existsSync(file))known.push(fs.readFileSync(file,'utf8').trim());
const patterns=[
  ['private key',/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['GitHub token',/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ['generated secret literal',/(?<![a-fA-F0-9])[a-fA-F0-9]{48}(?![a-fA-F0-9])/],
];
const findings=[];
function inspect(label,bytes){const content=bytes.toString('utf8');
  if(known.some(v=>v&&content.includes(v)))findings.push({file:label,kind:'known local credential'});
  for(const [kind,pattern]of patterns)if(pattern.test(content))findings.push({file:label,kind});
}
for(const file of files){
  if(file==='.env'||file.startsWith('.local/')||file.startsWith('node_modules/'))findings.push({file,kind:'private path in publication candidate'});
  inspect(file,fs.readFileSync(file));
}
let commits=[];
try{commits=git('rev-list','--all').trim().split(/\r?\n/).filter(Boolean);}catch{}
const seen=new Set();
for(const commit of commits){for(const line of git('ls-tree','-r',commit).trim().split(/\r?\n/).filter(Boolean)){
  const match=line.match(/^\d+ blob ([a-f0-9]+)\t(.+)$/);if(!match||seen.has(match[1]))continue;seen.add(match[1]);
  inspect('history:'+commit.slice(0,12)+':'+match[2],Buffer.from(git('cat-file','blob',match[1])));
}}
const ignored=Object.fromEntries(['.env','.local/credentials.json','.local/gitea-token','.local/operator-token'].map(file=>{
  let yes=false;try{git('check-ignore','-q',file);yes=true;}catch{}return [file,yes];
}));
for(const [file,yes]of Object.entries(ignored))if(!yes)findings.push({file,kind:'credential path is not ignored'});
const result={date:new Date().toISOString(),result:findings.length?'FAIL':'PASS',candidate_files:files.length,known_credentials_checked:known.length,history_commits:commits.length,history_blobs:seen.size,ignored,findings,
  scope:'Git tracked and nonignored untracked files, reachable history blobs, known local values and selected credential patterns. Screenshot content was visually inspected during capture; this scanner does not OCR images or guarantee detection of every unknown secret.'};
fs.mkdirSync('evidence/final-review',{recursive:true});fs.writeFileSync('evidence/final-review/secrets.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));if(findings.length)process.exitCode=1;
