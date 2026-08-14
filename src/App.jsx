import { useEffect, useMemo, useRef, useState } from "react";
import { io } from "socket.io-client";
import tagsData from "./data/tags.json";

const MAX_LOG_ENTRIES = 300;

const FORBIDDEN_HEADERS = new Set([
  "user-agent",
  "host",
  "content-length",
  "connection",
  "accept-encoding",
  "origin",
  "cookie",
  "referer",
  "date",
]);

function normalizeTag(tag) {
  const id = typeof tag?._id === "string" ? tag._id : tag?._id?.$oid;
  return {
    ...tag,
    _id: id || "",
    tagname: tag?.tagname || "",
    unit: tag?.unit || "",
    plcName: tag?.plcName || "",
  };
}

const localTags = Array.isArray(tagsData)
  ? tagsData.map(normalizeTag).filter((t) => t._id)
  : [];
const tagMap = new Map(localTags.map((tag) => [tag._id, tag]));

function isObjectIdLike(str) {
  return typeof str === "string" && /^[0-9a-fA-F]{24}$/.test(str);
}

function nowStr() {
  return new Date().toLocaleTimeString(undefined, { hour12: false });
}

function stringifyValue(value) {
  if (value === undefined) return "";
  if (value === null) return "null";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function formatTimestamp(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

export default function App() {
  const [theme, setTheme] = useState(() => {
    const saved = localStorage.getItem("live-data-tester-theme");
    if (saved === "light" || saved === "dark") return saved;
    return window.matchMedia?.("(prefers-color-scheme: light)").matches
      ? "light"
      : "dark";
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("live-data-tester-theme", theme);
  }, [theme]);

  const [serverUrl, setServerUrl] = useState("https://dicvbe.clonos.in");
  const [authToken, setAuthToken] = useState("");
  const [tokenMode, setTokenMode] = useState("auth");
  const [customHeaders, setCustomHeaders] = useState([
    { key: "x-device-key", value: "" },
  ]);
  const [namespace, setNamespace] = useState("/live-data");
  const [room, setRoom] = useState("PaintShop");
  const [tags, setTags] = useState([]);

  const [tagSearchQuery, setTagSearchQuery] = useState("");
  const [tagSearchOpen, setTagSearchOpen] = useState(false);
  const [connected, setConnected] = useState(false);
  const [joined, setJoined] = useState(false);
  const [socketId, setSocketId] = useState(null);
  const [statusMsg, setStatusMsg] = useState("Not connected");
  const [connectedAt, setConnectedAt] = useState(null);
  const [uptime, setUptime] = useState("");
  const [latestValues, setLatestValues] = useState({});
  const [recentlyUpdated, setRecentlyUpdated] = useState({});
  const [log, setLog] = useState([]);
  const [logPaused, setLogPaused] = useState(false);
  const [logFilter, setLogFilter] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const [eventCount, setEventCount] = useState(0);
  const [lastEventAt, setLastEventAt] = useState(null);
  const [copyMsg, setCopyMsg] = useState("");

  // One search box under every Latest Values column.
  const [valueFilters, setValueFilters] = useState({
    emitKey: "",
    id: "",
    tagname: "",
    value: "",
    timestamp: "",
  });

  const socketRef = useRef(null);
  const logPausedRef = useRef(false);
  const logEndRef = useRef(null);

  useEffect(() => {
    logPausedRef.current = logPaused;
  }, [logPaused]);

  useEffect(() => {
    if (!connectedAt) {
      setUptime("");
      return undefined;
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
      const next = [{ t: nowStr(), event: eventName, payload }, ...prev];
      return next.slice(0, MAX_LOG_ENTRIES);
    });
  }

  function connect() {
    socketRef.current?.disconnect();
    socketRef.current = null;

    setStatusMsg("Connecting...");
    const ns = namespace.trim()
      ? `/${namespace.trim().replace(/^\/+/, "")}`
      : "";
    const target = serverUrl.replace(/\/+$/, "") + ns;
    const opts = { transports: ["websocket", "polling"], reconnection: true };

    const token = authToken.trim();
    if (token && tokenMode !== "none") {
      if (tokenMode === "auth") opts.auth = { token };
      if (tokenMode === "query") opts.query = { token };
      if (tokenMode === "header") {
        opts.extraHeaders = { Authorization: `Bearer ${token}` };
        opts.transports = ["polling", "websocket"];
      }
    }

    const skippedHeaders = [];
    const appliedHeaders = {};
    customHeaders.forEach((h) => {
      const key = h.key.trim();
      const value = h.value.trim();
      if (!key || !value) return;
      if (FORBIDDEN_HEADERS.has(key.toLowerCase())) {
        skippedHeaders.push(key);
        return;
      }
      appliedHeaders[key] = value;
    });

    if (Object.keys(appliedHeaders).length) {
      opts.extraHeaders = { ...(opts.extraHeaders || {}), ...appliedHeaders };
      opts.transports = ["polling", "websocket"];
    }

    const socket = io(target, opts);
    pushLog("[connecting]", {
      target,
      tokenMode: token ? tokenMode : "none",
      tokenPreview: token
        ? `${token.slice(0, 6)}...(${token.length} chars)`
        : undefined,
      headersApplied: Object.keys(appliedHeaders),
      headersSkipped: skippedHeaders.length ? skippedHeaders : undefined,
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
              const key = `${eventName}:${p.id}`;
              next[key] = { ...p, emitKey: eventName };
              touched.push(key);
            }
          });
        } else if (payload && typeof payload === "object") {
          const id = payload.id || payload.tagId || payload.tag_id;
          const key = id ? `${eventName}:${id}` : eventName;
          next[key] = { ...payload, id: id || payload.id, emitKey: eventName };
          touched.push(key);
        }

        if (touched.length) {
          const ts = Date.now();
          setRecentlyUpdated((prevR) => {
            const nextR = { ...prevR };
            touched.forEach((key) => {
              nextR[key] = ts;
            });
            return nextR;
          });
        }
        return next;
      });
    });

    socketRef.current = socket;
  }

  function disconnect() {
    socketRef.current?.disconnect();
    socketRef.current = null;
    setConnected(false);
    setJoined(false);
    setSocketId(null);
    setConnectedAt(null);
    setStatusMsg("Not connected");
  }

  function joinPayload() {
    const cleanTags = tags
      .filter((t) => t.id.trim())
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
    if (!payload.tags.length) {
      setStatusMsg("Add at least one tag id before joining");
      return;
    }
    socketRef.current.emit("join_room", payload);
    pushLog("[emit join_room]", payload);
    setJoined(true);
    setStatusMsg(
      `Joined room "${payload.room}" with ${payload.tags.length} tag(s)`,
    );
  }

  function sendConfigureBatching() {
    if (!socketRef.current) return;
    socketRef.current.emit("configure_batching", []);
    pushLog("[emit configure_batching]", []);
  }

  async function copyJoinPayload() {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(joinPayload(), null, 2),
      );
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

  useEffect(() => () => socketRef.current?.disconnect(), []);

  function updateTag(idx, field, value) {
    setTags((prev) =>
      prev.map((t, i) => (i === idx ? { ...t, [field]: value } : t)),
    );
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

  const tagSearchResults = useMemo(() => {
    const q = tagSearchQuery.trim().toLowerCase();
    if (!q) return localTags.slice(0, 15);
    return localTags
      .filter((tag) => {
        return (
          tag.tagname.toLowerCase().includes(q) ||
          tag._id.toLowerCase().includes(q)
        );
      })
      .slice(0, 30);
  }, [tagSearchQuery]);

  function onTagSearchChange(value) {
    setTagSearchQuery(value);
    setTagSearchOpen(true);
  }

  function addTagFromSearchResult(result) {
    const id = result._id;
    setTags((prev) => {
      if (prev.some((t) => t.id.toLowerCase() === id.toLowerCase()))
        return prev;
      const firstEmpty = prev.findIndex((t) => !t.id.trim());
      const newRow = { id, mode: "direct", key: "" };
      if (firstEmpty !== -1)
        return prev.map((t, i) => (i === firstEmpty ? newRow : t));
      return [...prev, newRow];
    });
    // setTagSearchQuery("");
    setTagSearchOpen(false);
  }

  function updateHeader(idx, field, value) {
    setCustomHeaders((prev) =>
      prev.map((h, i) => (i === idx ? { ...h, [field]: value } : h)),
    );
  }

  function addHeaderRow() {
    setCustomHeaders((prev) => [...prev, { key: "", value: "" }]);
  }

  function removeHeaderRow(idx) {
    setCustomHeaders((prev) => prev.filter((_, i) => i !== idx));
  }

  function updateValueFilter(field, value) {
    setValueFilters((prev) => ({ ...prev, [field]: value }));
  }

  const valueRows = useMemo(() => {
    return Object.entries(latestValues)
      .map(([key, v]) => {
        const id = v?.id || v?.tagId || v?.tag_id || "";
        const info = id ? tagMap.get(id) : undefined;
        return { key, v, id, info };
      })
      .sort((a, b) => a.key.localeCompare(b.key));
  }, [latestValues]);

  const filteredValueRows = useMemo(() => {
    return valueRows.filter(({ key, v, id, info }) => {
      const values = {
        emitKey: v?.emitKey || key,
        id,
        tagname: info?.tagname || "",
        value: stringifyValue(v?.val),
        timestamp: formatTimestamp(v?.timestamp),
      };
      return Object.entries(valueFilters).every(([field, query]) => {
        return (
          !query.trim() ||
          values[field].toLowerCase().includes(query.trim().toLowerCase())
        );
      });
    });
  }, [valueRows, valueFilters]);

  const filteredLog = logFilter.trim()
    ? log.filter(
        (e) =>
          e.event.toLowerCase().includes(logFilter.toLowerCase()) ||
          JSON.stringify(e.payload)
            .toLowerCase()
            .includes(logFilter.toLowerCase()),
      )
    : log;

  const now = Date.now();

  return (
    <div className="app">
      <header>
        <h1>live-data Socket Tester</h1>
        <div className="header-right">
          {connected && <span className="uptime">up {uptime}</span>}
          <button
            className="theme-toggle"
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
          >
            {theme === "dark" ? "🌙 Dark" : "☀️ Light"}
          </button>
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
            disabled={connected}
            placeholder="http://localhost:3000"
          />
        </div>
        <div className="row">
          <label>Namespace</label>
          <input
            value={namespace}
            onChange={(e) => setNamespace(e.target.value)}
            disabled={connected}
            placeholder="/live-data"
          />
        </div>
        <div className="row">
          <label>Auth token</label>
          <input
            value={authToken}
            onChange={(e) => setAuthToken(e.target.value)}
            disabled={connected}
            type="password"
            placeholder="paste JWT / token (optional)"
          />
          <select
            value={tokenMode}
            onChange={(e) => setTokenMode(e.target.value)}
            disabled={connected}
            style={{ flex: "0 0 190px" }}
          >
            <option value="auth">handshake.auth.token</option>
            <option value="query">handshake.query.token</option>
            <option value="header">Authorization header</option>
            <option value="none">Don't send</option>
          </select>
        </div>

        <div
          className="row"
          style={{ alignItems: "flex-start", marginBottom: 4 }}
        >
          <label style={{ marginTop: 8 }}>Custom headers</label>
          <div style={{ flex: 1 }}>
            <table className="tag-table">
              <thead>
                <tr>
                  <th>Header</th>
                  <th>Value</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {customHeaders.map((h, idx) => {
                  const forbidden =
                    h.key.trim() &&
                    FORBIDDEN_HEADERS.has(h.key.trim().toLowerCase());
                  return (
                    <tr key={idx}>
                      <td>
                        <input
                          value={h.key}
                          onChange={(e) =>
                            updateHeader(idx, "key", e.target.value)
                          }
                          disabled={connected}
                          placeholder="x-device-key"
                          style={
                            forbidden
                              ? { borderColor: "var(--bad)" }
                              : undefined
                          }
                        />
                      </td>
                      <td>
                        <input
                          value={h.value}
                          onChange={(e) =>
                            updateHeader(idx, "value", e.target.value)
                          }
                          disabled={connected}
                          placeholder="value (optional)"
                        />
                      </td>
                      <td>
                        <button
                          className="danger small"
                          onClick={() => removeHeaderRow(idx)}
                          disabled={connected}
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <button
              className="ghost small"
              onClick={addHeaderRow}
              disabled={connected}
            >
              + Add header
            </button>
          </div>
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

        <div className="row" style={{ position: "relative" }}>
          <label>Search tag</label>
          <input
            value={tagSearchQuery}
            onChange={(e) => onTagSearchChange(e.target.value)}
            onFocus={() => setTagSearchOpen(true)}
            placeholder="Search by tagname or tag id, e.g. PT_I5 or 699426..."
          />
          {tagSearchOpen && (
            <div className="search-dropdown">
              {tagSearchResults.length === 0 ? (
                <div className="search-row muted">
                  No matches in local tags.json.
                </div>
              ) : (
                tagSearchResults.map((r) => (
                  <div
                    key={r._id}
                    className="search-row"
                    onClick={() => addTagFromSearchResult(r)}
                  >
                    <span className="search-name">
                      {r.tagname || "(unnamed)"}
                    </span>
                    <span className="search-meta">
                      {r.plcName ? `${r.plcName}` : ""}
                      {/* {r.latestValue !== undefined
                        ? `${r.latestValue}${r.unit ? ` ${r.unit}` : ""}`
                        : ""} */}
                    </span>
                    <span className="search-id">{r._id}</span>
                  </div>
                ))
              )}
            </div>
          )}<button className="ghost small" onClick={() => setTagSearchQuery("")}>
            ❎
          </button>
          <button
            className="ghost small"
            onClick={() => setTagSearchOpen(false)}
          >
            Close
          </button>
        </div>

        <p className="status-msg">
          Loaded <strong>{localTags.length}</strong> tags from{" "}
          <code>src/data/tags.json</code>. No tag lookup API is required.
        </p>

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
            {tags.map((t, idx) => {
              const info = tagMap.get(t.id.trim());
              return (
                <tr key={idx}>
                  <td>
                    <input
                      value={t.id}
                      onChange={(e) => updateTag(idx, "id", e.target.value)}
                      placeholder="Mongo ObjectId"
                    />
                    {info?.tagname && (
                      <div className="tag-name-hint">
                        {info.tagname}
                        {info.unit ? ` · ${info.unit}` : ""}
                      </div>
                    )}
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
                    <button
                      className="danger small"
                      onClick={() => removeTagRow(idx)}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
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

      <section className="panel wide">
        <div className="panel-head">
          <h2>
            3. Latest values ({filteredValueRows.length}
            {filteredValueRows.length !== valueRows.length
              ? ` / ${valueRows.length}`
              : ""}
            )
          </h2>
          <button
            className="ghost small"
            onClick={clearValues}
            disabled={!valueRows.length}
          >
            Clear
          </button>
        </div>
        <div className="scroll-box scroll-box-wide">
          <table className="values-table">
            <thead>
              <tr>
                {[
                  ["emitKey", "Emit key"],
                  ["id", "Tag id"],
                  ["tagname", "Tag name"],
                  ["value", "Value"],
                  ["timestamp", "Timestamp"],
                ].map(([field, label]) => (
                  <th key={field}>
                    <div className="column-title">{label}</div>
                    <input
                      className="column-filter"
                      value={valueFilters[field]}
                      onChange={(e) => updateValueFilter(field, e.target.value)}
                      placeholder={`Search ${label.toLowerCase()}...`}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredValueRows.map(({ key, v, id, info }) => {
                const isFresh =
                  recentlyUpdated[key] && now - recentlyUpdated[key] < 1200;
                return (
                  <tr key={key} className={isFresh ? "flash" : ""}>
                    <td>{v.emitKey || key}</td>
                    <td>{id || <span className="muted">—</span>}</td>
                    <td>
                      {info?.tagname || <span className="muted">—</span>}
                      {info?.unit ? (
                        <span className="unit-tag"> {info.unit}</span>
                      ) : null}
                    </td>
                    <td>{stringifyValue(v.val)}</td>
                    <td>{formatTimestamp(v.timestamp)}</td>
                  </tr>
                );
              })}
              {!filteredValueRows.length && (
                <tr>
                  <td colSpan={5} className="empty">
                    {valueRows.length
                      ? "No rows match the column filters."
                      : "No data yet — connect and join a room."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel wide">
        <div className="panel-head">
          <h2>
            4. Raw event log ({filteredLog.length}
            {logFilter ? ` / ${log.length}` : ""})
          </h2>
          <div className="log-controls">
            <span className="event-rate">
              {eventCount} events
              {lastEventAt
                ? ` · last ${Math.max(0, Math.round((now - lastEventAt) / 1000))}s ago`
                : ""}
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
            >
              Auto-scroll
            </button>
            <button
              className="ghost small"
              onClick={downloadLog}
              disabled={!log.length}
            >
              Export
            </button>
            <button
              className="ghost small"
              onClick={clearLog}
              disabled={!log.length}
            >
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
          {!filteredLog.length && (
            <div className="empty">
              {log.length ? "No events match filter." : "No events yet."}
            </div>
          )}
          <div ref={logEndRef} />
        </div>
      </section>
    </div>
  );
}
