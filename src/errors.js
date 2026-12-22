// One error type with a stable code the UI can switch on, plus a human message that says what to do next.
export class LabError extends Error {
  constructor(code, message, status = 400, detail = undefined) {
    super(message);
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
  toJSON() {
    return { code: this.code, message: this.message, detail: this.detail };
  }
}

export const Err = {
  ollamaDown: (url) => new LabError('OLLAMA_DOWN', `Ollama isn't answering at ${url}. Start it (run "ollama serve" or open the Ollama app), then retry.`, 503),
  modelMissing: (model) => new LabError('MODEL_MISSING', `Model "${model}" isn't installed. Pull it with "ollama pull ${model}" or pick another model.`, 404, { model }),
  outOfMemory: (msg) => new LabError('OUT_OF_MEMORY', `The GPU ran out of memory: ${msg}. Lower the context size, free the GPU, or pick a smaller model.`, 507),
  streamCut: (why) => new LabError('STREAM_CUT', `The model stream stopped before finishing (${why}). Partial output was kept.`, 502),
  noTools: (model) => new LabError('MODEL_NO_TOOLS', `Model "${model}" can't call tools. Pick a model with tool support or turn this agent's tools off.`, 422, { model }),
  badToolCalls: (n) => new LabError('BAD_TOOL_CALLS', `The model sent ${n} malformed tool calls in a row, so the run was stopped.`, 422),
  wouldSpill: (fit) => new LabError('WOULD_SPILL', `This needs about ${(fit.needMiB / 1024).toFixed(1)} GB but only ${(fit.availableMiB / 1024).toFixed(1)} GB of VRAM is free, so ${(fit.spillMiB / 1024).toFixed(1)} GB would spill to CPU and run slowly. Lower the context, pick a smaller model, or allow the spill.`, 409, fit),
  gpuPaused: () => new LabError('GPU_PAUSED', 'The GPU queue is paused (the card was freed for gaming). Resume the queue to run this.', 409),
  stopped: () => new LabError('STOPPED', 'Stopped.', 499),
  notFound: (what) => new LabError('NOT_FOUND', `${what} not found.`, 404),
  invalid: (msg) => new LabError('INVALID', msg, 400),
  pathRejected: (msg) => new LabError('PATH_REJECTED', msg, 403),
};

export const isAbort = (e) => e?.name === 'AbortError' || e?.code === 'STOPPED' || e?.code === 'ABORT_ERR';
