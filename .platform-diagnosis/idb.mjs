import {webkit} from 'playwright';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
const host=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Browser storage test</title>')});
await new Promise(done=>host.listen(0,'127.0.0.1',done));
const origin='http://127.0.0.1:'+host.address().port, tmp=await mkdtemp(path.join(os.tmpdir(),'chromaforge-wk-'));
const result={sha:process.env.GITHUB_SHA,os:os.release(),profiles:[]};
try{
  for(const profile of ['ephemeral','persistent']){
    const b=profile==='ephemeral'?await webkit.launch():null;
    const ctx=b?await b.newContext():await webkit.launchPersistentContext(path.join(tmp,profile),{headless:true});
    try{
      const p=await ctx.newPage();await p.goto(origin);
      result.profiles.push(await p.evaluate(async profile=>{
        const report={profile,ua:navigator.userAgent,storage:[],origin:location.origin};
        const open=indexedDB.open('cf-wav-diagnostic',1);
        const db=await new Promise((resolve,reject)=>{open.onupgradeneeded=()=>open.result.createObjectStore('test');open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error)});
        for(const durability of ['default','strict'])for(const type of ['Blob','ArrayBuffer','Parts']){
          const b=new Uint8Array(160000);b.fill(72);
          const make=()=>type==='Blob'?new Blob([b],{type:'audio/wav'}):type==='ArrayBuffer'?b.buffer:[b.buffer.slice(0,80000),b.buffer.slice(80000)];
          const stored={durability,type};
          try{
            await new Promise((resolve,reject)=>{
              const tx=db.transaction('test','readwrite',{durability});tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||Error('Transaction aborted'));
              const put=tx.objectStore('test').put({name:'musical.wav',data:make()},type);put.onerror=()=>reject(put.error);
            });
            const back=await new Promise((resolve,reject)=>{const q=db.transaction('test','readonly').objectStore('test').get(type);q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)});
            stored.saved=true;stored.bytes=type==='Blob'?back.data.size:type==='ArrayBuffer'?back.data.byteLength:back.data.reduce((n,v)=>n+v.byteLength,0);
          }catch(e){stored.saved=false;stored.error={name:e.name,message:e.message}}
          report.storage.push(stored);
        }
        db.close();return report;
      },profile));
    }catch(e){result.profiles.push({profile,error:String(e)})}finally{await ctx.close();await b?.close()}
  }
  await mkdir('platform-evidence',{recursive:true});await writeFile('platform-evidence/codec-storage-probe.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{host.close();await rm(tmp,{recursive:true,force:true})}
