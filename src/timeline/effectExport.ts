import { BounceCapture, bounceModule } from '../studio/bounce';
import { loadRenderDocument } from '../studio/renderDocument';
import { measureProductionEffectLatency, registerProductionEffects } from '../audio/trackEffects';
import { TimelineAudioGraph, timelineLatencyFrames } from './audioGraph';
import { MIX_RATE } from './dsp';
import { RenderStream, type TimelineExportOptions } from './render';
import type { TimelineState } from './model';

class RenderPolicyError extends Error {}

/** Source PCM and encoded WAV data stay in bounded windows. The browser owns
 * one mono offline clock buffer; allocation failures leave the document intact. */
async function render(Context: typeof OfflineAudioContext, timeline: TimelineState,
  options: TimelineExportOptions) {
  const reader = new RenderStream(timeline, options.trackId);
  const abort = () => options.signal?.throwIfAborted();
  const closeReader = () => reader.close();
  options.signal?.addEventListener('abort', closeReader, { once: true });
  let ctx: OfflineAudioContext | undefined, graph: TimelineAudioGraph | undefined;
  let capture: BounceCapture | undefined, completion: Promise<AudioBuffer> | undefined;
  try {
    abort();
    options.onProgress?.(0);
    const calibration = await measureProductionEffectLatency(MIX_RATE);
    abort();
    const padding = timelineLatencyFrames(timeline, calibration, options.trackId), total = reader.total + padding;
    try { ctx = new Context(1, total, MIX_RATE); }
    catch { throw Error('The browser could not allocate this offline audio clock. Export a shorter Timeline or close other audio tabs and retry.'); }
    if (!ctx.audioWorklet) throw new RenderPolicyError('Offline audio processing is unavailable in this document.');
    try {
      await Promise.all([ctx.audioWorklet.addModule(bounceModule), registerProductionEffects(ctx)]);
    } catch (error) {
      if (/securityerror|cross.origin|content security policy|access control|notallowederror/i.test(String(error)))
        throw new RenderPolicyError(String(error));
      throw error;
    }
    abort();
    const precision = options.trackId ? 'float32' : options.precision ?? 'pcm16';
    capture = new BounceCapture(ctx, total, precision, padding, precision !== 'float32');
    graph = new TimelineAudioGraph(ctx, timeline, capture.node, options.trackId);
    if (graph.latencyFrames !== padding) throw Error('The Timeline insert latency changed while preparing the export. Retry the render.');
    let position = 0;
    const queue = async () => {
      while (position < reader.total && position / MIX_RATE < ctx!.currentTime + 0.75) {
        const count = Math.min(16384, reader.total - position);
        const rows = await reader.readTracks(position, count);
        abort();
        graph!.queue(rows, position, count, position / MIX_RATE);
        position += count;
      }
    };
    await queue();
    let next = 8192;
    let gate = next < total - 128 ? ctx.suspend(next / MIX_RATE) : undefined;
    completion = ctx.startRendering();
    while (gate) {
      await Promise.race([gate, completion]);
      abort();
      capture.check();
      await queue();
      options.onProgress?.(Math.min(0.99, ctx.currentTime * MIX_RATE / total));
      next += 8192;
      gate = next < total - 128 ? ctx.suspend(next / MIX_RATE) : undefined;
      await ctx.resume();
    }
    await completion;
    abort();
    const wav = await capture.result(options.signal);
    options.onProgress?.(1);
    return wav;
  } finally {
    options.signal?.removeEventListener('abort', closeReader);
    reader.close();
    graph?.dispose();
    capture?.dispose();
    if (completion && ctx) {
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      await completion.catch(() => {});
    }
  }
}

export async function exportTimelineEffects(timeline: TimelineState, options: TimelineExportOptions) {
  options.signal?.throwIfAborted();
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.setAttribute('aria-hidden', 'true');
  try {
    const Context = await loadRenderDocument(frame, options.signal);
    if (Context && Context !== OfflineAudioContext) {
      try { return await render(Context, timeline, options); }
      catch (error) { if (!(error instanceof RenderPolicyError)) throw error; }
    }
    return await render(OfflineAudioContext, timeline, options);
  } finally { frame.remove(); }
}
