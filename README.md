# live-data Socket Tester

A tiny React app to test your Socket.IO `/live-data` namespace (`liveDataHandler`).

## Run it

```bash
npm install
npm run dev
```

Opens at `http://localhost:5173`.

## How to use

1. **Connect** — enter your backend's base URL (e.g. `http://localhost:3000`,
   whatever host/port your Express + Socket.IO server runs on) and click
   **Connect**. The app connects to `<serverUrl>/live-data`.
2. **Join Room** — enter a room name and one or more tag rows:
   - **Tag ID**: the Mongo `_id` string of the tag (matches what your
     `join_room` handler expects in `tags: [{ id, mode, key }]`).
   - **Mode**: `direct` (server emits on the tag id) or `batch` (server emits
     on your chosen batch key).
   - **Batch Key**: only used when mode is `batch`.
   Click **Join room** to emit `join_room` with `{ room, tags }`.
3. **Latest values** — a live table, deduped by emit key, of the most recent
   payload received for each tag/key (works for direct emits, batch array
   emits, and the special watcher tags — truck counter, setpoint deviation,
   maintenance expired — since they emit by their own id).
4. **Raw event log** — every single socket event received, newest first,
   since the app uses `socket.onAny(...)` — useful for seeing exactly what
   event names the server is using without guessing.

## Notes specific to your `liveDataHandler.js`

- The special tag ids handled server-side (`specialLiveTags`, `truckCounter`,
  `setpointDeviationCounter`, `maintenanceExpiredCounter`) will emit
  immediately on join and then continue emitting on value change — you don't
  need to do anything special, just include their id in the tags list you
  join with (or watch the raw log if you're not sure of the id).
- For everything else, the server streams a "chunk" of `TagHistory` at 1
  value/second based on the hardcoded playback window in the handler — so
  after joining, expect one update per second per subscribed tag.
- If you enabled `USE_LIVE_SOCKET_FORWARDING=true` on the server, any
  `internal_live_update` payloads get broadcast immediately too — those will
  show up in the log/table the same way.
