import http from 'node:http';
let stats={forwarded:0,successful:0,dropped:0};
http.createServer(async(req,res)=>{
  if(req.url==='/stats'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(stats));return;}
  if(req.method!=='POST'||req.url!=='/api/v1/repos/demo/service-requests/issues'){res.writeHead(404);res.end();return;}
  const parts=[];for await(const part of req)parts.push(part);
  stats.forwarded++;
  try{
    const upstream=await fetch('http://gitea:3000'+req.url,{method:'POST',headers:{Authorization:req.headers.authorization,'Content-Type':'application/json'},body:Buffer.concat(parts)});
    const body=await upstream.text();
    if(upstream.status===201){stats.successful++;stats.dropped++;res.destroy();return;}
    res.writeHead(upstream.status,{'Content-Type':'application/json'});res.end(body);
  }catch{res.writeHead(502);res.end('{}');}
}).listen(3000,'0.0.0.0',()=>console.log('Fault injector ready; successful POST responses are dropped.'));
