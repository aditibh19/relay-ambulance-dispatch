import { readFileSync } from "node:fs";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import Redis from "ioredis";
export const redis = new Redis(
  process.env.REDIS_URL || "redis://127.0.0.1:6379",
  { maxRetriesPerRequest: 2 },
);
redis.defineCommand("transition", {
  numberOfKeys: 0,
  lua: readFileSync(new URL("./state.lua", import.meta.url), "utf8"),
});
export async function change(op, id, data = {}) {
  const result = JSON.parse(
    await redis.transition(op, id, JSON.stringify(data)),
  );
  if (result?.error)
    throw Object.assign(new Error(result.error), { status: 409 });
  return result;
}
export function point(data) {
  if (
    !Number.isFinite(data.lat) ||
    Math.abs(data.lat) > 85.05112878 ||
    !Number.isFinite(data.lng) ||
    Math.abs(data.lng) > 180
  )
    throw Object.assign(new Error("Enter valid numeric coordinates"), {
      status: 400,
    });
  return { lat: data.lat, lng: data.lng };
}
export function passwordHash(password, salt = randomBytes(16).toString("hex")) {
  return salt + "." + scryptSync(password, salt, 32).toString("hex");
}
export function verifyPassword(password, hash) {
  const computed = passwordHash(password, hash.split(".")[0]);
  return timingSafeEqual(Buffer.from(computed), Buffer.from(hash));
}
export function distance(a, b) {
  const r = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
    Math.cos(a.lat * r) *
      Math.cos(b.lat * r) *
      Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}
export async function snapshot(user) {
  const [units, hospitals, cases] = await redis
    .multi()
    .hvals("units")
    .hvals("hospitals")
    .hvals("cases")
    .exec()
    .then((rows) =>
      rows.map(([err, values]) => {
        if (err) throw err;
        return values.map(JSON.parse);
      }),
    );
  const ops = ["admin", "dispatcher"].includes(user.role);
  const visible = cases
    .filter(
      (c) =>
        ops ||
        (user.role === "crew"
          ? c.unit === user.resource
          : c.hospital === user.resource),
    )
    .sort((a, b) => b.created - a.created);
  const visibleUnits = units.filter(
    (u) =>
      ops ||
      (user.role === "crew"
        ? u.id === user.resource
        : visible.some(
            (c) =>
              c.unit === u.id &&
              ["assigned", "transporting"].includes(c.status),
          )),
  );
  for (const u of visibleUnits) u.online = u.lastSeen > Date.now() - 90000;
  for (const c of visible) {
    const u = visibleUnits.find((v) => v.id === c.unit);
    const dest =
      c.status === "assigned" ? c : hospitals.find((h) => h.id === c.hospital);
    if (u?.online && dest && ["assigned", "transporting"].includes(c.status))
      c.eta = Math.ceil((distance(u, dest) / 30) * 60);
  }
  return {
    units: visibleUnits,
    hospitals: hospitals.filter(
      (h) =>
        ops ||
        (user.role === "hospital"
          ? h.id === user.resource
          : visible.some((c) => c.hospital === h.id)),
    ),
    cases: visible,
  };
}
