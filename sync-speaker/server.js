const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT || 8080);
const MUSIC_DIR = path.join(__dirname, 'music');
const PUBLIC_DIR = path.join(__dirname, 'public');

fs.mkdirSync(MUSIC_DIR, { recursive: true });

const app = express();
app.use(express.json());
app.use(express.static(PUBLIC_DIR));
app.use('/music', express.static(MUSIC_DIR, {
  immutable: false,
  setHeaders(res) {
    res.setHeader('Accept-Ranges', 'bytes');
  }
}));

const extensions = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac']);
let state = {
  track: null,
  status: 'stopped',
  startAt: null,
  serverTime: Date.now()
};

function getTracks() {
  return fs.readdirSync(MUSIC_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && extensions.has(path.extname(entry.name).toLowerCase()))
    .map((entry) => {
      const name = entry.name;
      return {
        id: name,
        name: path.basename(name, path.extname(name)),
        url: `/music/${encodeURIComponent(name)}`
      };
    });
}

function getLocalAddresses() {
  const addresses = [];
  for (const interfaces of Object.values(os.networkInterfaces())) {
    for (const iface of interfaces || []) {
      if (iface.family === 'IPv4' && !iface.internal) addresses.push(iface.address);
    }
  }
  return addresses;
}

function publicState() {
  return {
    ...state,
    tracks: getTracks(),
    serverTime: Date.now(),
    clientCount: [...clients].filter((client) => client.readyState === 1).length,
    readyCount: [...clients].filter((client) => client.readyState === 1 && client.ready).length
  };
}

const clients = new Set();

app.get('/api/state', (_req, res) => res.json(publicState()));

app.get('/api/tracks', (_req, res) => res.json(getTracks()));

app.post('/api/play', (req, res) => {
  const track = getTracks().find((item) => item.id === req.body.track);
  if (!track) return res.status(404).json({ error: 'Track not found' });

  const startAt = Date.now() + 4000;
  state = { track, status: 'scheduled', startAt, serverTime: Date.now() };
  broadcast({ type: 'state', state: publicState() });
  broadcast({ type: 'play', track, startAt });
  res.json(state);

  setTimeout(() => {
    if (state.startAt === startAt) {
      state.status = 'playing';
      state.serverTime = Date.now();
      broadcast({ type: 'state', state: publicState() });
    }
  }, 4100);
});

app.post('/api/stop', (_req, res) => {
  state = { track: null, status: 'stopped', startAt: null, serverTime: Date.now() };
  broadcast({ type: 'stop' });
  broadcast({ type: 'state', state: publicState() });
  res.json(state);
});

function broadcast(message) {
  const payload = JSON.stringify(message);
  for (const client of clients) {
    if (client.readyState === 1) client.send(payload);
  }
}

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

wss.on('connection', (socket) => {
  socket.ready = false;
  clients.add(socket);
  socket.send(JSON.stringify({ type: 'state', state: publicState() }));

  socket.on('message', (raw) => {
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (message.type === 'ping') {
      socket.send(JSON.stringify({
        type: 'pong',
        clientSent: message.clientSent,
        serverReceived: Date.now(),
        serverSent: Date.now()
      }));
    }

    if (message.type === 'ready') {
      socket.ready = Boolean(message.ready);
      broadcast({ type: 'state', state: publicState() });
    }
  });

  socket.on('close', () => {
    clients.delete(socket);
    broadcast({ type: 'state', state: publicState() });
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Sync Speaker running on port ${PORT}`);
  for (const address of getLocalAddresses()) {
    console.log(`Open http://${address}:${PORT}`);
  }
});
