import Redis from "ioredis";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
const r = new Redis(process.env.REDIS_URL || "redis://127.0.0.1:6379");
const key = "bench:" + randomUUID(),
  n = 10000;
try {
  for (let start = 0; start < n; start += 500) {
    const args = [];
    for (let i = start; i < start + 500; i++)
      args.push(
        77.1 + (i % 100) / 250,
        28.4 + Math.floor(i / 100) / 250,
        "unit-" + i,
      );
    await r.geoadd(key, ...args);
  }
  const query = () =>
    r.geosearch(
      key,
      "FROMLONLAT",
      77.34,
      28.57,
      "BYRADIUS",
      50,
      "km",
      "ASC",
      "COUNT",
      1,
    );
  for (let i = 0; i < 100; i++) await query();
  const times = [];
  for (let i = 0; i < 1000; i++) {
    const start = performance.now();
    await query();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  console.log(
    JSON.stringify(
      {
        units: n,
        samples: times.length,
        measure: "client round trip, nearest eligible unit, 50 km",
        p50_ms: times[499],
        p95_ms: times[949],
        p99_ms: times[989],
        max_ms: times.at(-1),
      },
      null,
      2,
    ),
  );
} finally {
  await r.del(key);
  await r.quit();
}
