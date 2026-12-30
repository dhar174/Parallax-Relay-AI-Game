// The caption clock never waits for this controller.
export const VOICE_ROLES = ['SPECTRA', 'PYRA', 'FLUX'];
export const PREVIEWS = {
  SPECTRA: 'I can see the far platform.',
  PYRA: 'Heat is clear. Ready to move.',
  FLUX: 'Right bridge powered.',
};
export const DEADLINES = {
  local: {auto: 450, manual: 1800, preview: 1800, remaining: 650},
  openai: {auto: 3000, manual: 4200, preview: 4200, remaining: 400},
};
const utteranceLimit = text => Math.min(30000, Math.max(3500, 1600 + Array.from(text).length * 110));
// The backend caps complete OpenAI WAVs at 30 seconds. Planning has a separate stall watchdog.
const PLANNING_PLAYBACK_LIMIT = 32000;
const plainText = text => typeof text === 'string' && text.trim() && !/[<>]/.test(text);

export class SpeechPlayback {
  constructor({status = () => {}, now = () => performance.now(),
    later = (callback, delay) => setTimeout(callback, delay), clear = id => clearTimeout(id),
    isCurrent = () => true} = {}) {
    Object.assign(this, {status, now, later, clear, isCurrent});
    this.volume = 0.7;
    this.muted = false;
    this.enabled = false;
    this.isolated = new WeakSet();
  }

  cancel(source, played = false) {
    const active = this.active;
    if (!active || (source && active.source !== source)) return;
    this.active = null;
    this.clear(active.timer);
    try {
      if (active.handle?.cancel() === false) this.settling = active.adapter;
    }
    catch {
      this.isolated.add(active.adapter);
      if (active.adapter.isSettling) this.settling = active.adapter;
      this.status('This voice engine did not stop safely. Reload the spectator to recover.');
    }
    active.settled?.(played && active.started);
  }

  outputStillSettling(source) {
    if (!this.settling) return false;
    if (!this.settling.isSettling()) {
      this.settling = null;
      return false;
    }
    if (source !== 'auto') this.status('The local voice engine is still stopping. Retry when it is idle.');
    return true;
  }

  setVolume(value) {
    this.volume = value;
    if (!value) this.cancel();
    else if (this.active?.started && this.active.handle?.volume?.(value) === false) {
      this.status('This voice will use the new volume on the next line.');
    }
  }

  caption(entry, remaining, adapter) {
    const key = entry && JSON.stringify([entry.viewerSession, entry.sourceId, entry.runId, entry.seq]);
    if (key === this.captionKey) return;
    this.captionKey = key;
    this.cancel('auto');
    if (!entry || !adapter || this.active) return;
    this.play('auto', entry, adapter, remaining);
  }

  play(source, entry, adapter, remaining = () => Infinity, {settled, authorize} = {}) {
    if (!this.enabled || this.muted || !this.volume || !adapter || !entry) return;
    if (this.isolated.has(adapter)) {
      if (source !== 'auto') this.status('This voice engine is unavailable until the spectator reloads.');
      return;
    }
    if (source === 'preview' && this.active?.source === 'manual') return;
    if (source !== 'preview' && !this.isCurrent(entry)) return;
    if (!plainText(entry.text)) {
      if (source !== 'auto') this.status('This line contains markup and remains available as text.');
      return;
    }
    const limits = DEADLINES[adapter.id];
    const captionBound = source === 'auto' && adapter.id === 'openai';
    const available = source === 'auto' ? remaining() : Infinity;
    const startDelay = captionBound ? Math.min(limits.auto, available - limits.remaining) :
      limits[source === 'planning' ? 'manual' : source];
    if (available < limits.remaining || startDelay <= 0) return;
    if (this.outputStillSettling(source)) return;
    this.cancel();
    if (this.isolated.has(adapter) || this.outputStillSettling(source)) return;
    const cutoff = this.now() + startDelay;
    const elapsed = () => this.now() >= cutoff ||
      (source === 'auto' && remaining() < limits.remaining);
    const active = {source, entry, adapter, started: false, settled};
    this.active = active;
    const current = () => this.active === active && (source === 'preview' || this.isCurrent(entry));
    const stop = (message, played = false) => {
      if (!current()) return;
      this.cancel(undefined, played);
      this.status(message);
    };
    const start = () => {
      if (!current()) return false;
      if (active.started) return true;
      if (elapsed()) {
        stop('Voice skipped. Audio was too late.');
        return false;
      }
      active.started = true;
      this.clear(active.timer);
      const allowance = source === 'planning' ? PLANNING_PLAYBACK_LIMIT : utteranceLimit(entry.text);
      const captionTime = captionBound ? remaining() : Infinity;
      const finishStatus = captionTime <= allowance ?
        'Automatic speech ended with the caption.' : 'Speech stopped after its time limit.';
      active.timer = this.later(() => stop(finishStatus), Math.min(allowance, captionTime));
      this.status(entry.role + ' · ' + {manual: 'Reading selected line', preview: 'Voice preview',
        auto: 'Speaking caption', planning: 'Speaking planning line'}[source]);
      return true;
    };
    active.timer = this.later(() => stop('Voice skipped. Audio did not start in time.'), startDelay);
    try {
      active.handle = adapter.start({entry, source, ready: () => current() && !elapsed(), start, authorize,
        volume: () => this.volume,
        finished: () => stop('Voices ready.', true), failed: message => stop(message || 'No audio played. Text is available.')});
      if (!current()) active.handle?.cancel();
    } catch {
      stop('Speech engine unavailable. Text is available.');
    }
    return true;
  }
}

export function localVoices(engine) {
  try {
    return (engine?.getVoices() || []).filter(voice => voice.localService === true && voice.voiceURI);
  } catch { return []; }
}

const LOCAL_STYLE = {
  SPECTRA: {rate: 0.94, pitch: 1}, PYRA: {rate: 1.08, pitch: 1.08}, FLUX: {rate: 1.03, pitch: 0.87},
};

export function localAdapter(engine, Utterance, voiceFor) {
  let unsettled = false;
  return {
    id: 'local',
    isSettling: () => Boolean(engine.speaking || engine.pending),
    start(callbacks) {
      const {entry, ready, start, finished, failed, volume} = callbacks;
      const voice = localVoices(engine).find(voice => voice.voiceURI === voiceFor(entry.role));
      if (!Utterance || !voice) {
        failed('No selected local voice is available for ' + entry.role + '.');
        return;
      }
      if (engine.speaking || engine.pending) {
        failed(unsettled ? 'Local engine is still stopping. Try again when it is idle.' : 'The local voice engine is busy.');
        return;
      }
      unsettled = false;
      if (!ready()) return;
      const utterance = new Utterance(entry.text);
      Object.assign(utterance, LOCAL_STYLE[entry.role], {voice, lang: voice.lang, volume: volume()});
      let ended = false;
      utterance.onstart = () => { if (!ended) start(); };
      utterance.onend = () => { ended = true; finished(); };
      utterance.onerror = () => { ended = true; failed('Local voice could not play. Text is available.'); };
      engine.speak(utterance);
      return {
        cancel() {
          utterance.onstart = utterance.onend = utterance.onerror = null;
          if (ended) return;
          ended = true;
          // Mark the driver as unsettled even if cancel() throws.
          unsettled = true;
          engine.cancel();
          unsettled = engine.speaking || engine.pending;
          return !unsettled;
        },
        volume(next) {
          utterance.volume = next;
          return false;
        },
      };
    },
  };
}

export function openAIAdapter(synthesize, createAudio = url => new Audio(url)) {
  let inflight = false;
  return {
    id: 'openai',
    start(callbacks) {
      const {entry, source, ready, start, finished, failed, volume, authorize} = callbacks;
      if (inflight) {
        if (source !== 'auto') failed('The last OpenAI request is still settling. Retry shortly.');
        else failed('OpenAI is still settling. This caption was skipped.');
        return;
      }
      let canceled = false, audio, url;
      const dispose = () => {
        if (audio) {
          audio.onplaying = audio.onended = audio.onerror = null;
          audio.muted = true;
          audio.pause();
          audio.removeAttribute('src');
          audio.load();
        }
        if (url) URL.revokeObjectURL(url);
        audio = url = null;
      };
      inflight = true;
      let acquisition;
      void (async () => {
        try {
          // Leave fetch settling. Only the trusted transport can confirm its slot is free.
          let blob;
          try {
            acquisition = synthesize(entry, source);
            blob = await acquisition.result;
          } finally { inflight = false; acquisition = null; }
          if (canceled || !ready()) return;
          if (authorize && !await authorize()) {
            failed('Planning time expired. The line is available as text.');
            return;
          }
          if (canceled || !ready()) return;
          url = URL.createObjectURL(blob);
          audio = createAudio(url);
          audio.volume = volume();
          // The browser can start the media element before delivering its playing event.
          const guardedStart = source === 'auto' || source === 'planning';
          if (guardedStart) audio.muted = true;
          audio.onplaying = () => {
            if (!start()) dispose();
            else if (guardedStart && audio) audio.muted = false;
          };
          audio.onended = finished;
          audio.onerror = () => failed('OpenAI audio could not be decoded. Text is available.');
          if (ready()) await audio.play();
          else dispose();
        } catch (error) {
          if (!canceled) failed(error instanceof Error && error.message ||
            'Could not play OpenAI audio. Text is available.');
        }
      })();
      return {
        cancel() { canceled = true; dispose(); acquisition?.cancel(); },
        volume(next) { if (audio) audio.volume = next; return true; },
      };
    },
  };
}
