const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const os=require('node:os');
const repoRoot = process.env.REPO_ROOT || path.resolve('chromaforge');
const { chromium, expect } = require(path.join(repoRoot, 'node_modules/@playwright/test'));
const evidenceDir=process.env.EVIDENCE_DIR || __dirname;
fs.mkdirSync(evidenceDir,{recursive:true});
const at = p => path.join(evidenceDir, p);
const ver = '239e857df6982466a5c786ffaad0c811ad1e62f91861ac998b18635f8ed2ebc2';
const zip = process.env.RELEASE_ZIP || path.join(repoRoot, 'dist/CHROMAFORGE-1.9.0.zip');
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const out = { timestamp: new Date().toISOString(), zip: { name: path.basename(zip), sha256: hash(fs.readFileSync(zip)) }, host: { os:os.type(), release:os.release(), arch:os.arch(), githubRun:process.env.GITHUB_RUN_ID || null }, browser: {}, display: {}, crashEvents: [], pageErrors: [], checks: [], complete: false };
if (out.zip.sha256 !== ver) throw new Error('ZIP checksum changed');
let b;
let page;
let ending = false;
const get = (n, parent=page) => parent.getByRole('button', {name:n, exact:true});
const save = () => fs.writeFileSync(at(process.env.EVIDENCE || 'report.json'), JSON.stringify(out, null, 2) + '\n');
async function stage(name, f) {
 const begin = Date.now();
 try { const result = await f(); out.checks.push({name, pass:true, seconds:(Date.now()-begin)/1000, result}); save(); console.info('PASS', name); }
 catch(e) { out.checks.push({name, pass:false, seconds:(Date.now()-begin)/1000, error:String(e)}); save(); throw e; }
}
function pcm(buf) {
 if (buf.toString('ascii',0,4)!=='RIFF' || buf.toString('ascii',8,12)!=='WAVE') throw Error('No WAV header');
 let chunk=12, rate, channels,bits,encoding,data;
 while(chunk+8<=buf.length) {
  const tag=buf.toString('ascii',chunk,chunk+4), size=buf.readUInt32LE(chunk+4),start=chunk+8;
  if(start+size>buf.length) throw Error('Missing WAV bytes');
  if(tag==='fmt ') { encoding=buf.readUInt16LE(start); channels=buf.readUInt16LE(start+2);rate=buf.readUInt32LE(start+4);bits=buf.readUInt16LE(start+14); }
  if(tag==='data') data=buf.subarray(start,start+size);
  chunk=start+size+(size%2);
 }
 if(encoding!==1||bits!==16||channels!==2||!data?.length) throw Error('Unexpected WAV encoding');
 let peak=0,sum=[0,0],active=0,frames=data.length/4;
 for(let i=0;i<frames;i++){let level=0;for(let j=0;j<2;j++){let v=data.readInt16LE(i*4+2*j)/32768;sum[j]+=v*v;level=Math.max(level,Math.abs(v));} peak=Math.max(peak,level);if(level>0.001)active++;}
 return {format:'PCM16 stereo',channels,rate,frames,seconds:frames/rate,peak,rms:sum.map(s=>Math.sqrt(s/frames)),activeFraction:active/frames,bytes:buf.length,sha256:hash(buf)};
}
async function main(){
 const executablePath=process.env.BROWSER_EXE || '/tmp/chroma-google/extract/opt/google/chrome/chrome';
 const args=['--enable-automation','--no-sandbox','--disable-dev-shm-usage','--disable-background-timer-throttling','--window-size=1440,960',...(process.env.BROWSER_EXTRA||'').split(' ').filter(Boolean)];
 b=await chromium.launch({executablePath,headless:false,args,timeout:25000});
 b.on('disconnected',()=>{if(!ending){out.crashEvents.push({kind:'unexpected-browser-disconnect'});save();}});
 const c=await b.newContext({viewport:{width:1180,height:800},acceptDownloads:true});
 page=await c.newPage(); page.setDefaultTimeout(7000);
 page.on('pageerror',e=>{out.pageErrors.push(String(e));save();});
 page.on('crash',()=>{out.crashEvents.push({kind:'page-crash',at:new Date().toISOString()});save();});
 const br=await b.newBrowserCDPSession();
 await br.send('Target.setDiscoverTargets',{discover:true});
 br.on('Target.targetCrashed',e=>{out.crashEvents.push({kind:'cdp-target-crash',...e});save();});
 const version=await br.send('Browser.getVersion');
 const cmd=await br.send('Browser.getBrowserCommandLine').catch(()=>{ const ps=execFileSync('ps',['-eo','args'],{encoding:'utf8'}).split('\n').find(l=>l.startsWith('/')&&l.includes('--remote-debugging-pipe')&&!l.includes('--type=')); if(!ps) throw Error('Browser command line unavailable'); return {arguments:ps.trim().split(/\s+/)}; });
 if (/headless/i.test(version.product)||cmd.arguments.some(x=>/^--headless/.test(x))) throw Error('Browser was launched headless');
 await page.goto(process.env.APP_URL || 'http://127.0.0.1:4381');
 await expect(get('Start audio')).toBeVisible();
 const cd=await c.newCDPSession(page);
 const target=(await cd.send('Target.getTargetInfo')).targetInfo.targetId;
 const box=await br.send('Browser.getWindowForTarget',{targetId:target});
 // Query the display's real X11 window hierarchy through libX11. Hosted images
 // may have Xvfb and the shared library but omit the optional xwininfo client.
 const tree=execFileSync('python3',['-c',`import ctypes as c
from ctypes.util import find_library
x=c.CDLL(find_library('X11'))
win=c.c_ulong
ptr=c.c_void_p
def api(name,result,args):
    f=getattr(x,name); f.restype=result; f.argtypes=args; return f
display=api('XOpenDisplay',ptr,[c.c_char_p])(None)
if not display: raise RuntimeError('Cannot open X display')
root=api('XDefaultRootWindow',win,[ptr])(display)
query=api('XQueryTree',c.c_int,[ptr,win,c.POINTER(win),c.POINTER(win),c.POINTER(c.POINTER(win)),c.POINTER(c.c_uint)])
fetch=api('XFetchName',c.c_int,[ptr,win,c.POINTER(ptr)])
release=api('XFree',c.c_int,[ptr])
class ClassHint(c.Structure):
    _fields_=[('name',ptr),('className',ptr)]
classHint=api('XGetClassHint',c.c_int,[ptr,win,c.POINTER(ClassHint)])
def inspect(w):
    hint=ClassHint()
    if classHint(display,w,c.byref(hint)):
        parts=[c.string_at(f).decode('utf-8','replace') for f in (hint.name,hint.className) if f]
        print(hex(w),'WM_CLASS',*parts,flush=True)
        for f in (hint.name,hint.className):
            if f: release(f)
    name=ptr()
    if fetch(display,w,c.byref(name)) and name:
        print(hex(w),c.string_at(name).decode('utf-8','replace'),flush=True)
        release(name)
    rootRet=win(); parent=win(); children=c.POINTER(win)(); n=c.c_uint()
    if query(display,w,c.byref(rootRet),c.byref(parent),c.byref(children),c.byref(n)) and children:
        ids=list(children[:n.value]); release(c.cast(children,ptr))
        for child in ids: inspect(child)
inspect(root)
api('XCloseDisplay',c.c_int,[ptr])(display)`],{encoding:'utf8'});
 const xAddress=process.env.DISPLAY;
 const gl=await page.evaluate(()=>{const canvas=document.createElement('canvas'),gl=canvas.getContext('webgl');if(!gl)return {contextAvailable:false};const ext=gl.getExtension('WEBGL_debug_renderer_info');return {contextAvailable:true,version:gl.getParameter(gl.VERSION),vendor:gl.getParameter(gl.VENDOR),renderer:gl.getParameter(gl.RENDERER),unmaskedVendor:ext?gl.getParameter(ext.UNMASKED_VENDOR_WEBGL):null,unmaskedRenderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):null};});
 const sys=(await br.send('SystemInfo.getInfo')).gpu;
 out.browser={executablePath,version,headless:false,explicitArgs:args,windowManagerSystem:'X11'};
 out.display={server:'Xvfb',display:xAddress,window:box,windowTree:tree.split('\n').filter(l=>/chrome|chromaforge|Microsoft Edge/i.test(l)).slice(0,8),gl,gpuDevices:sys.devices,featureStatus:sys.featureStatus};
 if(!out.display.windowTree.length) throw Error('Could not confirm an X11 browser window. X11 titles: '+tree.slice(0,450));
 save();
 const browse=page.getByRole('button',{name:/Browse presets/});
 const rack=page.getByRole('dialog',{name:'Preset browser'}), rows=rack.locator('.cd-preset');
 await stage('Repeated full preset browsing across phone, landscape and ultrawide',async()=>{
  const counts=[];
  for(let loop=0;loop<4;loop++){
   await page.setViewportSize({width:320,height:640});await browse.click();
   await expect(rows).toHaveCount(24);await get('Show 24 more',rack).click();await expect(rows).toHaveCount(48);await get('Next results',rack).click();
   await expect(rows).toHaveCount(24);await rack.getByLabel('Jump to results').selectOption({index:3});
   const offset72=await rows.first().textContent(),dims=[];
   for(const size of [{width:320,height:640},{width:740,height:350},{width:2560,height:1080}]){
    await page.setViewportSize(size);
    const d=await rack.evaluate(el=>{const list=el.querySelector('.cd-list');return {viewport:innerWidth,dialog:el.clientWidth,dialogScroll:el.scrollWidth,list:list.clientWidth,listScroll:list.scrollWidth};});
    if(d.dialogScroll>d.dialog||d.listScroll>d.list)throw Error(JSON.stringify(d));dims.push(d);
   }
   await rack.getByLabel('Sound family').selectOption('Cobalt Stack');const family=await rows.allTextContents();if(family.length<2||family.some(r=>!r.includes('Cobalt Stack')))throw Error('Family selection mismatch');
   await rack.getByLabel('Search presets').fill('not a sound');await expect(rack.getByText('No matching sounds',{exact:true})).toBeVisible();
   await get('Clear filters',rack).click();await expect(rows).toHaveCount(24);await get('Close dialog',rack).click();await expect(browse).toBeFocused();
   const heap=await cd.send('Runtime.getHeapUsage');
   counts.push({cycle:loop+1,familyMatchesMounted:family.length,offset72,dims,heapUsedBytes:heap.usedSize,heapTotalBytes:heap.totalSize});
  }
  return counts;
 });
 await stage('Restore dialog focus and keyboard scroll on narrow landscape',async()=>{
  await page.setViewportSize({width:740,height:360});
  const project=get('Project');await project.focus();await page.keyboard.press('Enter');
  const desk=page.getByRole('dialog',{name:'Project desk'});
  await expect(desk).toBeVisible();await page.keyboard.press('Escape');await expect(project).toBeFocused();
  await page.keyboard.press('End'); await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBeGreaterThan(50);
  const bottom=await page.evaluate(()=>({y:window.scrollY,width:innerWidth,layoutWidth:document.documentElement.clientWidth,documentWidth:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight}));
  if(bottom.documentWidth>bottom.layoutWidth)throw Error(JSON.stringify(bottom));
  await page.keyboard.press('Home');await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBe(0);
  return {bottom,focusReturned:true,home:0};
 });
 await stage('Starter scene switches and actual stereo WAV download',async()=>{
  await page.setViewportSize({width:1280,height:800});await get('Start audio').click();await get('Studio').click();
  const studio=page.getByRole('region',{name:'Multitrack studio'});
  await get('Load demo',studio).click();await get('Launch Subduction in Pulse',studio).click();await expect(studio.locator('.studio-slot.is-playing')).toHaveCount(1);
  await get('Launch Lift',studio).click();await expect(studio.locator('.studio-slot.is-playing')).toHaveCount(3,{timeout:10000});
  await get('Record WAV').click();await new Promise(r=>setTimeout(r,2400));const downloaded=page.waitForEvent('download');await get('Finish WAV').click();const first=await downloaded;const receipt=page.getByRole('dialog',{name:'Your WAV recording'});const deliver=receipt.getByRole('link',{name:'Download WAV',exact:true});await expect(deliver).toHaveAttribute('download',first.suggestedFilename());const reclick=page.waitForEvent('download');await deliver.click();const second=await reclick;
  const take=at('studio-take.wav');await second.saveAs(take);const result=pcm(fs.readFileSync(take));if(result.seconds<1.2||result.peak<0.04||result.rms.some(x=>x<0.004)||result.peak>=1||result.activeFraction<0.05)throw Error(JSON.stringify(result));
  if(hash(fs.readFileSync(await first.path()))!==result.sha256)throw Error('Receipt differs from original WAV');
  await page.screenshot({path:at('wav-receipt.png')});await get('Close dialog',receipt).click();await get('Stop studio',studio).click();
  return {recordedScene:'Lift',activeClips:3,receiptMatchesOriginal:true,suggestedFilename:first.suggestedFilename(),...result};
 });
 await stage('Audition three factory demo songs and return to opener',async()=>{
  await get('Performance').click();const opener=get('Browse demo songs');await opener.click();const modal=page.getByRole('dialog',{name:'Demo songs'});
  const chosen=['Midnight Switchboard','Glass Voltage','Cathedral Relay'];
  for(const song of chosen){await get('Listen to '+song,modal).click();await expect(modal.getByText(new RegExp('Playing preview · '+song))).toBeVisible();await new Promise(r=>setTimeout(r,400));}
  await get('Stop current demo preview',modal).click();await page.keyboard.press('Escape');await expect(opener).toBeFocused();
  return {songs:chosen};
 });
 out.complete=out.crashEvents.length===0&&out.pageErrors.length===0;
 if(!out.complete)throw Error('App error or renderer crash');
}
main().catch(e=>{out.error=String(e);console.error(out.error);process.exitCode=1;}).finally(async()=>{ending=true;await b?.close().catch(()=>{});save();});
