import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {legacyURL} from '../../legacy-url.mjs';

const execute = promisify(execFile);
const pkg = 'org.chromaforge.smoke';


async function until(label, read, timeout = 25000) {
  const deadline = performance.now() + timeout;
  let last;
  do {
    try { const found = await read(); if (found) return found; }
    catch (err) { last = String(err.message ?? err); }
    await delay(180);
  } while (performance.now() < deadline);
  throw Error(label + ' timed out' + (last ? ': ' + last : ''));
}

async function debuggerConnection(url, events) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.close(); reject(Error('DevTools WebSocket open timed out')); }, 8000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, {once:true});
    ws.addEventListener('error', () => { clearTimeout(timer); reject(Error('DevTools WebSocket open failed')); }, {once:true});
  });
  let next = 0;
  const pending = new Map();
  ws.addEventListener('message', ({data}) => {
    const m = JSON.parse(data);
    if (m.id) {
      const cb = pending.get(m.id);
      if (!cb) return;
      pending.delete(m.id);
      clearTimeout(cb.timer);
      if (m.error) cb.reject(Error(m.error.message));
      else cb.resolve(m.result);
    } else if (m.method === 'Runtime.exceptionThrown' && events.length < 25) {
      events.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    }
  });
  ws.addEventListener('close', () => {
    for (const cb of pending.values()) { clearTimeout(cb.timer); cb.reject(Error('WebView debug target closed')); }
    pending.clear();
  });
  function send(method, params={}, timeout=7000) {
    return new Promise((resolve,reject) => {
      if (ws.readyState !== WebSocket.OPEN) return reject(Error('WebView debug target closed'));
      const id = ++next;
      const timer = setTimeout(() => { pending.delete(id); reject(Error(method + ' response timed out')); },timeout);
      pending.set(id,{resolve,reject,timer});
      ws.send(JSON.stringify({id,method,params}));
    });
  }
  await send('Runtime.enable');
  return {
    close: () => ws.close(),
    insertText: text => send('Input.insertText', {text}, 12000),
    evaluate: async (expression, timeout) => {
      const r = await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},timeout);
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    }
  };
}

// Look up rendered controls by their accessible labels or visible text. Native
// touch input is the only operation that clicks, holds or types into controls.
function locate(name, mode) {
  const scope = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document;
  const normalized = s => (s ?? '').replace(/\s+/g,' ').trim();
  const visible = el => !!el && el.getClientRects().length > 0;
  let el;
  if (name === 'Session name') {
    el = [...scope.querySelectorAll('label')].find(l => normalized(l.textContent) === name)?.querySelector('input');
  } else {
    el = [...scope.querySelectorAll('button')].find(b => visible(b) && (normalized(b.getAttribute('aria-label')) || normalized(b.textContent)) === name);
  }
  if (!visible(el) || el.disabled) return null;
  if (mode === 'exists') return true;
  el.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
  const r = el.getBoundingClientRect(), vp=window.visualViewport;
  const left=Math.max(r.left,vp.offsetLeft), right=Math.min(r.right,vp.offsetLeft+vp.width);
  const top=Math.max(r.top,vp.offsetTop), bottom=Math.min(r.bottom,vp.offsetTop+vp.height);
  if (left >= right || top >= bottom) return null;
  for (const ry of [.5,.25,.75]) for (const rx of [.5,.25,.75]) {
    const x=left+(right-left)*rx, y=top+(bottom-top)*ry;
    if (el.contains(document.elementFromPoint(x,y)))
      return {cssX:x-vp.offsetLeft,cssY:y-vp.offsetTop,viewportWidth:vp.width,viewportHeight:vp.height};
  }
  return null;
}

function tapTargetTrace() {
  if (window.__cfTapLog) return;
  window.__cfTapLog=[];
  for (const kind of ['pointerdown','pointerup','pointercancel','click']) {
    window.addEventListener(kind,event=>{
      const el=event.target.closest?.('button,input,select,a,summary');
      const name=el?.getAttribute('aria-label') || (el?.tagName==='INPUT' ? el.closest('label')?.innerText : el?.textContent) || '';
      const row={kind,label:name.trim().replace(/\s+/g,' ').slice(0,100),tag:event.target.tagName,
        x:Math.round(event.clientX),y:Math.round(event.clientY),t:event.timeStamp,js:performance.now(),trusted:event.isTrusted};
      window.__cfTapLog.push(row);
      if(window.__cfTapLog.length>64)window.__cfTapLog.shift();
    },true);
  }
}
function transitionComplete(label,priorDialog) {
  const dialogs=[...document.querySelectorAll('dialog[open]')], modal=dialogs.at(-1);
  const heading=modal?.querySelector('h1,h2,h3')?.textContent?.trim() || '';
  const b=name=>[...(modal??document).querySelectorAll('button')].some(el=>(el.getAttribute('aria-label')||el.textContent||'').trim()===name && el.getClientRects().length);
  const status=document.querySelector('.studio-mode')?.textContent.trim();
  const result={
    'Start audio': document.querySelector('.audio-button')?.textContent.trim()==='Audio on',
    'Record WAV': b('Finish WAV'), 'Finish WAV': !!modal?.querySelector('.wav-receipt-download'),
    'Pads': document.querySelector('button[aria-label="Pad 1, Cmaj7"]')!=null,
    'Project': heading==='Project desk', 'Last WAV': !!modal?.querySelector('.wav-receipt-download'),
    'Open field settings': !!document.querySelector('.cf-field-dialog[open]'),
    'Close field settings': !document.querySelector('.cf-field-dialog[open]'),
    'Close dialog': !!priorDialog && heading!==priorDialog,
    'Studio': !!document.querySelector('.studio-transport'),
    'Load demo': b('Launch Pulse'), 'Launch Pulse': status==='Session live'&&document.querySelector('.studio-transport')?.textContent.includes('Pulse'),
    'Stop studio': status==='Stopped', 'Session name': document.activeElement?.closest('label')?.textContent.trim()==='Session name',
    'Save project': [...(modal??document).querySelectorAll('.session-row')].some(el=>el.textContent.startsWith('Platform check android webview')),
  };
  return Boolean(result[label]);
}
function receiptData() {
  const link = document.querySelector('dialog[open] a.wav-receipt-download');
  if (!link || !link.href.startsWith('blob:'+location.origin+'/')) return null;
  return (async () => {
    const res = await fetch(link.href);
    if (!res.ok) throw Error('WAV Blob response ' + res.status);
    const blob=await res.blob();
    const content=await new Promise((resolve,reject)=>{
      const r=new FileReader();r.onerror=()=>reject(r.error);r.onload=()=>resolve(r.result);r.readAsDataURL(blob);
    });
    return {name:link.download,base64:content.slice(content.indexOf(',')+1)};
  })();
}

export async function verifyNative({base,port,evidence,evidenceDir,pcm,work}) {
  assert.equal(base,'http://127.0.0.1:'+port);
  const adbPath=process.env.ADB || 'adb';
  const rawAdb=async args=>(await execute(adbPath,args,{timeout:14000,encoding:'utf8',maxBuffer:4*1024*1024})).stdout.trim();
  const serials=(await rawAdb(['devices'])).split(/\r?\n/).slice(1).filter(x=>/\sdevice$/.test(x)).map(x=>x.split(/\s/)[0]);
  assert.equal(serials.length,1,'Expected one running device');assert.match(serials[0],/^emulator-\d+$/);
  const adb=(...args)=>rawAdb(['-s',serials[0],...args]);
  let cd, fwd, reversed=false, stage='Android runtime';
  evidence.androidPageEvents=[];evidence.androidActions=[];
  const evaluate=(expr,timeout)=>cd.evaluate(expr,timeout);
  const query=(label,mode='exists')=>evaluate('('+locate+')('+JSON.stringify(label)+','+JSON.stringify(mode)+')');
  const ready=label=>until(label,()=>query(label));
  async function action(label,fn) {
    stage=label;
    const stamp={label,started:new Date().toISOString()};evidence.androidActions.push(stamp);const start=performance.now();
    try { const result=await fn(stamp);stamp.status='passed';return result; }
    catch(err){stamp.status='failed';stamp.error=String(err.message??err);throw err;}
    finally{stamp.elapsedMs=Math.round(performance.now()-start);}
  }
  async function screenPoint(label) {
    await until('visible Android control '+label,()=>query(label,'point'));
    // Allow the compositor to present the instant scroll while keeping the query bounded
    // on a busy emulator. Always re-read the actual hit point before physical input.
    await evaluate('new Promise(resolve=>{let done=false;const finish=()=>{if(!done){done=true;resolve(true)}};setTimeout(finish,350);requestAnimationFrame(()=>requestAnimationFrame(finish));})');
    const xy=await until('current touch target '+label,()=>query(label,'point'));
    const measured=await adb('shell','run-as',pkg,'cat','files/view-rect.txt');
    assert.match(measured,/^-?\d+ -?\d+ \d+ \d+$/);
    const [left,top,width,height]=measured.split(' ').map(Number),scale=width/xy.viewportWidth;
    const x=Math.round(left+xy.cssX*scale),y=Math.round(top+xy.cssY*scale);
    assert(x>=left&&x<left+width&&y>=top&&y<top+height,'Native touch outside WebView');
    return {screen:[x,y],nativeRect:[left,top,width,height],css:xy};
  }
  const tap=(label,hold=0)=>action((hold?'Hold ':'Tap ')+label,async stamp=>{
    await evaluate('('+tapTargetTrace+')();true');
    if (!hold) {
      const prior=await evaluate('Array.from(document.querySelectorAll("dialog[open]")).at(-1)?.querySelector("h1,h2,h3")?.textContent?.trim()||""');
      const done=()=>evaluate('('+transitionComplete+')('+JSON.stringify(label)+','+JSON.stringify(prior)+')');
      stamp.attempts=[];
      for(let attempt=0;attempt<3;attempt++) {
        if(await done())return;
        const point=await screenPoint(label),[x,y]=point.screen;
        if(await done())return;
        const mark=await evaluate('performance.now()');
        const hit={...point};stamp.attempts.push(hit);
        await adb('shell','input','touchscreen','tap',String(x),String(y));
        const untilTime=performance.now()+2500;
        do {
          if(await done()) {
            hit.events=await evaluate('window.__cfTapLog.filter(e=>e.js>='+mark+')');return;
          }
          await delay(180);
        } while(performance.now()<untilTime);
        hit.events=await evaluate('window.__cfTapLog.filter(e=>e.js>='+mark+')');
        const confirmed=hit.events.some(e=>e.trusted&&e.kind==='click'&&e.label===label);
        const safeToReopen=['Pads','Studio','Project','Open field settings','Session name'].includes(label);
        if((confirmed && !safeToReopen) || !(await query(label))) {
          // A triggered/pending transition may still be saving or closing its dialog.
          // Do not replay a click on a button that already received it.
          await until(label+' state after touch',done,30000);return;
        }
      }
      throw Error('Android control failed to reach requested state after remeasuring missed touches: '+label);
    }
    const point=await screenPoint(label),[x,y]=point.screen;
    Object.assign(stamp,point,{holdMs:hold});
    const down = () => evaluate(`(() => {
      const event=window.__nativeQaPad.find(e=>e.kind==='pointerdown'&&e.trusted&&e.pointerType==='touch');
      const voices=parseInt(document.querySelector('[data-testid="synth-voice-count"]')?.textContent,10);
      const peakPct=Number(document.querySelector('[role="meter"][aria-label="Output peak"]')?.getAttribute('aria-valuenow'));
      return event && voices>0 && peakPct>0 ? {event,voices,peakPct,now:performance.now()}:null;
    })()`);
    const motion=state=>adb('shell','input','touchscreen','motionevent',state,String(x),String(y));
    try {
      await motion('DOWN');
      stamp.sounding=await until('trusted down, sounding worklet voices and positive peak',down,30000);
      // The two OS events must straddle real audio processing, even when the
      // emulator batches touch events while its renderer is starved of CPU.
      await delay(hold);
    } finally {
      await motion('UP');
    }
  });
  async function reload() {
    await action('Reload same WebView document',async()=>{
      const old=await evaluate('performance.timeOrigin');
      await evaluate('setTimeout(()=>location.reload(),0); true');
      await until('new Performance document',()=>evaluate('performance.timeOrigin !== '+old+' && !!document.querySelector("#root .audio-button")'),60000);
    });
  }
  async function capture(filename) {
    const r=await until('rendered WAV export link',()=>evaluate('('+receiptData+')()',16000));
    assert.match(r.name,/\.wav$/i);const b=Buffer.from(r.base64,'base64');
    await writeFile(filename,b);
    // Keep the actual recording even if its numerical signal qualification fails.
    let peak=0,energy=0;
    for(let i=44;i+1<b.length;i+=2) { const v=b.readInt16LE(i)/32768;peak=Math.max(peak,Math.abs(v));energy+=v*v; }
    evidence.capturedWaveProbe={bytes:b.length,peak,rms:Math.sqrt(energy/Math.max(1,(b.length-44)/2))};
    const decoded=pcm(b);return {name:r.name,bytes:b,decoded};
  }
  try {
    const get=prop=>adb('shell','getprop',prop);
    evidence.android={device:await get('ro.product.model'),os:await get('ro.build.version.release'),sdk:await get('ro.build.version.sdk'),image:await get('ro.build.fingerprint'),emulator:await get('ro.kernel.qemu'),provider:(await adb('shell','dumpsys','webviewupdate')).split('\n').find(s=>s.includes('Current WebView package'))?.trim()};
    assert.equal(evidence.android.sdk,'35');assert.equal(evidence.android.emulator,'1');
    const provider = evidence.android.provider?.match(/\((com\.(?:google\.android|android)\.webview),\s*([0-9.]+)\)/);
    assert(provider, 'No active Android system WebView package and version');
    const expectedProvider=provider[2];
    await action('Open loopback app in system WebView',async()=>{
      await adb('reverse','tcp:'+port,'tcp:'+port);reversed=true;
      await adb('shell','am','force-stop',pkg);await adb('shell','am','start','-W','-n',pkg+'/.Player','--es','origin',base);
      const pid=await until('QA activity PID',()=>adb('shell','pidof',pkg));assert.match(pid,/^\d+$/);
      fwd=await adb('forward','tcp:0','localabstract:webview_devtools_remote_'+pid);assert.match(fwd,/^\d+$/);
      const target=await until('loopback QA WebView debug target',async()=>{
        const res=await fetch('http://127.0.0.1:'+fwd+'/json/list',{signal:AbortSignal.timeout(2500)});
        const list=await res.json();return list.find(x=>x.type==='page'&&x.url===legacyURL(base));
      },35000);
      const pathname=new URL(target.webSocketDebuggerUrl).pathname;assert.match(pathname,/^\/devtools\/page\/[\w.-]+$/);
      cd=await debuggerConnection('ws://127.0.0.1:'+fwd+pathname,evidence.androidPageEvents);
      const then=performance.now();await ready('Start audio');evidence.android.instrumentReadyMs=Math.round(performance.now()-then);
      evidence.runtime=await evaluate('({origin:location.origin,userAgent:navigator.userAgent,secure:isSecureContext,standalone:!!document.querySelector(\'meta[name="chromaforge-standalone"]\'),webAudio:typeof AudioContext,webMidi:typeof navigator.requestMIDIAccess,audioWorklet:typeof AudioWorkletNode,indexedDB:typeof indexedDB})');
      evidence.androidVisualPreferences=await evaluate("({systemReducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches,visibility:document.visibilityState,devicePixelRatio,innerWidth,innerHeight})");
      assert.equal(evidence.androidVisualPreferences.systemReducedMotion,false,'Expected unchanged Android full-motion preference');
      evidence.browserVersion=evidence.runtime.userAgent;assert.equal(evidence.runtime.origin,base);assert(evidence.runtime.secure&&evidence.runtime.standalone);assert(evidence.browserVersion.includes('Chrome/'+expectedProvider));
    });
    await tap('Open field settings');
    await action('Read unmodified instrument visual settings',async()=>{
      const config=await until('field quality and reduced-motion readings',()=>evaluate(`(()=>{
        const dlg=document.querySelector('.cf-field-dialog[open]');
        const quality=[...dlg?.querySelectorAll('select')??[]].find(s=>s.closest('label')?.innerText.includes('Detail'))?.value;
        const reduced=dlg?.querySelector('.cf-field-check input[type="checkbox"]');
        return quality && reduced ? {quality,patchReducedMotion:reduced.checked} : null;
      })()`));
      Object.assign(evidence.androidVisualPreferences,config);
      assert.equal(config.quality,'high');assert.equal(config.patchReducedMotion,false);
    });
    await tap('Close field settings');
    await tap('Start audio');await action('Audio activation',()=>ready('Audio on'));
    await tap('Record WAV');await action('Recorder active',()=>ready('Finish WAV'));await tap('Pads');
    await evaluate(`window.__nativeQaPad=[];for(const kind of ['pointerdown','pointerup','pointercancel'])addEventListener(kind,e=>{if(e.target.closest?.('button[aria-label="Pad 1, Cmaj7"]'))window.__nativeQaPad.push({kind,ms:performance.now(),eventMs:e.timeStamp,trusted:e.isTrusted,pointerType:e.pointerType})},true);true`);
    await tap('Pad 1, Cmaj7',800);
    await action('Verify native pad contact',async()=>{
      const events=await until('native pad press and release',async()=>{const e=await evaluate('window.__nativeQaPad');return e.some(x=>x.kind==='pointerup'||x.kind==='pointercancel')&&e;});
      evidence.androidPadEvents=events;
      assert(events.some(x=>x.kind==='pointerdown'&&x.trusted&&x.pointerType==='touch'),'Missing trusted native pad down');
      assert(events.some(x=>x.kind==='pointerup'&&x.trusted&&x.pointerType==='touch'),'Missing trusted native pad up');
      const down=events.find(x=>x.kind==='pointerdown'),up=events.find(x=>x.kind==='pointerup');
      evidence.androidPadDurationMs=up.eventMs-down.eventMs;
      evidence.androidPadDeliveryMs=up.ms-down.ms;
      assert(evidence.androidPadDeliveryMs>=600,'Renderer did not observe the sustained pad');
      await until('all worklet voices released after pad lift',()=>evaluate(`parseInt(document.querySelector('[data-testid="synth-voice-count"]').textContent,10)===0`),20000);
    });
    await delay(180);await tap('Finish WAV');
    const first=await action('Decode first WAV export bytes',()=>capture(path.join(evidenceDir,'performance.wav')));evidence.wave=first.decoded;
    await action('Recovery receipt stored',()=>until('reopen receipt message',()=>evaluate('document.querySelector("dialog[open] .wav-receipt-status")?.textContent.includes("You can reopen this recording")')));
    await tap('Close dialog');await reload();await tap('Project');await tap('Last WAV');
    await action('Compare WAV bytes after reload',async()=>{
      const second=await capture(path.join(work,'reopened.wav'));assert.equal(second.name,first.name);assert(first.bytes.equals(second.bytes),'Recovered WAV bytes differ');evidence.recoveredWave={name:second.name,...second.decoded};
    });
    evidence.checks.push('Native touch played the pad; original and reopened stereo WAV export bytes match after reload');
    await tap('Close dialog');if(await query('Close dialog'))await tap('Close dialog');
    await tap('Studio');await tap('Load demo');await tap('Launch Pulse');
    await action('Verify Pulse is playing',async()=>{evidence.androidStudioLive=await until('live Pulse transport',()=>evaluate('(()=>{const s=document.querySelector(".studio-transport")?.innerText??"";return s.includes("Session live")&&s.includes("Pulse")&&s})()'));});
    await tap('Stop studio');await action('Verify Studio is stopped',()=>until('stopped transport',()=>evaluate('document.querySelector(".studio-mode")?.textContent === "Stopped"')));
    evidence.checks.push('Launched the factory Pulse scene and observed the live and stopped transports');
    const name='Platform check android webview';
    await tap('Project');await tap('Session name');
    await action('Enter name with WebView IME protocol after native touch',async()=>{
      evidence.androidTextEntry = {method:'DevTools Input.insertText after ADB touchscreen focus'};
      const fieldProof=`(() => {
        const field=[...document.querySelectorAll('dialog[open] label')].find(l=>l.textContent.trim() === 'Session name')?.querySelector('input');
        if (!field) return null;
        return {focused:field===document.activeElement,value:field.value,selection:[field.selectionStart,field.selectionEnd],viewport:[innerWidth,innerHeight,visualViewport.width,visualViewport.height]};
      })()`;
      const initial=await until('native focus on project name',async()=>{const v=await evaluate(fieldProof);return v?.focused && v;});
      evidence.androidTextEntry.before=initial;
      await evaluate(`(() => {
        const field=document.activeElement;
        field.setSelectionRange(0,field.value.length);
        window.__qaTextEvents=[];
        for (const type of ['beforeinput','input']) field.addEventListener(type,e=>window.__qaTextEvents.push({type:e.type,trusted:e.isTrusted,inputType:e.inputType}),{once:true});
        return true;
      })()`);
      evidence.androidTextEntry.selection=await evaluate(fieldProof);
      await cd.insertText(name);
      evidence.androidTextEntry.after=await evaluate(fieldProof);
      await until('new field text',async()=>{const v=await evaluate(fieldProof);return v?.value===name;});
      evidence.androidTextEntry.events=await evaluate('window.__qaTextEvents');
      assert(evidence.androidTextEntry.events.some(e=>e.type==='input'&&e.trusted),'WebView did not report a trusted text input');
      await evaluate('document.activeElement?.blur(); true');
    });
    await tap('Save project');
    await action('Verify named save',()=>until('saved name in project list',()=>evaluate('[...document.querySelectorAll("dialog[open] .session-row")].some(e=>e.textContent.startsWith('+JSON.stringify(name)+'))')));
    await reload();await tap('Project');
    await action('Read reopened project name',()=>until('matching restored project name',()=>evaluate('document.querySelector("dialog[open] label input:not([type])")?.value === '+JSON.stringify(name))));
    evidence.checks.push('Tapped the project name on Android, entered it with WebView Input.insertText, saved by native touch and verified its restoration after reload');
  } catch(error) {
    evidence.androidFailure={stage,error:String(error.message??error)};
    if (cd) {
      try { evidence.androidFailure.document=await evaluate('({href:location.href,title:document.title,ready:document.readyState,body:document.body?.innerText.slice(0,2200),controls:[...document.querySelectorAll("dialog[open] button,#root .audio-button")].slice(0,20).map(e=>e.getAttribute("aria-label")||e.textContent)})',2300); } catch(e) { evidence.androidFailure.documentDiagnostic=String(e.message??e); }
    }
    throw Error('Android '+stage+': '+(error.message??error),{cause:error});
  } finally {
    cd?.close();
    if(fwd)await adb('forward','--remove','tcp:'+fwd).catch(()=>{});
    if(reversed){await adb('shell','am','force-stop',pkg).catch(()=>{});await adb('reverse','--remove','tcp:'+port).catch(()=>{});}
  }
}
