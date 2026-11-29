import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
const out=process.env.ORCA_EVIDENCE, time=()=>new Date().toISOString();
const log={sourceZip:process.env.ZIP_SHA, releaseRun:process.env.RELEASE_RUN, events:[], errors:[], pointerEvents:0};
const press=(key)=>execFileSync('xdotool',['key','--clearmodifiers',key]);
const hold=async (key,ms)=>{execFileSync('xdotool',['keydown',key]);await new Promise(r=>setTimeout(r,ms));execFileSync('xdotool',['keyup',key]);};
function note(label,more={}){log.events.push({label,time:time(),...more});console.log(label)}
const browser=await chromium.launch({executablePath:'/opt/google/chrome/chrome',headless:false,args:['--force-renderer-accessibility=complete','--no-first-run','--no-default-browser-check','--disable-gpu','--disable-dev-shm-usage'],env:{...process.env,PULSE_SINK:'cf_synth'}});
const page=await browser.newPage({viewport:{width:1360,height:820},acceptDownloads:true});
page.on('pageerror',e=>log.errors.push(e.message));page.setDefaultTimeout(8000);
await page.addInitScript(()=>{window.__qaPointerEvents=0;document.addEventListener('pointerdown',()=>window.__qaPointerEvents++,true)});
const button=(name)=>page.getByRole('button',{name,exact:true});
const activeInfo=()=>page.evaluate(()=>({node:document.activeElement?.tagName, name:document.activeElement?.getAttribute('aria-label')??document.activeElement?.textContent?.trim().slice(0,80),document:document.hasFocus()}));
async function seek(locator,desc,{back=false,max=200}={}){
  const status=await locator.isVisible();assert.ok(status,desc+' visible');
  for(let i=0;i<=max;i++){
    if(await locator.evaluate(el=>el===document.activeElement)){note('Focused '+desc,{tabs:i,back,focus:await activeInfo()});await page.waitForTimeout(850);return}
    if(i===max)break;
    press(back?'shift+Tab':'Tab');await page.waitForTimeout(55);
  }
  throw Error('Could not keyboard-focus '+desc+'; last focus '+JSON.stringify(await activeInfo()));
}
async function spokenCommand(label){
  const speechPath=join(process.env.RUNNER_TEMP,'orca-debug.log');
  const before=readFileSync(speechPath,'utf8').length;
  press('ctrl+k');
  const dialog=page.getByRole('dialog',{name:'Find a command'}),search=dialog.getByRole('searchbox',{name:'Search commands'});
  await search.waitFor();
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Search commands');
  // A musician listens for the search field before speaking or typing. AT-SPI
  // asynchronously switches Orca from browse mode into text-entry mode.
  let announced=false;
  for(let i=0;i<60;i++){
    const lines=readFileSync(speechPath,'utf8').slice(before).split('\n');
    if(lines.some(l=>l.includes('SPEECH OUTPUT:') && l.includes('Search commands'))){announced=true;break;}
    await page.waitForTimeout(100);
  }
  assert.ok(announced,'Orca must announce the command search entry');
  await page.waitForTimeout(500);
  execFileSync('xdotool',['type','--clearmodifiers','--delay','110',label]);
  assert.equal(await search.inputValue(),label,'Keystrokes must reach OS text-entry mode');
  press('Tab');
  await page.waitForFunction(text=>document.activeElement?.tagName==='BUTTON' && document.activeElement.textContent.startsWith(text),label);
  note('Spoken command '+label,{tabs:1,focus:await activeInfo()});
  await page.waitForTimeout(900);
  press('Return');await dialog.waitFor({state:'hidden'});
}
try{
  await page.goto('http://127.0.0.1:4317');await button('Start audio').waitFor();await page.bringToFront();await page.waitForTimeout(900);
  log.version=browser.version();log.window=execFileSync('xdotool',['getactivewindow','getwindowname'],{encoding:'utf8'}).trim();
  await seek(button('Learn'),'Learn');press('Return');await button('Close lessons').waitFor();await page.waitForTimeout(600);
  await seek(page.getByRole('searchbox',{name:'Search lessons'}),'Search lessons');execFileSync('xdotool',['type','--clearmodifiers','--delay','120','WAV']);await page.waitForTimeout(500);
  assert.equal(await page.getByRole('searchbox',{name:'Search lessons'}).inputValue(),'WAV');
  await seek(button('Close lessons'),'Close lessons',{back:true,max:30});press('Return');await button('Close lessons').waitFor({state:'hidden'});await page.waitForTimeout(250);assert.ok(await button('Learn').evaluate(e=>e===document.activeElement));note('Lesson opener regained keyboard focus');
  await seek(button('Start audio'),'Start audio');
  await spokenCommand('Record WAV');await button('Finish WAV').waitFor();await page.waitForTimeout(300);
  await spokenCommand('Focus playable keys');
  const key=page.locator('button[data-pitch]').first();const label=await key.getAttribute('aria-label');
  assert.ok(await key.evaluate(el=>el===document.activeElement));note('Reached first playable key after one command-result Tab',{label});
  await page.waitForTimeout(900);await hold('Return',700);await page.waitForTimeout(180);
  const first=page.waitForEvent('download');await spokenCommand('Finish WAV');await (await first).saveAs(join(out,'performed.wav'));
  const dialog=page.getByRole('dialog',{name:'Your WAV recording'});await dialog.waitFor();const link=dialog.getByRole('link',{name:'Download WAV',exact:true});
  await page.waitForFunction(()=>document.activeElement?.matches('a.wav-receipt-download'));
  const announcedFile=await link.evaluate(el=>document.getElementById(el.getAttribute('aria-describedby'))?.textContent);
  assert.ok(announcedFile?.endsWith('.wav'),'The initially focused download must identify the recording');
  note('Download has keyboard focus and identifies file',{filename:announcedFile});
  await seek(link,'Download WAV',{max:0});const copy=page.waitForEvent('download');press('Return');await (await copy).saveAs(join(out,'retrieved.wav'));
  const a=readFileSync(join(out,'performed.wav')),b=readFileSync(join(out,'retrieved.wav'));assert.deepEqual(a,b);assert.equal(a.toString('ascii',0,4),'RIFF');
  const rate=a.readUInt32LE(24);const channels=a.readUInt16LE(22);assert.equal(a.readUInt16LE(34),16);assert.equal(channels,2);
  let energy=0,peak=0;for(let i=44;i<a.length;i+=2){const sample=a.readInt16LE(i)/32768;energy+=sample**2;peak=Math.max(peak,Math.abs(sample))}
  const rms=Math.sqrt(energy/((a.length-44)/2));assert.ok(peak>0.015&&rms>0.001,'Musical output too quiet '+JSON.stringify({peak,rms}));note('Original and retrieved musical WAV match',{rate,channels,frames:(a.length-44)/4,rms,peak,sha256:createHash('sha256').update(a).digest('hex')});
  press('Escape');await dialog.waitFor({state:'hidden'});await page.waitForTimeout(500);
  const returned=await activeInfo();note('After receipt closed',{focus:returned});
  assert.ok(await key.evaluate(el=>el===document.activeElement),'The original playable key must regain focus after the recording receipt');
  log.pointerEvents=await page.evaluate(()=>window.__qaPointerEvents);assert.equal(log.pointerEvents,0);assert.deepEqual(log.errors,[]);log.outcome='passed';
}catch(e){log.outcome='failed';log.failure=e.stack || String(e);console.log(log.failure);process.exitCode=1}
finally{log.lastFocus=await activeInfo().catch(()=>null);await page.screenshot({path:join(out,'last-screen.png')}).catch(()=>{});await browser.close();writeFileSync(join(out,'workflow.json'),JSON.stringify(log,null,2))}
