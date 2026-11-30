// Raw mic capture through an AudioWorklet, stamped with the AudioContext time of the first block.
const WK = `class Cap extends AudioWorkletProcessor{constructor(){super();this.on=true;this.port.onmessage=()=>{this.on=false}}
process(inputs){const ch=inputs[0]&&inputs[0][0];if(this.on&&ch&&ch.length){const d=new Float32Array(ch);this.port.postMessage({t:currentTime,d},[d.buffer])}return this.on}}
registerProcessor('bars-cap',Cap);`;
const loaded = new WeakSet();

export async function openMic(ctx) {
  if (!loaded.has(ctx)) {
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WK], { type: 'application/javascript' })));
    loaded.add(ctx);
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
  });
  const src = ctx.createMediaStreamSource(stream), tr = stream.getAudioTracks()[0];
  const inLatency = (tr.getSettings && tr.getSettings().latency) || 0.01;
  return { src, stream, inLatency, close() { stream.getTracks().forEach(t => t.stop()); try { src.disconnect(); } catch {} } };
}

export function capture(ctx, mic) {
  const node = new AudioWorkletNode(ctx, 'bars-cap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
  const sink = ctx.createGain(); sink.gain.value = 0;
  mic.src.connect(node); node.connect(sink).connect(ctx.destination);
  const chunks = []; let t0 = null, len = 0, peak = 0;
  node.port.onmessage = e => {
    const { t, d } = e.data;
    if (t0 === null) t0 = t;
    chunks.push(d); len += d.length;
    for (let i = 0; i < d.length; i += 4) { const a = Math.abs(d[i]); if (a > peak) peak = a; }
  };
  return {
    get seconds() { return len / ctx.sampleRate; },
    level() { const p = peak; peak *= 0.6; return p; },
    stop() {
      return new Promise(res => {
        node.port.postMessage('stop');
        setTimeout(() => {
          try { mic.src.disconnect(node); node.disconnect(); sink.disconnect(); } catch {}
          const out = new Float32Array(len); let o = 0;
          for (const c of chunks) { out.set(c, o); o += c.length; }
          res({ data: out, t0: t0 ?? ctx.currentTime, sr: ctx.sampleRate });
        }, 80);
      });
    },
  };
}
