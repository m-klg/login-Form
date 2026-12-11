# Sync Speaker

A local, no-internet synchronized audio system for 3–8 Android phones. The phone running the server opens the Host tab; all phones open the same hotspot address and tap the Listener tab.

## Android host setup (Termux)

On the host Android phone:

```bash
pkg update
pkg install nodejs-lts git
cd sync-speaker
npm install
npm start
```

Then:

1. Enable the Android hotspot.
2. Keep the hotspot phone on mobile data or Wi-Fi; this system does not require internet.
3. Copy an MP3, WAV, M4A, AAC, OGG, or FLAC file into `sync-speaker/music/`.
4. Open the server address printed by Termux on every phone. It will usually look like `http://192.168.43.1:3000`.
5. On every phone, tap **Enable synchronized audio**, then return to **Listener**.
6. On the host phone, tap **Host**, choose a track, and press **Play in 4 seconds**.

## Run from Windows for testing

```powershell
cd sync-speaker
npm install
npm start
```

Open `http://localhost:8080` on the server computer. Open `http://SERVER-LAN-IP:8080` on each Android phone while they share the same Wi-Fi network.

## How synchronization works

- The server sends a common wall-clock playback start timestamp.
- Each browser estimates the server clock using timestamp exchanges over WebSocket.
- Each phone downloads and decodes the track before the countdown completes.
- Web Audio schedules the track with `AudioBufferSourceNode.start()` on a common future time.

Typical variation is 20–100 ms on a good local Wi-Fi hotspot. It cannot guarantee phase-perfect synchronization across different Android audio hardware. Keeping 3–8 devices close to the hotspot and 5 GHz Wi-Fi improves stability.

## Controls

- **Listener:** receiver playback and individual volume
- **Host:** stored-track selection, synchronized play, and stop
- **Stop:** stops every connected speaker immediately
