import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { io } from "socket.io-client";

// Use only an empty dedicated logical database. Never flush a user's live database.
process.env.REDIS_URL =
  process.env.TEST_REDIS_URL || "redis://127.0.0.1:6379/15";
const { redis, change, snapshot } = await import("../server/core.js");
const center = { lat: 28.57, lng: 77.34 },
  pwd = randomBytes(16).toString("hex");
let child,
  owner = false,
  port = Number(process.env.TEST_PORT || 4179);
const base = "http://127.0.0.1:" + port;
const tokens = {};
async function call(path, method = "GET", token, body) {
  const r = await fetch(base + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + (token || ""),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return [r.status, await r.json()];
}
before(async () => {
  assert.equal(
    await redis.dbsize(),
    0,
    "TEST_REDIS_URL must be a dedicated empty Redis database",
  );
  owner = true;
});
after(async () => {
  if (child && child.exitCode === null) {
    const stopped = once(child, "exit");
    child.kill("SIGTERM");
    await stopped;
  }
  if (owner) {
    const keys = [
      "units",
      "available",
      "heartbeats",
      "cases",
      "hospitals",
      "queue",
      "sequence",
      "users",
      ...(await redis.keys("claim:*")),
    ];
    await redis.del(...keys);
  }
  await redis.quit();
});
test("atomic dispatch prioritizes cardiac, respects radius, picks closest unit and ranks hospitals", async () => {
  for (const [id, lng, cardiac] of [
    ["general", 77.3401, false],
    ["heart", 77.35, true],
  ])
    await change("hospital", id, {
      ...center,
      lng,
      name: id,
      beds: 2,
      cardiac,
    });
  for (const [id, lng] of [
    ["near", 77.3401],
    ["far", 78.4],
  ])
    await change("gps", id, { ...center, lng });
  for (const [id, type] of [
    ["first", "general"],
    ["critical", "cardiac"],
  ])
    await change("create", id, { ...center, type, label: id });
  const attempts = await Promise.all(
    Array.from({ length: 10 }, () => change("dispatch", "")),
  );
  const wins = attempts.filter(Boolean);
  assert.equal(wins.length, 1);
  assert.equal(wins[0].id, "critical");
  assert.equal(wins[0].unit, "near");
  assert.equal(wins[0].hospital, "heart");
  assert.equal(JSON.parse(await redis.hget("hospitals", "heart")).beds, 1);
  await assert.rejects(
    change("hospital", "heart", { beds: 8, expectedBeds: 2, cardiac: true }),
    /Capacity changed/,
  );
  await assert.rejects(
    change("advance", "critical", { unit: "near", status: "completed" }),
    /Invalid/,
  );
  await change("advance", "critical", { unit: "near", status: "transporting" });
  await change("gps", "near", { ...center, lng: 77.3499 });
  const state = await snapshot({ role: "crew", resource: "near" });
  assert.equal(state.cases.length, 1);
  assert.equal(state.cases[0].eta, 1);
  await change("advance", "critical", { unit: "near", status: "completed" });
  assert.equal((await change("dispatch", "")).id, "first");
  assert.equal(await redis.get("claim:near"), "first");
});
test("offline heartbeat and zero beds exclude candidates; FIFO resumes on capacity", async () => {
  await change("gps", "stale", center);
  await redis.zadd("heartbeats", Date.now() - 91000, "stale");
  await change("create", "a", { ...center, type: "general" });
  await change("create", "b", { ...center, type: "general" });
  assert.equal(await change("dispatch", ""), null);
  assert.equal(await redis.zscore("available", "stale"), null);
  for (const id of ["heart", "general"])
    await change("hospital", id, { beds: 0, cardiac: false });
  await change("gps", "stale", center);
  assert.equal(await change("dispatch", ""), null);
  await change("hospital", "general", { beds: 1, cardiac: false });
  assert.equal((await change("dispatch", "")).id, "a");
  await change("cancel", "b");
  assert.equal(await redis.zscore("queue", "b"), null);
});
test("authenticated API and socket enforce four roles and scoped GPS updates", async () => {
  child = spawn(process.execPath, ["server/index.js"], {
    env: {
      ...process.env,
      ADMIN_PASSWORD: pwd,
      PORT: String(port),
      JWT_SECRET: randomBytes(32).toString("hex"),
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await Promise.race([
    once(child.stdout, "data"),
    once(child, "exit").then(() => {
      throw Error("API exited");
    }),
  ]);
  assert.equal((await call("/api/state"))[0], 401);
  tokens.admin = (
    await call("/api/login", "POST", null, { name: "admin", password: pwd })
  )[1].token;
  for (const [role, resource] of [
    ["crew", "test-unit"],
    ["dispatcher", null],
    ["hospital", "heart"],
  ]) {
    assert.equal(
      (
        await call("/api/users", "POST", tokens.admin, {
          name: role,
          password: pwd,
          role,
          resource,
        })
      )[0],
      201,
    );
    tokens[role] = (
      await call("/api/login", "POST", null, { name: role, password: pwd })
    )[1].token;
  }
  assert.equal((await call("/api/users", "GET", tokens.dispatcher))[0], 403);
  assert.equal((await call("/api/cases", "POST", tokens.hospital, {}))[0], 403);
  assert.equal(
    (await call("/api/hospitals/general", "PUT", tokens.hospital, {}))[0],
    403,
  );
  const hs = (await call("/api/state", "GET", tokens.hospital))[1];
  assert.deepEqual(
    hs.hospitals.map((h) => h.id),
    ["heart"],
  );
  assert.equal(
    (await call("/api/location", "POST", tokens.crew, { lat: 92, lng: 0 }))[0],
    400,
  );
  const c = await call("/api/cases", "POST", tokens.dispatcher, {
    ...center,
    label: "Test incident",
    type: "cardiac",
  });
  assert.equal(c[0], 201);
  const sock = io(base, {
    transports: ["websocket"],
    auth: { token: tokens.crew },
    reconnection: false,
  });
  try {
    await once(sock, "connect");
    assert.deepEqual(await sock.timeout(2000).emitWithAck("location", center), {
      ok: true,
    });
    const [view] = await once(sock, "state", {
      signal: AbortSignal.timeout(6000),
    });
    assert.deepEqual(
      view.units.map((u) => u.id),
      ["test-unit"],
    );
  } finally {
    sock.close();
  }
});
