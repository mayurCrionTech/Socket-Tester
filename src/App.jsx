import { useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";

const MAX_LOG_ENTRIES = 300;

function nowStr() {
  return new Date().toLocaleTimeString(undefined, { hour12: false });
}

export default function App() {
  const [serverUrl, setServerUrl] = useState("https://dicvbe.clonos.in");
  const [namespace, setNamespace] = useState("/live-data");
  const [room, setRoom] = useState("PaintShop");
  const [tags, setTags] = useState([
    { id: "699426acbfb07d6db09a050a", mode: "direct", key: "" },
  ]);

  const [connected, setConnected] = useState(false);
  const [joined, setJoined] = useState(false);
  const [socketId, setSocketId] = useState(null);
  const [statusMsg, setStatusMsg] = useState("Not connected");
  const [connectedAt, setConnectedAt] = useState(null);
  const [uptime, setUptime] = useState("");

  // tagId/emitKey -> latest payload
  const [latestValues, setLatestValues] = useState({});
  const [recentlyUpdated, setRecentlyUpdated] = useState({}); // key -> timestamp, for flash highlight
  // raw event log, newest first
  const [log, setLog] = useState([]);
  const [logPaused, setLogPaused] = useState(false);
  const [logFilter, setLogFilter] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);

  const [eventCount, setEventCount] = useState(0);
  const [lastEventAt, setLastEventAt] = useState(null);
  const [copyMsg, setCopyMsg] = useState("");

  const socketRef = useRef(null);
  const logPausedRef = useRef(false);
  const logEndRef = useRef(null);

  useEffect(() => {
    logPausedRef.current = logPaused;
  }, [logPaused]);

  // live uptime clock
  useEffect(() => {
    if (!connectedAt) {
      setUptime("");
      return;
    }
    const id = setInterval(() => {
      const secs = Math.floor((Date.now() - connectedAt) / 1000);
      const m = String(Math.floor(secs / 60)).padStart(2, "0");
      const s = String(secs % 60).padStart(2, "0");
      setUptime(`${m}:${s}`);
    }, 1000);
    return () => clearInterval(id);
  }, [connectedAt]);

  function pushLog(eventName, payload) {
    if (logPausedRef.current) return;
    setLog((prev) => {
      const entry = { t: nowStr(), event: eventName, payload };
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
    const ns = namespace.trim() ? `/${namespace.trim().replace(/^\/+/, "")}` : "";
    const socket = io(serverUrl.replace(/\/+$/, "") + ns, {
      transports: ["websocket", "polling"],
      reconnection: true,
    });

    socket.on("connect", () => {
      setConnected(true);
      setSocketId(socket.id);
      setStatusMsg("Connected");
      setConnectedAt(Date.now());
      pushLog("[connect]", { id: socket.id });
    });

    socket.on("disconnect", (reason) => {
      setConnected(false);
      setJoined(false);
      setConnectedAt(null);
      setStatusMsg(`Disconnected (${reason})`);
      pushLog("[disconnect]", { reason });
    });

    socket.on("connect_error", (err) => {
      setStatusMsg(`Connect error: ${err.message}`);
      pushLog("[connect_error]", { message: err.message });
    });

    socket.onAny((eventName, payload) => {
      pushLog(eventName, payload);
      setEventCount((c) => c + 1);
      setLastEventAt(Date.now());

      setLatestValues((prev) => {
        const next = { ...prev };
        const touched = [];
        if (Array.isArray(payload)) {
          payload.forEach((p) => {
            if (p && p.id) {
              const k = `${eventName}:${p.id}`;
              next[k] = { ...p, emitKey: eventName };
              touched.push(k);
            }
          });
        } else if (payload && typeof payload === "object") {
          next[eventName] = { ...payload, emitKey: eventName };
          touched.push(eventName);
        }
        if (touched.length) {
          const ts = Date.now();
          setRecentlyUpdated((prevR) => {
            const nextR = { ...prevR };
            touched.forEach((k) => (nextR[k] = ts));
            return nextR;
          });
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
    setConnectedAt(null);
    setStatusMsg("Not connected");
  }

  function joinPayload() {
    const cleanTags = tags
      .filter((t) => t.id.trim() !== "")
      .map((t) => ({
        id: t.id.trim(),
        mode: t.mode,
        key: t.mode === "batch" ? t.key.trim() || "default" : undefined,
      }));
    return { room: room.trim() || "room1", tags: cleanTags };
  }

  function joinRoom() {
    if (!socketRef.current || !connected) return;
    const payload = joinPayload();

    if (payload.tags.length === 0) {
      setStatusMsg("Add at least one tag id before joining");
      return;
    }

    socketRef.current.emit("join_room", payload);
    pushLog("[emit join_room]", payload);
    setJoined(true);
    setStatusMsg(`Joined room "${payload.room}" with ${payload.tags.length} tag(s)`);
  }

  function sendConfigureBatching() {
    if (!socketRef.current) return;
    socketRef.current.emit("configure_batching", []);
    pushLog("[emit configure_batching]", []);
  }

  async function copyJoinPayload() {
    const payload = joinPayload();
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setCopyMsg("Copied!");
    } catch {
      setCopyMsg("Copy failed");
    }
    setTimeout(() => setCopyMsg(""), 1500);
  }

  function clearLog() {
    setLog([]);
    setEventCount(0);
    setLastEventAt(null);
  }

  function clearValues() {
    setLatestValues({});
    setRecentlyUpdated({});
  }

  function clearAll() {
    clearLog();
    clearValues();
  }

  function downloadLog() {
    const blob = new Blob([JSON.stringify(log, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `live-data-log-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  useEffect(() => {
    if (autoScroll && logEndRef.current) {
      logEndRef.current.scrollIntoView({ block: "nearest" });
    }
  }, [log, autoScroll]);

  useEffect(() => {
    return () => {
      if (socketRef.current) socketRef.current.disconnect();
    };
  }, []);

  function updateTag(idx, field, value) {
    setTags((prev) => prev.map((t, i) => (i === idx ? { ...t, [field]: value } : t)));
  }

  function addTagRow() {
    setTags((prev) => [...prev, { id: "", mode: "direct", key: "" }]);
  }

  function removeTagRow(idx) {
    setTags((prev) => prev.filter((_, i) => i !== idx));
  }

  function resetTags() {
    setTags([{ id: "", mode: "direct", key: "" }]);
  }

  const valueRows = Object.entries(latestValues).sort((a, b) => a[0].localeCompare(b[0]));

  const filteredLog = logFilter.trim()
    ? log.filter(
        (e) =>
          e.event.toLowerCase().includes(logFilter.toLowerCase()) ||
          JSON.stringify(e.payload).toLowerCase().includes(logFilter.toLowerCase())
      )
    : log;

  const now = Date.now();

  return (
    <div className="app">
      <header>
        <h1>live-data Socket Tester</h1>
        <div className="header-right">
          {connected && <span className="uptime">up {uptime}</span>}
          <span className={`status-pill ${connected ? "on" : "off"}`}>
            {connected ? "● connected" : "○ disconnected"}
          </span>
        </div>
      </header>

      <section className="panel">
        <div className="panel-head">
          <h2>1. Connection</h2>
        </div>
        <div className="row">
          <label>Server URL</label>
          <input
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
            placeholder="http://localhost:3000"
            disabled={connected}
          />
        </div>
        <div className="row">
          <label>Namespace</label>
          <input
            value={namespace}
            onChange={(e) => setNamespace(e.target.value)}
            placeholder="/live-data"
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
          <button className="ghost" onClick={clearAll}>
            Clear everything
          </button>
        </div>
        <p className="status-msg">
          {statusMsg} {socketId ? `— socket id: ${socketId}` : ""}
        </p>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>2. Join Room</h2>
        </div>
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
                  <select value={t.mode} onChange={(e) => updateTag(idx, "mode", e.target.value)}>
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
          <button className="ghost" onClick={resetTags}>
            Clear tags
          </button>
          <button onClick={joinRoom} disabled={!connected}>
            {joined ? "Re-join room" : "Join room"}
          </button>
          <button className="ghost" onClick={copyJoinPayload}>
            Copy join payload
          </button>
          {copyMsg && <span className="inline-msg">{copyMsg}</span>}
        </div>
      </section>

      <section className="panel two-col">
        <div className="col">
          <div className="panel-head">
            <h2>3. Latest values ({valueRows.length})</h2>
            <button className="ghost small" onClick={clearValues} disabled={valueRows.length === 0}>
              Clear
            </button>
          </div>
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
                {valueRows.map(([key, v]) => {
                  const isFresh = recentlyUpdated[key] && now - recentlyUpdated[key] < 1200;
                  return (
                    <tr key={key} className={isFresh ? "flash" : ""}>
                      <td>{v.emitKey}</td>
                      <td>{v.id}</td>
                      <td>{JSON.stringify(v.val)}</td>
                      <td>
                        <span className={`health-dot ${v.health ? "ok" : "bad"}`} />
                        {String(v.health)}
                      </td>
                      <td>{v.timestamp ? new Date(v.timestamp).toLocaleTimeString() : ""}</td>
                    </tr>
                  );
                })}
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
          <div className="panel-head">
            <h2>4. Raw event log ({filteredLog.length}{logFilter ? ` / ${log.length}` : ""})</h2>
            <div className="log-controls">
              <span className="event-rate">
                {eventCount} events
                {lastEventAt ? ` · last ${Math.max(0, Math.round((now - lastEventAt) / 1000))}s ago` : ""}
              </span>
              <button
                className={`ghost small ${logPaused ? "active" : ""}`}
                onClick={() => setLogPaused((p) => !p)}
              >
                {logPaused ? "▶ Resume" : "⏸ Pause"}
              </button>
              <button
                className={`ghost small ${autoScroll ? "active" : ""}`}
                onClick={() => setAutoScroll((a) => !a)}
                title="Auto-scroll follows newest entries"
              >
                Auto-scroll
              </button>
              <button className="ghost small" onClick={downloadLog} disabled={log.length === 0}>
                Export
              </button>
              <button className="ghost small" onClick={clearLog} disabled={log.length === 0}>
                Clear
              </button>
            </div>
          </div>
          <input
            className="log-filter"
            placeholder="Filter by event name or payload text..."
            value={logFilter}
            onChange={(e) => setLogFilter(e.target.value)}
          />
          <div className="scroll-box log-box">
            {filteredLog.map((e, i) => (
              <div key={i} className="log-line">
                <span className="log-time">{e.t}</span>
                <span className="log-event">{e.event}</span>
                <span className="log-payload">{JSON.stringify(e.payload)}</span>
              </div>
            ))}
            {filteredLog.length === 0 && (
              <div className="empty">{log.length === 0 ? "No events yet." : "No events match filter."}</div>
            )}
            <div ref={logEndRef} />
          </div>
        </div>
      </section>
    </div>
  );
}
