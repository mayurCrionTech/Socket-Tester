import { useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";

const NAMESPACE = "/live-data";
const MAX_LOG_ENTRIES = 300;

function nowStr() {
  return new Date().toLocaleTimeString(undefined, { hour12: false });
}

export default function App() {
  const [serverUrl, setServerUrl] = useState("https://dicvbe.clonos.in");
  const [room, setRoom] = useState("PaintShop");
  const [tags, setTags] = useState([
    { id: "", mode: "direct", key: "" },
  ]);

  const [connected, setConnected] = useState(false);
  const [joined, setJoined] = useState(false);
  const [socketId, setSocketId] = useState(null);
  const [statusMsg, setStatusMsg] = useState("Not connected");

  // tagId/emitKey -> latest payload
  const [latestValues, setLatestValues] = useState({});
  // raw event log, newest first
  const [log, setLog] = useState([]);

  const socketRef = useRef(null);

  function pushLog(eventName, payload) {
    setLog((prev) => {
      const entry = {
        t: nowStr(),
        event: eventName,
        payload,
      };
      const next = [entry, ...prev];
      if (next.length > MAX_LOG_ENTRIES) next.length = MAX_LOG_ENTRIES;
      return next;
    });
  }

  function connect() {
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
    }

    setStatusMsg("Connecting...");
    const socket = io(serverUrl + NAMESPACE, {
      transports: ["websocket", "polling"],
      reconnection: true,
    });

    socket.on("connect", () => {
      setConnected(true);
      setSocketId(socket.id);
      setStatusMsg("Connected");
      pushLog("[connect]", { id: socket.id });
    });

    socket.on("disconnect", (reason) => {
      setConnected(false);
      setJoined(false);
      setStatusMsg(`Disconnected (${reason})`);
      pushLog("[disconnect]", { reason });
    });

    socket.on("connect_error", (err) => {
      setStatusMsg(`Connect error: ${err.message}`);
      pushLog("[connect_error]", { message: err.message });
    });

    // Catch-all: every event the server emits (tag id, batch key, etc.)
    socket.onAny((eventName, payload) => {
      pushLog(eventName, payload);

      // payload can be a single object {id, val, timestamp, health}
      // or a batch array of such objects
      setLatestValues((prev) => {
        const next = { ...prev };
        if (Array.isArray(payload)) {
          payload.forEach((p) => {
            if (p && p.id) next[`${eventName}:${p.id}`] = { ...p, emitKey: eventName };
          });
        } else if (payload && typeof payload === "object") {
          next[eventName] = { ...payload, emitKey: eventName };
        }
        return next;
      });
    });

    socketRef.current = socket;
  }

  function disconnect() {
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
    }
    setConnected(false);
    setJoined(false);
    setSocketId(null);
    setStatusMsg("Not connected");
  }

  function joinRoom() {
    if (!socketRef.current || !connected) return;

    const cleanTags = tags
      .filter((t) => t.id.trim() !== "")
      .map((t) => ({
        id: t.id.trim(),
        mode: t.mode,
        key: t.mode === "batch" ? (t.key.trim() || "default") : undefined,
      }));

    if (cleanTags.length === 0) {
      setStatusMsg("Add at least one tag id before joining");
      return;
    }

    const payload = { room: room.trim() || "room1", tags: cleanTags };
    socketRef.current.emit("join_room", payload);
    pushLog("[emit join_room]", payload);
    setJoined(true);
    setStatusMsg(`Joined room "${payload.room}" with ${cleanTags.length} tag(s)`);
  }

  function sendConfigureBatching() {
    if (!socketRef.current) return;
    socketRef.current.emit("configure_batching", []);
    pushLog("[emit configure_batching]", []);
  }

  useEffect(() => {
    return () => {
      if (socketRef.current) socketRef.current.disconnect();
    };
  }, []);

  function updateTag(idx, field, value) {
    setTags((prev) =>
      prev.map((t, i) => (i === idx ? { ...t, [field]: value } : t))
    );
  }

  function addTagRow() {
    setTags((prev) => [...prev, { id: "", mode: "direct", key: "" }]);
  }

  function removeTagRow(idx) {
    setTags((prev) => prev.filter((_, i) => i !== idx));
  }

  const valueRows = Object.entries(latestValues).sort((a, b) =>
    a[0].localeCompare(b[0])
  );

  return (
    <div className="app">
      <header>
        <h1>live-data Socket Tester</h1>
        <span className={`status-pill ${connected ? "on" : "off"}`}>
          {connected ? "● connected" : "○ disconnected"}
        </span>
      </header>

      <section className="panel">
        <h2>1. Connection</h2>
        <div className="row">
          <label>Server URL</label>
          <input
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
            placeholder="http://localhost:3000"
            disabled={connected}
          />
        </div>
        <div className="row buttons">
          {!connected ? (
            <button onClick={connect}>Connect</button>
          ) : (
            <button className="danger" onClick={disconnect}>
              Disconnect
            </button>
          )}
          <button onClick={sendConfigureBatching} disabled={!connected}>
            Send configure_batching (no-op)
          </button>
        </div>
        <p className="status-msg">
          {statusMsg} {socketId ? `— socket id: ${socketId}` : ""}
        </p>
      </section>

      <section className="panel">
        <h2>2. Join Room</h2>
        <div className="row">
          <label>Room</label>
          <input value={room} onChange={(e) => setRoom(e.target.value)} />
        </div>

        <table className="tag-table">
          <thead>
            <tr>
              <th>Tag ID</th>
              <th>Mode</th>
              <th>Batch Key</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {tags.map((t, idx) => (
              <tr key={idx}>
                <td>
                  <input
                    value={t.id}
                    onChange={(e) => updateTag(idx, "id", e.target.value)}
                    placeholder="Mongo ObjectId"
                  />
                </td>
                <td>
                  <select
                    value={t.mode}
                    onChange={(e) => updateTag(idx, "mode", e.target.value)}
                  >
                    <option value="direct">direct</option>
                    <option value="batch">batch</option>
                  </select>
                </td>
                <td>
                  <input
                    value={t.key}
                    onChange={(e) => updateTag(idx, "key", e.target.value)}
                    placeholder="default"
                    disabled={t.mode !== "batch"}
                  />
                </td>
                <td>
                  <button className="danger small" onClick={() => removeTagRow(idx)}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="row buttons">
          <button onClick={addTagRow}>+ Add tag row</button>
          <button onClick={joinRoom} disabled={!connected}>
            {joined ? "Re-join room" : "Join room"}
          </button>
        </div>
      </section>

      <section className="panel two-col">
        <div className="col">
          <h2>3. Latest values ({valueRows.length})</h2>
          <div className="scroll-box">
            <table className="values-table">
              <thead>
                <tr>
                  <th>Emit key</th>
                  <th>Tag id</th>
                  <th>Value</th>
                  <th>Health</th>
                  <th>Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {valueRows.map(([key, v]) => (
                  <tr key={key}>
                    <td>{v.emitKey}</td>
                    <td>{v.id}</td>
                    <td>{JSON.stringify(v.val)}</td>
                    <td>{String(v.health)}</td>
                    <td>{v.timestamp ? new Date(v.timestamp).toLocaleTimeString() : ""}</td>
                  </tr>
                ))}
                {valueRows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="empty">
                      No data yet — connect and join a room.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="col">
          <h2>4. Raw event log ({log.length})</h2>
          <div className="scroll-box log-box">
            {log.map((e, i) => (
              <div key={i} className="log-line">
                <span className="log-time">{e.t}</span>
                <span className="log-event">{e.event}</span>
                <span className="log-payload">{JSON.stringify(e.payload)}</span>
              </div>
            ))}
            {log.length === 0 && <div className="empty">No events yet.</div>}
          </div>
        </div>
      </section>
    </div>
  );
}
