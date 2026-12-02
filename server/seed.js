import { change, redis, passwordHash } from "./core.js";
const password = process.env.DEMO_PASSWORD;
if (!password || password.length < 12)
  throw Error("Set DEMO_PASSWORD (12 characters minimum) for sample accounts.");
for (const [id, name, lat, lng, beds, cardiac] of [
  ["north", "North District Medical Centre", 28.585, 77.329, 8, true],
  ["east", "Eastside General Hospital", 28.558, 77.369, 12, false],
  ["central", "Central Heart Institute", 28.574, 77.345, 4, true],
]) {
  if (!(await redis.hexists("hospitals", id)))
    await change("hospital", id, { name, lat, lng, beds, cardiac });
}
for (const [name, role, resource] of [
  ["dispatch", "dispatcher", null],
  ["crew", "crew", "MED-12"],
  ["hospital", "hospital", "central"],
]) {
  await redis.hsetnx(
    "users",
    name,
    JSON.stringify({ name, role, resource, hash: passwordHash(password) }),
  );
}
for (const [id, lat, lng] of [
  ["MED-12", 28.57, 77.34],
  ["MED-24", 28.584, 77.331],
  ["MED-31", 28.55, 77.36],
]) {
  await change("gps", id, { lat, lng });
}
console.log(
  "Sample hospitals, accounts and three stationary GPS readings are ready. Units go offline after 90 seconds without updates.",
);
await redis.quit();
