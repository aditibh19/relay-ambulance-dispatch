import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import jwt from "jsonwebtoken";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { Server } from "socket.io";
import {
  redis,
  change,
  point,
  snapshot,
  passwordHash,
  verifyPassword,
} from "./core.js";

const secret = process.env.JWT_SECRET,
  origin = process.env.WEB_ORIGIN || "http://localhost:5173";
if (!secret || secret.length < 32)
  throw Error("Set JWT_SECRET to at least 32 characters");
const roles = ["admin", "dispatcher", "crew", "hospital"];
const idPattern = /^[a-zA-Z0-9_-]{1,48}$/;
const requireValue = (ok, message) => {
  if (!ok) throw Object.assign(Error(message), { status: 400 });
};
const run = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res)).catch(next);
const publicUser = ({ name, role, resource }) => ({ name, role, resource });
const app = express(),
  server = createServer(app);
app.disable("x-powered-by");
app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS || 0));
app.use(cors({ origin }), express.json({ limit: "8kb" }));
const io = new Server(server, { cors: { origin }, transports: ["websocket"] });
const auth = (token) =>
  jwt.verify(token, secret, { algorithms: ["HS256"], issuer: "relay" });
const allow =
  (...roles) =>
  (req, res, next) =>
    roles.includes(req.user.role)
      ? next()
      : res.status(403).json({ error: "Permission denied" });
app.get(
  "/health",
  run(async (_, res) => res.json({ redis: await redis.ping() })),
);
app.post(
  "/api/login",
  rateLimit({
    windowMs: 60000,
    limit: 25,
    message: { error: "Too many attempts. Try again in a minute." },
  }),
  run(async (req, res) => {
    const { name, password } = req.body;
    requireValue(
      typeof name === "string" &&
        typeof password === "string" &&
        password.length <= 200,
      "Invalid sign-in details",
    );
    const raw = await redis.hget("users", name),
      account = raw && JSON.parse(raw);
    if (!account || !verifyPassword(password, account.hash))
      return res.status(401).json({ error: "Incorrect username or password" });
    const user = publicUser(account);
    res.json({
      user,
      token: jwt.sign(user, secret, {
        expiresIn: "8h",
        issuer: "relay",
        algorithm: "HS256",
      }),
    });
  }),
);
app.use("/api", (req, res, next) => {
  try {
    req.user = auth(req.headers.authorization?.replace(/^Bearer /, ""));
    next();
  } catch {
    res.status(401).json({ error: "Sign in to continue" });
  }
});
app.get(
  "/api/state",
  run(async (req, res) => res.json(await snapshot(req.user))),
);
app.get(
  "/api/users",
  allow("admin"),
  run(async (_, res) =>
    res.json(
      (await redis.hvals("users")).map((s) => publicUser(JSON.parse(s))),
    ),
  ),
);
app.post(
  "/api/users",
  allow("admin"),
  run(async (req, res) => {
    const { name, password, role, resource } = req.body;
    requireValue(
      typeof name === "string" &&
        idPattern.test(name) &&
        roles.includes(role) &&
        typeof password === "string" &&
        password.length >= 12 &&
        password.length <= 200,
      "Use a valid username, role, and a 12–200 character password",
    );
    requireValue(
      !["crew", "hospital"].includes(role) ||
        (typeof resource === "string" && idPattern.test(resource)),
      "Resource ID required",
    );
    if (role === "hospital")
      requireValue(
        await redis.hexists("hospitals", resource),
        "Create the hospital first",
      );
    const account = {
      name,
      role,
      resource: ["crew", "hospital"].includes(role) ? resource : null,
    };
    const added = await redis.hsetnx(
      "users",
      name,
      JSON.stringify({ ...account, hash: passwordHash(password) }),
    );
    res
      .status(added ? 201 : 409)
      .json(added ? account : { error: "Username already exists" });
  }),
);
app.post(
  "/api/cases",
  allow("dispatcher", "admin"),
  run(async (req, res) => {
    const { type, label } = req.body;
    requireValue(
      ["cardiac", "general"].includes(type) &&
        typeof label === "string" &&
        label.trim().length > 0 &&
        label.length <= 80,
      "Case label and type required",
    );
    const id = randomUUID();
    await change("create", id, {
      ...point(req.body),
      type,
      label: label.trim(),
    });
    res.status(201).json({ id });
  }),
);
app.delete(
  "/api/cases/:id",
  allow("dispatcher", "admin"),
  run(async (req, res) => res.json(await change("cancel", req.params.id))),
);
app.patch(
  "/api/cases/:id",
  allow("crew"),
  run(async (req, res) =>
    res.json(
      await change("advance", req.params.id, {
        unit: req.user.resource,
        status: req.body.status,
      }),
    ),
  ),
);
app.post(
  "/api/location",
  allow("crew"),
  run(async (req, res) =>
    res.json(await change("gps", req.user.resource, point(req.body))),
  ),
);
app.put(
  "/api/hospitals/:id",
  allow("admin", "hospital"),
  run(async (req, res) => {
    const { id } = req.params,
      { name, beds, cardiac } = req.body;
    if (req.user.role === "hospital" && req.user.resource !== id)
      return res.status(403).json({ error: "Permission denied" });
    requireValue(
      idPattern.test(id) &&
        Number.isInteger(beds) &&
        beds >= 0 &&
        beds <= 10000 &&
        typeof cardiac === "boolean",
      "Invalid hospital capacity or ID",
    );
    const stored = await redis.hget("hospitals", id);
    if (stored)
      requireValue(
        Number.isInteger(req.body.expectedBeds),
        "Supply the last observed expectedBeds",
      );
    if (!stored)
      requireValue(
        req.user.role === "admin" &&
          typeof name === "string" &&
          name.trim() &&
          name.length <= 80,
        "Hospital name required",
      );
    res.json(
      await change("hospital", id, {
        ...(stored ? JSON.parse(stored) : { ...point(req.body), name }),
        beds,
        cardiac,
        expectedBeds: req.body.expectedBeds,
      }),
    );
  }),
);
app.use("/api", (_, res) =>
  res.status(404).json({ error: "Unknown endpoint" }),
);
app.use((err, req, res, next) => {
  if (err.status >= 400 && err.status < 500)
    return res.status(err.status).json({ error: err.message });
  console.error(err.message);
  res.status(503).json({ error: "Service temporarily unavailable" });
});
io.use((socket, next) => {
  try {
    socket.data.user = auth(socket.handshake.auth.token);
    next();
  } catch {
    next(Error("Sign-in expired"));
  }
});
io.on("connection", (socket) => {
  const user = socket.data.user;
  const expiry = setTimeout(
    () => socket.disconnect(true),
    Math.max(0, user.exp * 1000 - Date.now()),
  );
  socket.on("disconnect", () => clearTimeout(expiry));
  socket.on("location", async (data, ack) => {
    if (typeof ack !== "function") return;
    if (user.role !== "crew") return ack({ error: "Permission denied" });
    try {
      await change("gps", user.resource, point(data));
      ack({ ok: true });
    } catch (e) {
      ack({ error: e.status ? e.message : "Location update failed" });
    }
  });
});
if (process.env.ADMIN_PASSWORD) {
  requireValue(
    process.env.ADMIN_PASSWORD.length >= 12,
    "ADMIN_PASSWORD needs 12 characters",
  );
  await redis.hsetnx(
    "users",
    "admin",
    JSON.stringify({
      name: "admin",
      role: "admin",
      resource: null,
      hash: passwordHash(process.env.ADMIN_PASSWORD),
    }),
  );
}
let busy = false;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    for (
      let count = 0;
      count < 32 && (await change("dispatch", ""));
      count++
    ) {}
    const filtered = new Map();
    for (const socket of io.sockets.sockets.values()) {
      const user = socket.data.user,
        key = JSON.stringify([user.role, user.resource]);
      if (!filtered.has(key)) filtered.set(key, await snapshot(user));
      socket.emit("state", filtered.get(key));
    }
  } catch (e) {
    console.error("Dispatch cycle:", e.message);
  } finally {
    busy = false;
  }
}
const timer = setInterval(tick, 3000);
server.listen(Number(process.env.PORT || 4000), "0.0.0.0", () =>
  console.log("Relay dispatch API ready"),
);
process.on("SIGTERM", () => {
  clearInterval(timer);
  io.close();
  server.close();
  redis.disconnect();
});
