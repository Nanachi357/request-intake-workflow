import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'request-intake-exports-'));
try{
  fs.mkdirSync(path.join(temporary,'scripts'));
  for(const name of ['build-workflows.mjs','classify-failure.code.js'])fs.copyFileSync(path.join(root,'scripts',name),path.join(temporary,'scripts',name));
  execFileSync(process.execPath,[path.join(temporary,'scripts/build-workflows.mjs')],{stdio:'pipe'});
  for(const name of ['intake','delivery']){
    const exported=JSON.parse(fs.readFileSync(path.join(root,'workflows',name+'.json')));
    const rebuilt=JSON.parse(fs.readFileSync(path.join(temporary,'workflows',name+'.json')));
    delete exported.versionId;delete rebuilt.versionId;
    assert.deepEqual(exported,rebuilt);
  }
  console.log('PASS: both workflow exports match regeneration, excluding only versionId.');
}catch{console.error('FAIL: workflow regeneration differs or failed; rebuild exports from the generator.');process.exitCode=1;}
finally{fs.rmSync(temporary,{recursive:true,force:true});}
