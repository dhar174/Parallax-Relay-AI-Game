import {SpeechPlayback, VOICE_ROLES, PREVIEWS, localAdapter, localVoices, openAIAdapter} from './voice-playback.js';

export function createVoiceControls({source, selected, remaining, captionsHeld, request, releasePlanning}) {
  const get = id => document.getElementById(id);
  const engine = globalThis.speechSynthesis;
  const provider = get('voice-provider');
  const optIn = get('voice-enable');
  const settings = get('voice-settings');
  const read = get('voice-read');
  const incoming = get('voice-import');
  const cloudOption = provider.querySelector('[value=openai]');
  const mutes = [...document.querySelectorAll('[data-voice-mute]')];
  const stops = [...document.querySelectorAll('[data-voice-stop]')];
  const volumes = [...document.querySelectorAll('[data-voice-volume]')];
  const voiceSelects = new Map(VOICE_ROLES.map(role => [role, get('voice-' + role.toLowerCase())]));
  const assignments = {local: new Map(), openai: new Map()};
  let catalog, cloud, generation = 0, acknowledged = 0, importAllowed = false;
  let canSend = false, closed = false, receiptEpoch = 1;
  let consentPending = Promise.resolve();

  function status(text) {
    get('voice-status').textContent = text;
    get('voice-reader-status').textContent = text;
    refresh();
  }

  const playback = new SpeechPlayback({status, isCurrent: entry => {
    const context = source();
    return context.viewer === entry.viewerSession && context.source === entry.sourceId && context.run === entry.runId;
  }});

  const state = () => ({
    ...source(), generation, allowed: playback.enabled && provider.value === 'openai',
    import_allowed: importAllowed,
  });

  async function post(action, extra = {}, keepalive = false) {
    return request('/api/speech', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({action, ...extra}), keepalive,
    });
  }

  function syncConsent() {
    acknowledged = 0;
    if (!canSend || !cloud) return;
    generation += 1;
    const context = state();
    consentPending = post('consent', context, closed).then(() => {
      if (generation !== context.generation || closed) return;
      acknowledged = generation;
      refresh();
    }).catch(() => {
      if (generation === context.generation && context.allowed && !closed) {
        status('OpenAI consent could not be saved. Toggle voices to retry.');
      }
    });
  }

  const local = localAdapter(engine, globalThis.SpeechSynthesisUtterance, role => assignments.local.get(role));
  const openai = openAIAdapter((entry, kind) => {
    const context = state();
    const preview = kind === 'preview';
    const line = {kind: kind === 'planning' ? 'auto' : kind, role: entry.role, voice: assignments.openai.get(entry.role),
      ...(preview ? {} : {seq: entry.seq}),
      ...(!preview && context.imported ? {text: entry.text} : {})};
    const {viewer, generation, source: activeSource} = context;
    const identity = {viewer, generation, source: activeSource, request_id: crypto.randomUUID()};
    return {
      result: post('synthesize', {...identity, ...line}).then(response => response.blob()),
      cancel: () => { void post('cancel', identity, true).catch(() => {}); },
    };
  });

  function currentAdapter(kind) {
    if (provider.value === 'local') return local;
    if (acknowledged === 0 || acknowledged !== generation) {
      if (kind !== 'auto') status('OpenAI consent is pending. Try again shortly.');
      return null;
    }
    if (kind !== 'preview' && source().imported && !importAllowed) {
      if (kind !== 'auto') status('Allow this recording before using OpenAI to read it.');
      return null;
    }
    return openai;
  }

  function refresh() {
    settings.dataset.voiceEnabled = String(playback.enabled);
    get('voice-stage-actions').hidden = get('voice-reader-actions').hidden = !playback.enabled;
    optIn.setAttribute('aria-pressed', String(playback.enabled));
    optIn.textContent = playback.enabled ? 'Disable voices' :
      provider.value === 'openai' ? 'Allow OpenAI for this session' : 'Enable voices';
    optIn.disabled = !playback.enabled &&
      (provider.value === 'local' ? !catalog?.local.length : !cloud?.configured);
    incoming.hidden = !playback.enabled || provider.value !== 'openai' || !source().imported;
    incoming.textContent = importAllowed ? 'Revoke this recording’s consent' : 'Allow this recording';
    incoming.setAttribute('aria-pressed', String(importAllowed));
    const available = playback.enabled && !playback.muted && playback.volume > 0 &&
      (provider.value === 'local' || acknowledged > 0 && acknowledged === generation);
    const restricted = provider.value === 'openai' && source().imported && !importAllowed;
    const selection = selected();
    read.disabled = !available || restricted || !selection || !assignments[provider.value].get(selection.role);
    read.title = restricted ? 'Allow this recording in Character voices first' : '';
    for (const mute of mutes) {
      mute.textContent = playback.muted ? 'Unmute' : 'Mute';
      mute.setAttribute('aria-pressed', String(playback.muted));
    }
    for (const stop of stops) stop.disabled = !playback.enabled;
    for (const button of settings.querySelectorAll('[data-voice-preview]')) {
      button.disabled = !available || playback.active?.source === 'manual' ||
        !assignments[provider.value].get(button.dataset.voicePreview);
    }
  }

  function rebuildVoices() {
    const unique = new Map(localVoices(engine).map(voice => [voice.voiceURI, voice]));
    catalog = {
      local: [...unique.values()].map(voice => [voice.voiceURI, voice.name + ' (' + voice.lang + ')']),
      openai: (cloud?.voices ?? []).map(name => [name, name]),
    };
    const assignment = assignments[provider.value], choices = catalog[provider.value];
    for (const [index, role] of VOICE_ROLES.entries()) {
      const select = voiceSelects.get(role);
      const previous = assignment.get(role);
      if (!choices.some(([key]) => key === previous)) {
        const initial = previous === undefined ? cloudDefault(index) : undefined;
        if (initial !== undefined || previous !== undefined) assignment.set(role, initial ?? '');
        if (previous) playback.cancel();
      }
      const empty = new Option(choices.length ? 'No voice' : 'Unavailable', '');
      select.replaceChildren(empty, ...choices.map(([key, name]) => new Option(name, key)));
      select.value = assignment.get(role) ?? '';
    }
    const count = new Set(VOICE_ROLES.map(role => assignment.get(role)).filter(Boolean)).size;
    get('voice-availability').textContent = provider.value === 'local'
      ? (choices.length ? (count < 3 ? 'Local voice assignments may share a voice. Check the choices below.' : 'Three local voices assigned.') :
        'No device voice reported as local is available. Captions and transcript remain available.')
      : cloud?.configured
        ? 'OpenAI ' + cloud.model + ' uses the separate speech key. Approved text leaves this device and may incur charges.'
        : 'OpenAI speech key is missing. Configure speech in the local launcher.';
    refresh();
    function cloudDefault(index) {
      return provider.value === 'openai' ? cloud?.defaults?.[VOICE_ROLES[index]] :
        choices[index % choices.length]?.[0];
    }
  }

  engine?.addEventListener('voiceschanged', rebuildVoices);
  provider.addEventListener('change', () => {
    releasePlanning();
    playback.cancel();
    receiptEpoch++;
    playback.enabled = false;
    importAllowed = false;
    syncConsent();
    rebuildVoices();
    status('Voices are off.');
  });
  optIn.addEventListener('click', () => {
    if (playback.enabled) releasePlanning();
    playback.cancel();
    receiptEpoch++;
    playback.enabled = !playback.enabled;
    importAllowed = false;
    if (provider.value === 'openai') syncConsent();
    status(playback.enabled ? 'Voices enabled for future captions and selected lines.' : 'Voices are off.');
  });
  incoming.addEventListener('click', () => {
    playback.cancel();
    receiptEpoch++;
    importAllowed = !importAllowed;
    syncConsent();
    status(importAllowed ? 'Selected lines from this recording may be sent to OpenAI.' : 'OpenAI consent for this recording revoked.');
  });
  for (const [role, select] of voiceSelects) select.addEventListener('change', () => {
    releasePlanning();
    playback.cancel();
    receiptEpoch++;
    assignments[provider.value].set(role, select.value);
    rebuildVoices();
    status('Voice assignment updated.');
  });
  for (const button of mutes) button.addEventListener('click', () => {
    playback.muted = !playback.muted;
    receiptEpoch++;
    if (playback.muted) { releasePlanning(); playback.cancel(); }
    status(playback.muted ? 'Voices muted.' : 'Voices unmuted. Playback resumes with a new line.');
  });
  for (const button of stops) button.addEventListener('click', () => {
    releasePlanning();
    playback.cancel();
    status('Speech stopped.');
  });
  for (const range of volumes) range.addEventListener('input', () => {
    for (const mirror of volumes) mirror.value = range.value;
    if ((playback.volume === 0) !== (Number(range.value) === 0)) receiptEpoch++;
    if (Number(range.value) === 0) releasePlanning();
    playback.setVolume(Number(range.value) / 100);
    if (!playback.volume) status('Speech volume is zero.');
    refresh();
  });
  for (const button of settings.querySelectorAll('[data-voice-preview]')) button.addEventListener('click', () => {
    releasePlanning();
    const role = button.dataset.voicePreview;
    playback.play('preview', {role, text: PREVIEWS[role]}, currentAdapter('preview'));
  });
  read.addEventListener('click', () => {
    releasePlanning();
    playback.play('manual', selected(), currentAdapter('manual'));
  });
  window.addEventListener('pagehide', () => {
    releasePlanning();
    playback.cancel();
    if (!canSend) return;
    closed = true;
    playback.enabled = false;
    importAllowed = false;
    syncConsent();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) { closed = false; syncConsent(); refresh(); }
  });
  rebuildVoices();

  return {
    configure(config) {
      cloud = config?.provider === 'openai' ? config : null;
      cloudOption.disabled = !cloud;
      canSend = Boolean(cloud);
      rebuildVoices();
    },
    async canPlan() {
      const eligible = () => playback.enabled && !playback.muted && playback.volume > 0 &&
        !captionsHeld() && !playback.active;
      if (!eligible()) return false;
      if (provider.value === 'openai' && !acknowledged) {
        let timer;
        const shortWait = new Promise(resolve => { timer = setTimeout(resolve, 1000); });
        await Promise.race([consentPending, shortWait]);
        clearTimeout(timer);
      }
      return eligible() && Boolean(currentAdapter('auto'));
    },
    async readPlanning(entry, authorize) {
      const adapter = currentAdapter('auto');
      if (!adapter || !assignments[provider.value].get(entry.role)) return false;
      // A cloud line asks once its WAV is ready. Device voices can start immediately.
      if (adapter.id === 'local' && !await authorize()) return false;
      return new Promise(resolve => {
        if (!playback.play('planning', entry, adapter, undefined, {
          settled: resolve, authorize: adapter.id === 'openai' ? authorize : undefined,
        })) resolve(false);
      });
    },
    stopPlanning() {
      playback.cancel('planning');
    },
    caption(entry) {
      if (!playback.enabled) return;
      if (captionsHeld() || entry?.voiceEpoch !== receiptEpoch) { playback.caption(null); return; }
      playback.caption(entry, () => remaining(entry), currentAdapter('auto'));
    },
    captionHoldChanged() {
      receiptEpoch++;
      if (playback.active?.source === 'auto') {
        playback.cancel('auto');
        status('Automatic speech stopped.');
      }
    },
    forwardEpoch() {
      return !closed && playback.enabled && !playback.muted && playback.volume > 0 && !captionsHeld() ? receiptEpoch : 0;
    },
    changedSource() {
      playback.cancel();
      receiptEpoch++;
      importAllowed = false;
      if (provider.value === 'openai') syncConsent();
      status(playback.enabled ? 'New source. Voices can follow future captions.' : 'Voices are off.');
    },
    cancel() {
      receiptEpoch++;
      if (!playback.active) return;
      playback.cancel();
      status('Speech stopped.');
    },
    closeReader() {
      if (playback.active?.source === 'manual') {
        playback.cancel('manual');
        status('Speech stopped.');
      }
    },
    refresh,
  };
}
