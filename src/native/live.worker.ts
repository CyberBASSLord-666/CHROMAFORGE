// A single ordered, authenticated socket streams directly between the audio thread and desktop.
import { NativeAutomationPlans, type NativeFrameAutomation } from './automation';
type Block = { type: 'block'; sequence: number; frame: number; packet: ArrayBuffer; underruns: number };
type Open = {
  type: 'open';
  port: MessagePort;
  id: string;
  frames: number;
  lead: number;
  authorization: string;
};
let controls: Record<string, number> = {};
const automation = new NativeAutomationPlans();

function connect({ port, id, frames, lead, authorization }: Open) {
  const socket = new WebSocket('ws://' + self.location.host + '/native/v1/live/stream');
  socket.binaryType = 'arraybuffer';
  const pending = new Map<number, number>();
  let closed = false,
    last = 0,
    peak = 0,
    underruns = 0,
    blocks = 0,
    edits = 0;
  function fail(message: string) {
    if (closed) return;
    closed = true;
    port.close();
    socket.close();
    self.postMessage({ type: 'error', message });
  }
  socket.onopen = () => socket.send(JSON.stringify({ id, authorization }));
  socket.onerror = () => fail('The local audio stream disconnected. Restart live monitoring.');
  socket.onclose = () => fail('The local audio stream ended. Restart live monitoring.');
  socket.onmessage = ({ data }) => {
    if (closed) return;
    try {
      if (typeof data === 'string') {
        const ack = JSON.parse(data);
        if (ack.error) fail(ack.error);
        else if (ack.ready) self.postMessage({ type: 'ready' });
        else if (ack.applied) edits++;
        return;
      }
      if (!(data instanceof ArrayBuffer) || data.byteLength !== 4 + 8 * frames)
        throw Error('The native return sent an invalid block.');
      const sequence = new DataView(data).getUint32(0, true);
      const began = pending.get(sequence);
      if (began === undefined) throw Error('The native return lost synchronization.');
      pending.delete(sequence);
      const pcm = data.slice(4);
      for (const sample of new Float32Array(pcm)) peak = Math.max(peak, Math.abs(sample));
      port.postMessage({ type: 'audio', pcm, sequence }, [pcm]);
      blocks++;
      const now = performance.now();
      if (now - last > 250) {
        self.postMessage({
          type: 'status',
          stats: { roundTrip: now - began, underruns, peak, blocks, edits },
        });
        last = now;
        peak = 0;
      }
    } catch (error) {
      fail(error instanceof Error ? error.message : 'Unreadable native audio.');
    }
  };
  port.onmessage = ({ data }: { data: Block | { type: 'failure' } }) => {
    if (closed) return;
    if (data.type === 'failure' || pending.size >= Math.max(16, lead * 3)) {
      fail('Live processing missed its audio deadline. Try a larger buffer or a lighter plug-in.');
      return;
    }
    if (Object.keys(controls).length) {
      socket.send(JSON.stringify(controls));
      controls = {};
    }
    const events = automation.events(data.frame, frames);
    if (events.length) {
      const message = JSON.stringify({ schedule: { sequence: data.sequence, events } });
      if (new TextEncoder().encode(message).length > 256 * 1024) {
        fail('Native automation is too dense for one audio block. Spread its points or use fewer lanes.');
        return;
      }
      socket.send(message);
    }
    underruns = data.underruns;
    pending.set(data.sequence, performance.now());
    socket.send(data.packet);
  };
}
self.onmessage = ({
  data,
}: {
  data: Open | { type: 'controls'; delta: Record<string, number> } | { type: 'automation'; value: NativeFrameAutomation; at: number; restore: Record<string, number> };
}) => {
  if (data.type === 'open') connect(data);
  else if (data.type === 'automation') automation.replace(data.at, data.value, data.restore);
  else Object.assign(controls, data.delta);
};
