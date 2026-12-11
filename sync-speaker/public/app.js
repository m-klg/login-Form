const enableButton = document.querySelector('#enableButton');
const statusText = document.querySelector('#statusText');
const connection = document.querySelector('#connection');
const listenerTab = document.querySelector('#listenerTab');
const hostTab = document.querySelector('#hostTab');
const listenerPanel = document.querySelector('#listenerPanel');
const hostPanel = document.querySelector('#hostPanel');
const trackSelect = document.querySelector('#trackSelect');
const playButton = document.querySelector('#playButton');
const stopButton = document.querySelector('#stopButton');
const nowPlaying = document.querySelector('#nowPlaying');
const listenerState = document.querySelector('#listenerState');
const volume = document.querySelector('#volume');
const disc = document.querySelector('#disc');
const clientCount = document.querySelector('#clientCount');
const readyCount = document.querySelector('#readyCount');
const clockOffset = document.querySelector('#clockOffset');

let socket;
let audioContext;
let masterGain;
let activeSource;
let enabled = false;
let currentTrackId = null;
let bufferCache = new Map();
let offsetSamples = [];
let clockOffsetMs = 0;

const median = (values) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

async function enableAudio() {
  if (!audioContext) {
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = audioContext.createGain();
    masterGain.gain.value = Number(volume.value);
    masterGain.connect(audioContext.destination);
  }

  await audioContext.resume();
  enabled = true;
  enableButton.disabled = true;
  enableButton.textContent = 'Audio enabled';
  statusText.textContent = 'Connected and ready for the synchronized start.';

  if ('wakeLock' in navigator) {
    try { await navigator.wakeLock.request('screen'); } catch (_) {}
  }

  socket?.send(JSON.stringify({ type: 'ready', ready: true }));
  if (currentTrackId) preloadTrack(currentTrackId);
}

enableButton.addEventListener('click', enableAudio);
volume.addEventListener('input', () => {
  if (masterGain) masterGain.gain.setTargetAtTime(Number(volume.value), audioContext.currentTime, 0.02);
});

listenerTab.addEventListener('click', () => setRole('listener'));
hostTab.addEventListener('click', () => setRole('host'));

function setRole(role) {
  const host = role === 'host';
  hostPanel.hidden = !host;
  listenerPanel.hidden = host;
  hostTab.classList.toggle('active', host);
  listenerTab.classList.toggle('active', !host);
}

async function preloadTrack(trackId) {
  if (!trackId || bufferCache.has(trackId)) return;
  const res = await fetch(`/music/${encodeURIComponent(trackId)}`);
  if (!res.ok) throw new Error('Could not load track');
  const bytes = await res.arrayBuffer();
  const buffer = await audioContext.decodeAudioData(bytes.slice(0));
  bufferCache.set(trackId, buffer);
  statusText.textContent = 'Track downloaded and decoded. Ready.';
}

function startClockSync() {
  setInterval(() => {
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'ping', clientSent: Date.now() }));
    }
  }, 3000);
}

function connect() {
  socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}`);

  socket.onopen = () => {
    connection.classList.add('online');
    connection.innerHTML = '<span></span> Connected';
    startClockSync();
  };

  socket.onclose = () => {
    connection.classList.remove('online');
    connection.innerHTML = '<span></span> Reconnecting';
    setTimeout(connect, 1500);
  };

  socket.onmessage = async (event) => {
    const message = JSON.parse(event.data);

    if (message.type === 'pong') {
      const clientReceived = Date.now();
      const rtt = clientReceived - message.clientSent;
      if (rtt < 1000) {
        const offset = ((message.serverReceived - message.clientSent) + (message.serverSent - clientReceived)) / 2;
        offsetSamples.push(offset);
        offsetSamples = offsetSamples.slice(-10);
        clockOffsetMs = Math.round(median(offsetSamples));
      }
      clockOffset.textContent = String(clockOffsetMs);
    }

    if (message.type === 'state') updateState(message.state);

    if (message.type === 'play') {
      await schedulePlay(message.track, message.startAt);
    }

    if (message.type === 'stop') {
      stopPlayback();
    }
  };
}

function updateState(state) {
  clientCount.textContent = String(state.clientCount || 0);
  readyCount.textContent = String(state.readyCount || 0);

  const tracks = state.tracks || [];
  if (trackSelect.dataset.loaded !== 'true') {
    trackSelect.innerHTML = tracks.length
      ? tracks.map((track) => `<option value="${encodeURIComponent(track.id)}">${track.name}</option>`).join('')
      : '<option value="">No tracks in the music folder</option>';
    trackSelect.dataset.loaded = 'true';
  }

  if (state.track) {
    currentTrackId = state.track.id;
    nowPlaying.textContent = state.track.name;
  } else {
    nowPlaying.textContent = 'Waiting for host';
  }

  if (state.status === 'scheduled') listenerState.textContent = 'Starting together…';
  if (state.status === 'playing') listenerState.textContent = 'Playing in sync';
  if (state.status === 'stopped') listenerState.textContent = 'Stopped';

  if (state.track && enabled) preloadTrack(state.track.id).catch(console.error);
}

async function schedulePlay(track, startAtServer) {
  if (!enabled || !audioContext) {
    statusText.textContent = 'Tap Enable synchronized audio, then wait for the host.';
    return;
  }

  await preloadTrack(track.id);
  stopPlayback(false);

  const estimatedServerNow = Date.now() + clockOffsetMs;
  const delaySeconds = Math.max(0, (startAtServer - estimatedServerNow) / 1000);
  const source = audioContext.createBufferSource();
  source.buffer = bufferCache.get(track.id);
  source.connect(masterGain);
  source.start(audioContext.currentTime + delaySeconds);
  activeSource = source;

  source.onended = () => {
    if (activeSource === source) {
      activeSource = null;
      disc.classList.remove('playing');
    }
  };

  setTimeout(() => disc.classList.add('playing'), delaySeconds * 1000);
  listenerState.textContent = `Starting in ${Math.ceil(delaySeconds)} seconds`;
}

function stopPlayback(updateUI = true) {
  if (activeSource) {
    try { activeSource.stop(); } catch (_) {}
    activeSource = null;
  }
  disc.classList.remove('playing');
  if (updateUI) listenerState.textContent = 'Stopped';
}

playButton.addEventListener('click', async () => {
  const selected = trackSelect.value;
  if (!selected) return;
  playButton.disabled = true;
  await fetch('/api/play', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ track: decodeURIComponent(selected) })
  });
  setTimeout(() => { playButton.disabled = false; }, 4500);
});

stopButton.addEventListener('click', () => fetch('/api/stop', { method: 'POST' }));

fetch('/api/state').then((res) => res.json()).then(updateState).catch(console.error);
connect();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(console.error));
}
