import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const roots=await Promise.all(['docs','evidence'].map(p=>fs.realpath(path.join(root,p))));
const types={'.html':'text/html; charset=utf-8','.jpg':'image/jpeg','.json':'application/json; charset=utf-8','.jsonl':'text/plain; charset=utf-8','.md':'text/plain; charset=utf-8'};
http.createServer(async(req,res)=>{try{
  const url=new URL(req.url,'http://localhost');const part=url.pathname==='/'?'/docs/evidence.html':decodeURIComponent(url.pathname);
  const file=await fs.realpath(path.resolve(root,'.'+part));
  if(!roots.some(r=>file.startsWith(r+path.sep)))throw Error('Not an evidence file');
  const body=await fs.readFile(file);res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});res.end(body);
}catch{res.writeHead(404);res.end('Not found');}}).listen(Number(process.env.DOCS_PORT||5613),'127.0.0.1',()=>console.log('Captured evidence preview: http://localhost:'+(process.env.DOCS_PORT||5613)));
