import { expressionBytes, resetMember, selectRpn } from '../midi/mpeWire';
import { ascii, EXPORT_CC, setBendRange, Track, trackName, writeMessage, type PartEvent } from './smf';

export const MPE_AUTOMATION_CC = { ...EXPORT_CC, cutoff: 14 }; // CC74 is reserved for MPE slide.

type Dimension = 'pitch' | 'pressure' | 'slide';
type Address = { bank:number; channel:number; note:number; down:boolean };
type Routed = { item:PartEvent; channel:number };

export const usesMpe = (events: PartEvent[]) => events.some(({event}) =>
  event.type === 'noteExpression' || event.type === 'zoneExpression');

function expression(track: Track, tick: number, channel:number, dimension:Dimension, value:number, range:number) {
  track.event(tick, expressionBytes(channel, dimension, value, range));
}

/** Quantized input may put a staccato release on its own attack tick. Give each
 * gesture an independent identity before shifting that release by one wire tick. */
function wireOrder(events: PartEvent[]) {
  const gestures = new Map<string, { id: string; tick: number }>();
  let serial = 0;
  return events.map((item, order) => {
    const event = item.event;
    if (event.type === 'noteOn') gestures.set(event.id, { id: String(++serial), tick: item.tick });
    if (event.type === 'noteOn' || event.type === 'noteOff' || event.type === 'noteExpression') {
      const gesture = gestures.get(event.id);
      if (gesture) return {
        ...item, order, event: { ...event, id: gesture.id },
        tick: event.type === 'noteOff' ? Math.max(item.tick, gesture.tick + 1) : item.tick,
      };
    }
    return { ...item, order };
  }).sort((a,b) => a.tick-b.tick || a.order-b.order);
}

/** A physical MPE zone occupies its own port. Keep each member reserved through pedal-up
 * so a retrigger or a bend on a new key cannot change a sounding released voice. */
export function mpeTracks(
  events:PartEvent[], firstPort:number, name:string, patchBend:number,
  setup?: (track:Track, master:number)=>void,
):Track[] {
  const active = new Map<string,Address>();
  const banks: {used:Set<number>; size:number; notes:Routed[]}[] = [];
  const common:PartEvent[] = [];
  let pedal=false, memberRange=48, masterRange=Math.max(2,patchBend);
  function release(id:string, a:Address) { banks[a.bank].used.delete(a.channel); active.delete(id); }
  for (const [order, old] of wireOrder(events).entries()) {
    const item={...old,order}, e=item.event;
    if (e.type==='noteOn') {
      let bank=banks.findIndex(b=>b.used.size<15);
      if (bank<0) { bank=banks.length; if(firstPort+bank>127)throw Error('This performance exceeds the 128 MIDI port limit.');
        banks.push({used:new Set(),size:0,notes:[]}); }
      const b=banks[bank];
      let channel=1; while(b.used.has(channel)) channel++;
      b.used.add(channel); b.size=Math.max(b.size,channel);
      active.set(e.id,{bank,channel,note:e.note,down:true});
      b.notes.push({item,channel});
    } else if (e.type==='noteOff'||e.type==='noteExpression') {
      const a=active.get(e.id);
      if (!a) continue;
      banks[a.bank].notes.push({item,channel:a.channel});
      if (e.type==='noteOff') {a.down=false;if(!pedal)release(e.id,a);}
      else if(e.dimension==='pitch') memberRange=Math.max(memberRange,Math.ceil(Math.abs(e.value)));
    } else {
      common.push(item);
      if (e.type==='sustain') {
        pedal=e.value>=0.5;
        if (!pedal)for(const [id,a] of active)if(!a.down)release(id,a);
      } else if(e.type==='zoneExpression' && e.dimension==='pitch')
        masterRange=Math.max(masterRange,Math.ceil(Math.abs(e.value)));
    }
  }
  if(memberRange>96||masterRange>96)throw Error('An MPE MIDI pitch lane supports up to 96 semitones in either direction.');
  if(common.length*banks.length + events.length > 250000)throw Error('Thin dense MPE automation or split the MIDI export into shorter parts.');
  return banks.map((b,idx)=>{
    const track=new Track();
    trackName(track,name+(idx?' / MPE zone '+(idx+1):''),firstPort+idx);
    selectRpn(0, 6, b.size, bytes => track.event(0, bytes));
    setBendRange(track,0,masterRange,96);
    for(let ch=1;ch<=b.size;ch++)setBendRange(track,ch,memberRange,96);
    const targets = new Set(common.flatMap(item => item.event.type === 'automation' ? [item.event.target] : []));
    if (targets.size)
      track.meta(0, 1, ascii([...targets].map(t => 'CC'+MPE_AUTOMATION_CC[t]+'='+t).join(', ')));
    setup?.(track,0);
    let n=0,c=0;
    while(n<b.notes.length||c<common.length) {
      const member=n<b.notes.length&&(c===common.length||b.notes[n].item.order<common[c].order);
      const {item,channel}=member?b.notes[n++]:{item:common[c++],channel:0};
      const e=item.event;
      if(e.type==='noteOn') {
        resetMember(channel, bytes => track.event(item.tick, bytes));
      }
      if(e.type==='noteExpression'||e.type==='zoneExpression')
        expression(track,item.tick,channel,e.dimension,e.value,member?memberRange:masterRange);
      else if(e.type==='bend')expression(track,item.tick,0,'pitch',e.value*patchBend,masterRange);
      else if(e.type==='automation') track.event(item.tick,[0xb0|channel, MPE_AUTOMATION_CC[e.target], Math.round(e.value*127)]);
      else writeMessage(track,item,channel);
    }
    return track;
  });
}
