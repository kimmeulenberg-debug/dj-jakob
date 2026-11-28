/* Web Worker: voert de analyse uit zodat de pagina soepel blijft */
importScripts('dj-core.js');

self.onmessage = function (e) {
  const { id, samples, sampleRate, bpmHint } = e.data;
  try {
    const result = DJCore.analyze(samples, sampleRate, {
      bpmHint: bpmHint || null,
      onProgress: (stage, frac) => self.postMessage({ id, type: 'progress', stage, frac }),
    });
    self.postMessage({ id, type: 'done', result }, [result.waveform.buffer]);
  } catch (err) {
    self.postMessage({ id, type: 'error', message: String((err && err.message) || err) });
  }
};
