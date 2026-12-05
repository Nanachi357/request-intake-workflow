import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const env=Object.fromEntries(fs.readFileSync('.env','utf8').trim().split(/\r?\n/).filter(l=>l&&!l.startsWith('#')).map(l=>{const i=l.indexOf('=');return [l.slice(0,i),l.slice(i+1)];}));
const base=`http://localhost:${env.N8N_PORT||5611}/webhook`;
const mode=process.argv[2]||'submit';
const file=process.argv[3]||'fixtures/request.json';
const status=mode==='status';
if(!['submit','status'].includes(mode))throw Error('Usage: node scripts/client.mjs submit [JSON file] | status [REQ-id]');
const r=await fetch(base+(status?'/request-status?request_id='+encodeURIComponent(process.argv[3]||'REQ-1042'):'/service-requests'),{
method:status?'GET':'POST',headers:{'X-Partner-Key':env.PARTNER_KEY,'Content-Type':'application/json'},...(!status?{body:fs.readFileSync(file,'utf8')}:{})});
console.log(r.status,await r.text());
if(!r.ok)process.exitCode=1;
