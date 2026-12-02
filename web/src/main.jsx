import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { io } from "socket.io-client";
import { FleetMap } from "./Map";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import { Activity, Ambulance, BedDouble, Building2, CheckCheck, ClipboardList, Cross, LayoutDashboard, ListTodo, LogOut, MapPinned, Plus, Radio, Users } from "lucide-react";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "./style.css";
const api = import.meta.env.VITE_API_URL || location.origin;
const roles = {
  admin: "Administration",
  dispatcher: "Dispatch desk",
  crew: "Crew console",
  hospital: "Hospital desk",
};
const captions = {
  admin: "Network administration",
  dispatcher: "Incident coordination",
  crew: "Field operations",
  hospital: "Receiving operations",
};
const navIcons = {Overview: LayoutDashboard, Incidents: ClipboardList, Fleet: Ambulance, Capacity: BedDouble, Accounts: Users, "New incident": Plus};
const metricIcons = {"Open beds":BedDouble,"Queued incidents":ListTodo,"Unit identifier":Ambulance,"Available units":Ambulance,"Expected arrivals":Ambulance,"Active assignments":Activity,"Current assignments":ClipboardList,"Completed handovers":CheckCheck,"Handovers received":CheckCheck};
const empty = { cases: [], units: [], hospitals: [] };
const field = (name, title, type = "text", props = {}) => (
  <label>
    {title}
    <input required name={name} type={type} {...props} />
  </label>
);
async function request(path, token, method = "GET", body) {
  let res;
  try {
    res = await fetch(api + path, {
      method,
      headers: {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw Error("Cannot reach dispatch API. Check your connection.");
  }
  const json = await res
    .json()
    .catch(() => ({ error: "Invalid API response" }));
  if (!res.ok)
    throw Object.assign(Error(json.error || "Request failed"), {
      status: res.status,
    });
  return json;
}
function Brand() {
  return (
    <div className="brand">
      <span className="brandmark"><Activity size={23} aria-hidden="true"/></span>Relay
      <span className="brandtag">Ambulance operations</span>
    </div>
  );
}
function Login({ enter }) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      enter(
        await request(
          "/api/login",
          null,
          "POST",
          Object.fromEntries(new FormData(e.target)),
        ),
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login">
      <section className="loginIntro">
        <Brand />
        <div>
          <h1>Ambulance<br/>dispatch</h1>
          <p>Coordinate crews, track arrivals, and manage hospital capacity.</p>
        </div>
        <div className="loginRoute" aria-hidden="true"><Ambulance/><span/><MapPinned/><span/><Building2/></div>
      </section>
      <section className="loginForm">
        <form onSubmit={submit}>

          <h2>Sign in</h2>
          <p>Use your dispatch network account.</p>
          {field("name", "Username", "text", { autoComplete: "username" })}
          {field("password", "Password", "password", {
            autoComplete: "current-password",
          })}
          {error && <p role="alert">{error}</p>}
          <button disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        </form>
      </section>
    </main>
  );
}
function Dashboard({ session, logout }) {
  const { token, user } = session,
    role = user.role,
    ops = ["admin", "dispatcher"].includes(role);
  const [data, setData] = useState(empty),
    [users, setUsers] = useState([]),
    [connection, setConnection] = useState("Connecting"),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [sharing, setSharing] = useState(false),
    [gps, setGps] = useState(""),
    [coords, setCoords] = useState({ lat: "", lng: "" }),
    [accountRole, setAccountRole] = useState("dispatcher");
  const socket = useRef(),
    [tab, setTab] = useState(role === "admin" ? "Accounts" : "Overview");
  const read = () => request("/api/state", token).then(setData);
  const readUsers = () => request("/api/users", token).then(setUsers);
  useEffect(() => {
    const fail = (e) => (e.status === 401 ? logout() : setMessage(e.message));
    read().catch(fail);
    if (role === "admin") readUsers().catch(fail);
    const s = io(api, { auth: { token }, transports: ["websocket"] });
    socket.current = s;
    s.on("state", setData)
      .on("connect", () => setConnection("Live"))
      .on("disconnect", () => setConnection("Disconnected"))
      .on("connect_error", (e) =>
        setConnection(
          e.message.includes("expired") ? "Session expired" : "Reconnecting",
        ),
      );
    return () => s.disconnect();
  }, [token]);
  useEffect(() => {
    if (!sharing) return;
    if (!navigator.geolocation) {
      setGps("Location is unavailable on this device.");
      setSharing(false);
      return;
    }
    let cancelled = false,
      pending = false;
    function update() {
      if (cancelled || pending || !socket.current?.connected) return;
      pending = true;
      navigator.geolocation.getCurrentPosition(
        (p) => {
          pending = false;
          if (cancelled) return;
          socket.current
            .timeout(2500)
            .emit(
              "location",
              { lat: p.coords.latitude, lng: p.coords.longitude },
              (err, result) => {
                if (!cancelled)
                  setGps(
                    err || result?.error ? "GPS update failed" : "GPS active",
                  );
              },
            );
        },
        (e) => {
          pending = false;
          if (!cancelled) {
            setGps(e.message);
            if (e.code === 1) setSharing(false);
          }
        },
        { enableHighAccuracy: true, maximumAge: 2500, timeout: 8000 },
      );
    }
    update();
    const send = setInterval(update, 3000);
    return () => {
      cancelled = true;
      clearInterval(send);
    };
  }, [sharing]);
  async function act(fn, notice) {
    setBusy(true);
    setMessage("");
    try {
      await fn();
      await read();
      setMessage(notice);
    } catch (e) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  }
  function form(handler, notice) {
    return (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.currentTarget));
      act(() => handler(body), notice);
    };
  }
  const active = data.cases.filter((c) =>
    ["assigned", "transporting"].includes(c.status),
  );
  const tabs = [
    "Overview",
    "Incidents",
    ...(ops ? ["Fleet"] : []),
    ...(["hospital", "admin"].includes(role) ? ["Capacity"] : []),
    ...(role === "admin" ? ["Accounts"] : []),
  ];
  const openBeds = data.hospitals.reduce((total, h) => total + h.beds, 0);
  const completed = data.cases.filter(c => c.status === "completed").length;
  const metrics = role === "hospital"
    ? [[openBeds, "Open beds"], [active.length, "Expected arrivals"], [completed, "Handovers received"]]
    : role === "crew"
      ? [[user.resource, "Unit identifier"], [active.length, "Current assignments"], [completed, "Completed handovers"]]
      : [[data.cases.filter(c => c.status === "queued").length, "Queued incidents"], [active.length, "Active assignments"], [data.units.filter(u => u.online && !u.caseId).length, "Available units"], [openBeds, "Open beds"]];
  function caseCard(c) {
    return (
      <article className="case" key={c.id}>
        <div>
          <span className={"badge " + c.type}>{c.type === "cardiac" ? "Cardiac" : "General"}</span>
          <h3>{c.label}</h3>
          <small>
            {[c.unit, data.hospitals.find((h) => h.id === c.hospital)?.name]
              .filter(Boolean)
              .join(" · ") || "Awaiting assignment"}
          </small>
        </div>
        <div className="caseEnd">
          <strong className={"caseStatus "+c.status}>{c.status}</strong>
          {c.eta != null && <small>Est. {c.eta} min</small>}
          {ops && c.status === "queued" && (
            <button
              className="sub"
              disabled={busy}
              onClick={() =>
                act(
                  () => request("/api/cases/" + c.id, token, "DELETE"),
                  "Incident cancelled",
                )
              }
            >
              Cancel
            </button>
          )}
          {role === "crew" &&
            ["assigned", "transporting"].includes(c.status) && (
              <button
                disabled={busy}
                onClick={() =>
                  act(
                    () =>
                      request("/api/cases/" + c.id, token, "PATCH", {
                        status:
                          c.status === "assigned"
                            ? "transporting"
                            : "completed",
                      }),
                    "Status updated",
                  )
                }
              >
                {c.status === "assigned"
                  ? "Confirm pickup"
                  : "Confirm handover"}
              </button>
            )}
        </div>
      </article>
    );
  }
  const incidentBoard = (              <section className="panel">
                <div className="panelHead">
                  <h2>{role === "crew" ? "My assignments" : role === "hospital" ? "Incoming cases" : "Incident board"}</h2>
                  <small>{data.cases.length} total</small>
                </div>
                <div className="cases">
                  {data.cases.map(caseCard)}
                  {!data.cases.length && (
                    <p className="empty">
                      {ops
                        ? "New incidents will appear here."
                        : "Assigned incidents will appear here."}
                    </p>
                  )}
                </div>
              </section>);
  const fleetBoard = (            <section className="panel">
              <div className="panelHead">
                <h2>Unit status</h2>
              </div>
              <div className="tableHead"><span>Unit ID</span><span>Status</span><span>Last heartbeat</span></div>
              {data.units.map((u) => (
                <div className="row" key={u.id}>
                  <b>{u.id}</b>
                  <span className={"unitState "+(!u.online?"offline":u.caseId?"busy":"available")}>
                    {!u.online
                      ? "Offline"
                      : u.caseId
                        ? "On assignment"
                        : "Available"}
                  </span>
                  <small>{new Date(u.lastSeen).toLocaleTimeString()}</small>
                </div>
              ))}
              {!data.units.length && (
                <p className="empty">No units reporting.</p>
              )}
            </section>);
  function navigate(t){setTab(t);setMessage("");}
  const heading = tab === "Overview" ? roles[role] : tab === "Accounts" ? "Account management" : tab === "Fleet" ? "Unit directory" : tab === "Capacity" ? "Hospital capacity" : tab;
  return (
    <div className="workspace">
      <aside className="rail">
        <Brand/>
        <nav aria-label="Workspace navigation">{tabs.map(t=>{
          const Icon=navIcons[t];
          return <button key={t} aria-current={t===tab?"page":undefined} className={t===tab?"selected":""} onClick={()=>navigate(t)}><Icon size={17}/>{t}</button>;
        })}</nav>
        <div className="profile"><span className="avatar">{user.name.slice(0,2).toUpperCase()}</span><div><b>{user.name}</b><small>{role}</small></div><button className="logout" aria-label="Sign out" title="Sign out" onClick={logout}><LogOut size={16}/></button></div>
      </aside>
      <main className={"shell workspace-" + role}>
        <header className="topbar"><span>Operations <i>/</i> {tab}</span><span className={"status "+(connection==="Live"?"live":"")}>{connection==="Live"?"Connected":connection}</span></header>
        <div className="bodyContent"><div className="title"><div><h1>{heading}</h1><p>{user.resource ? user.resource+" · " : ""}{captions[role]}</p></div>
        {ops && tab!=="New incident" && <button className="primary" onClick={()=>navigate("New incident")}><Plus size={16}/>New incident</button>}</div>
        {message && (
          <p role="status" className="notice">
            {message}
          </p>
        )}
        {tab === "Overview" && (
          <>
            <div className="metrics">
              {metrics.map(([n, s]) => {const Icon=metricIcons[s];return (
                <section key={s}>
                  <div className="metricLabel"><Icon size={17}/><span>{s}</span></div>
                  <b>{n}</b>
                </section>
              )})}
            </div>
            {role === "crew" && (
              <section className="panel gps">
                <div>
                  <h2>Location sharing</h2>
                  <small>
                    {gps || "Start sharing from the assigned ambulance."}
                  </small>
                </div>
                <button
                  onClick={() => {
                    setSharing(!sharing);
                    setGps(
                      sharing
                        ? "Sharing stopped"
                        : "Waiting for GPS permission",
                    );
                  }}
                >
                  {sharing ? "Stop sharing" : "Share my location"}
                </button>
              </section>
            )}
            <div className="grid operationsGrid">
              <section className="panel mapPanel">
                <div className="panelHead">
                  <h2>{role === "crew" ? "Assignment map" : role === "hospital" ? "Arrival map" : "Fleet map"}</h2>
                  <small>{data.units.length} {data.units.length === 1 ? "unit" : "units"}</small>
                </div>
                <FleetMap data={data} />
                <div className="legend">
                  <span><i className="keyUnit"/>Ambulance</span>
                  <span><i className="keyHospital"/>Hospital</span>
                  <span><i className="keyIncident"/>Incident</span>
                  <span><i className="keyOffline"/>Offline</span>
                </div>
              </section>
              {incidentBoard}
            </div>
            {fleetBoard}
          </>
        )}
        {tab === "Incidents" && incidentBoard}
        {tab === "Fleet" && fleetBoard}
        {tab === "New incident" && (
          <div className="grid">
            <section className="panel inset">
              <h2>Incident details</h2>
              <form
                onSubmit={form(async (b) => {
                  await request("/api/cases", token, "POST", {
                    ...b,
                    lat: Number(coords.lat),
                    lng: Number(coords.lng),
                  });
                  setTab("Overview");
                }, "Incident queued")}
              >
                {field("label", "Incident label", "text", {
                  maxLength: 80,
                  placeholder: "e.g. Sector 18 pickup",
                })}
                <label>
                  Case priority
                  <select name="type">
                    <option value="general">General</option>
                    <option value="cardiac">Critical · cardiac</option>
                  </select>
                </label>
                <p>Choose a pickup point on the map or enter coordinates.</p>
                {["lat", "lng"].map((k) => (
                  <label key={k}>
                    {k === "lat" ? "Latitude" : "Longitude"}
                    <input
                      type="number"
                      step="any"
                      required
                      value={coords[k]}
                      onChange={(e) =>
                        setCoords({ ...coords, [k]: e.target.value })
                      }
                    />
                  </label>
                ))}
                <button disabled={busy}>Queue incident</button>
              </form>
            </section>
            <section className="panel">
              <div className="panelHead">
                <h2>Pickup location</h2>
              </div>
              <FleetMap
                data={{
                  ...data,
                  cases:
                    coords.lat && coords.lng
                      ? [
                          {
                            id: "new",
                            label: "Pickup",
                            status: "queued",
                            lat: Number(coords.lat),
                            lng: Number(coords.lng),
                          },
                        ]
                      : [],
                }}
                onPick={(p) =>
                  setCoords({ lat: p.lat.toFixed(6), lng: p.lng.toFixed(6) })
                }
              />
            </section>
          </div>
        )}
        {tab === "Capacity" && (
          <div className="forms">
            {data.hospitals.map((h) => (
              <section
                key={[h.id, h.beds, h.cardiac].join("-")}
                className="panel inset"
              >
                <h2>{h.name}</h2>
                <small>
                  {h.id} · {h.beds} open beds
                </small>
                <form
                  onSubmit={form(
                    (b) =>
                      request("/api/hospitals/" + h.id, token, "PUT", {
                        beds: Number(b.beds),
                        expectedBeds: h.beds,
                        cardiac: !!b.cardiac,
                      }),
                    "Capacity updated",
                  )}
                >
                  {field("beds", "Open beds", "number", {
                    min: 0,
                    max: 10000,
                    defaultValue: h.beds,
                  })}
                  <label className="check">
                    <input
                      type="checkbox"
                      name="cardiac"
                      defaultChecked={h.cardiac}
                    />{" "}
                    Cardiac specialty
                  </label>
                  <button disabled={busy}>Update capacity</button>
                </form>
              </section>
            ))}
            {role === "admin" && (
              <section className="panel inset">
                <h2>Register hospital</h2>
                <form
                  onSubmit={form((b) => {
                    if (data.hospitals.some((h) => h.id === b.id))
                      throw Error("Hospital ID already exists");
                    return request(
                      "/api/hospitals/" + encodeURIComponent(b.id),
                      token,
                      "PUT",
                      {
                        ...b,
                        lat: +b.lat,
                        lng: +b.lng,
                        beds: +b.beds,
                        cardiac: !!b.cardiac,
                      },
                    );
                  }, "Hospital registered")}
                >
                  {field("id", "Hospital ID")}
                  {field("name", "Hospital name")}
                  {field("lat", "Latitude", "number", { step: "any" })}
                  {field("lng", "Longitude", "number", { step: "any" })}
                  {field("beds", "Open beds", "number", { min: 0, max: 10000 })}
                  <label className="check">
                    <input type="checkbox" name="cardiac" /> Cardiac specialty
                  </label>
                  <button disabled={busy}>Add hospital</button>
                </form>
              </section>
            )}
          </div>
        )}
        {tab === "Accounts" && (
          <div className="grid">
            <section className="panel inset">
              <h2>Create account</h2>
              <form
                onSubmit={form(async (b) => {
                  await request("/api/users", token, "POST", b);
                  await readUsers();
                }, "Account created")}
              >
                {field("name", "Username")}
                {field("password", "Password", "password", {
                  minLength: 12,
                  autoComplete: "new-password",
                })}
                <label>
                  Role
                  <select
                    name="role"
                    value={accountRole}
                    onChange={(e) => setAccountRole(e.target.value)}
                  >
                    {Object.keys(roles).map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                </label>
                {["crew", "hospital"].includes(accountRole) &&
                  field(
                    "resource",
                    accountRole === "crew" ? "Unit ID" : "Hospital ID",
                  )}
                <button disabled={busy}>Create account</button>
              </form>
            </section>
            <section className="panel">
              <div className="panelHead">
                <h2>Network accounts</h2>
              </div>
              {users.map((u) => (
                <div className="row" key={u.name}>
                  <b>{u.name}</b>
                  <span>{u.role}</span>
                  <small>{u.resource}</small>
                </div>
              ))}
            </section>
          </div>
        )}
        </div>
      </main>
    </div>
  );
}
function App() {
  const [session, setSession] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem("relay.session"));
    } catch {
      return null;
    }
  });
  function logout() {
    sessionStorage.removeItem("relay.session");
    setSession(null);
  }
  return session ? (
    <Dashboard session={session} logout={logout} />
  ) : (
    <Login
      enter={(s) => {
        sessionStorage.setItem("relay.session", JSON.stringify(s));
        setSession(s);
      }}
    />
  );
}
createRoot(document.getElementById("root")).render(<App />);
