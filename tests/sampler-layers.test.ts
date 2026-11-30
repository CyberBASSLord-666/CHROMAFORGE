import assert from 'node:assert/strict';
import test from 'node:test';
import { InstrumentDSP, registerRecordedBank } from '../src/audio/instrument.js';
import { loadRecordedBank } from '../src/audio/recorded';
import { FACTORY_PRESETS, makeProject, parseProject } from '../src/model';
import { emptyPhrase } from '../src/loop/phrase';
import { defaultMidiSettings } from '../src/midi/settings';
import {
  applyUserInstrument, matchedUserZones, type UserInstrument, type UserSample, type UserZone,
} from '../src/model/userInstrument';

function sample(id: string, length: number, hz: number): UserSample {
  const pcm = Buffer.alloc(length * 2);
  for (let i = 0; i < length; i++)
    pcm.writeInt16LE(Math.round(8500 * Math.sin(i * 2 * Math.PI * hz / 16000)), 2 * i);
  return { id, name: id + '.wav', rate: 16000, frames: length, pcm: pcm.toString('base64') };
}
const a = sample('bell', 1000, 320), b = sample('bell2', 1000, 430);
const c = sample('body', 8000, 720), d = sample('body2', 8000, 820);
const zone: UserZone = { root: 60, lowKey: 0, highKey: 127, lowVelocity: 1, highVelocity: 127, sampleIds: [a.id,b.id] };
async function instrument(zones: UserZone[], mode: 'mono' | 'poly' = 'poly') {
  const bank: UserInstrument = { name:'Stacked pulses', samples:[a,b,c,d], zones };
  const patch = applyUserInstrument({...FACTORY_PRESETS[0],mode,attack:0.001,release:0.5,sustain:1,delay:0,chorus:0,reverb:0,drive:0},bank);
  const project = parseProject(makeProject('Layers',patch,emptyPhrase(),defaultMidiSettings()));
  assert.deepEqual(project.patch.userInstrument, patch.userInstrument);
  const loaded=await loadRecordedBank(patch.recordedBank!, project.patch.userInstrument);
  registerRecordedBank(loaded);
  const dsp=new InstrumentDSP(16000);
  dsp.apply({type:'patch', values:patch,instant:true});
  const strike=(id:string,note=60,velocity=.8)=>dsp.apply({type:'noteOn',id,source:'keys',note,velocity});
  const release=(id:string,note=60)=>dsp.apply({type:'noteOff',id,source:'keys',note});
  return {bank,loaded,dsp,strike,release};
}

test('independent layer membership, gain, round robins and sample exhaustion survive project replay', async () => {
  const top={...zone,layer:2,sampleIds:[c.id,d.id],lowVelocity:64, gainDb:-6};
  const overlap={...top,root:67,lowKey:65};
  const {bank,loaded,dsp,strike,release}=await instrument([zone,top,overlap]);
  for(const note of [0,60,64,65,66,67,127]) for(const vel of [1,63,64,127]) {
    assert.deepEqual(dsp.recordedZones(note,vel/127).map((z:{root:number})=>z.root),
      matchedUserZones(bank,note,vel).map(z=>z.root));
  }
  strike('quiet',60,.2);
  strike('both');
  const v=dsp.voices.at(-1);
  assert.deepEqual(v.recordingLayers.map((s:{take:unknown})=>s.take),[loaded.zones[0].takes[1],loaded.zones[1].takes[0]]);
  const q=37;
  for(const s of v.recordingLayers) s.position=q;
  const expected = (loaded.zones[0].takes[1].pcm[q]+loaded.zones[1].takes[0].pcm[q]*10**(-6/20))/32768;
  assert.ok(Math.abs(dsp.recordedSample(v)-expected)<1e-10);
  for(const s of v.recordingLayers) s.position=s.start;
  const buffer=new Float32Array(1600);
  dsp.render(buffer,new Float32Array(1600),0);
  assert.ok(v.recordingLayers[0].done);
  assert.equal(v.recordingLayers[1].done,false);
  assert.equal(v.held,true);
  assert.ok(buffer.subarray(1200).some(value=>Math.abs(value)>0.001));
  release('both'); strike('again');
  assert.deepEqual(dsp.voices.at(-1).recordingLayers.map((s:{take:unknown})=>s.take),
    [loaded.zones[0].takes[0],loaded.zones[1].takes[1]]);
});

test('sustain and continuous loops use their own inner bounds; pedal up releases only the sustain loop into its tail', async()=>{
  const sustained={...zone,sampleIds:[c.id],loop:true,loopStart:.2,loopEnd:.4,start:.1,end:.89};
  const continuous={...sustained,layer:2,loopMode:'continuous' as const};
  const {dsp,strike,release}=await instrument([sustained,continuous]);
  strike('stack');
  const v=dsp.voices[0];
  assert.deepEqual(v.recordingLayers.map((s:{position:number})=>s.position),[800,800]);
  for(const src of v.recordingLayers) assert.deepEqual([src.start,src.loopStart,src.loopEnd,src.end],[800,1600,3199,7119]);
  const run=(n:number,time:number)=>dsp.render(new Float32Array(n),new Float32Array(n),time);
  run(5500,0);
  dsp.apply({type:'sustain',source:'keys',value:1}); release('stack');
  run(3600,5500); assert.equal(v.held,true);
  for(const src of v.recordingLayers) assert.ok(src.position>=1600 && src.position<=3200);
  dsp.apply({type:'sustain',source:'keys',value:0}); run(3800,9100);
  assert.ok(v.recordingLayers[0].position>3200);
  assert.ok(v.recordingLayers[1].position>=1600 && v.recordingLayers[1].position<=3200);
  run(6000,12900);assert.equal(dsp.voices.length,0);
});

test('an eight-layer chord keeps the 16-note voice budget, releases and panics together',async()=>{
  const zones=Array.from({length:8},(_,i)=>({...zone,layer:i+1,loop:true}));
  const {dsp,strike,release}=await instrument(zones);
  for(let i=0;i<48;i++) strike('n'+i,40+i%32);
  assert.equal(dsp.voices.filter((v:{held:boolean})=>v.held).length,16);
  assert.ok(dsp.voices.length<=20);
  assert.ok(dsp.voices.every((v:{recordingLayers:unknown[]})=>v.recordingLayers.length===8));
  let l=new Float32Array(1024);dsp.render(l,new Float32Array(l.length),0);
  assert.ok(l.every(Number.isFinite));
  for(let i=0;i<48;i++) release('n'+i,40+i%32);
  dsp.apply({type:'panic'}); assert.equal(dsp.voices.length,0);
  l=new Float32Array(512); dsp.render(l,new Float32Array(l.length),1024);
  assert.ok(l.subarray(450).every(x=>x===0));
});
