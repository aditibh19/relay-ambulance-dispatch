# Relay · Ambulance dispatch

A full-stack portfolio project for coordinating simulated ambulance incidents, crew locations and hospital capacity. The four workspaces share a React and Leaflet frontend, a Node.js REST and Socket.IO service, and a persistent Redis data store. Use fictional incidents and sample facilities for demonstrations.

## Run with Docker Desktop

From the extracted project directory, with Node.js 22 and Docker Compose installed:

```sh
node scripts/setup.mjs
docker compose up --build -d
docker compose exec api node server/seed.js
```

Open **http://localhost:8080**. Setup generates unique local passwords in **.env** and preserves them on subsequent runs. Use the following sample identities in separate browser tabs. Session storage keeps each sign-in local to its tab.

| Username | Password in .env | Workspace |
| --- | --- | --- |
| admin | ADMIN_PASSWORD | Register hospitals and users, view fleet data and create incidents |
| dispatch | DEMO_PASSWORD | Enter pickups, inspect the queue and track units |
| crew | DEMO_PASSWORD | Share the position of MED-12, confirm pickup and handover |
| hospital | DEMO_PASSWORD | Monitor Central Heart Institute arrivals and update open beds |

**Try one complete dispatch.** Seed the data, sign in as dispatch, choose **New incident**, and submit a cardiac pickup at **28.5700, 77.3400** with a fictional label. Within one dispatch cycle the board should show MED-12 and Central Heart Institute. In the crew tab, confirm pickup and then handover. The hospital tab shows the reservation. The unit becomes eligible again if its heartbeat is fresh.

Seeding supplies one simulated GPS reading per unit in Noida. Those units expire after 90 seconds. To replay the stationary demo, rerun the seed command. To use actual tracking, use **Share my location** in the crew tab and allow location access. Use a pickup near the actual crew location. GPS requires localhost or HTTPS. If the browser pauses background activity or denies location permission, that device may go offline. Disable sharing for the stationary Noida demo.

Stop the stack with `docker compose down`. The named Redis volume retains records and existing account passwords.

## Run without Docker

Start a dedicated Redis 7.2+ instance on localhost:6379, then:

```sh
npm ci
npm run setup
npm run seed
npm start
```

In another terminal run `npm run dev` and open the Vite address (normally http://localhost:5173). Vite proxies REST and Socket.IO traffic to port 4000. An alternate Redis address can be set in .env with REDIS_URL. The API also accepts PORT and WEB_ORIGIN. Frontend builds for separate hosts require VITE_API_URL at build time.

## Dispatch and tracking

1. The server records each request in a Redis hash and a sorted-set queue. Cardiac cases receive the higher priority tier. A Redis sequence preserves arrival order within each tier.
2. Every three seconds a Lua transaction removes expired units and considers queued cases in priority order. It skips cases that cannot be served so a distant pickup cannot block the queue. Redis GEOSEARCH selects the closest fresh, idle unit within 50 km.
3. Among hospitals with open beds, the score is **0.50 × specialty fit + 0.35 / (1 + km / 10) + 0.15 × min(open beds, 20) / 20**. Generic incidents match either specialty. Cardiac incidents prefer a cardiac facility. Equal scores resolve by hospital ID. Facilities, scores and priority tiers are demonstration assumptions.
4. The same transaction claims the unit with SET NX, removes it from the availability index, reserves one bed and records the assignment. Concurrent dispatch workers cannot award the same unit twice. Pickup changes the incident to transporting. Handover releases the unit while the occupied bed remains deducted. The hospital can later report freed capacity. An offline assigned unit retains its case for continuity.
5. The crew browser requests fresh GPS coordinates every three seconds. The server broadcasts a role-filtered snapshot every three seconds, and clients display disconnected state if the socket drops. An ETA uses straight-line distance and an assumed 30 km/h: pickup before collection, hospital after collection. Road routing and traffic data are outside this model.
6. JWTs expire after eight hours. REST and WebSocket entry points enforce roles and resource IDs server-side. Passwords use per-account salted scrypt hashes. Accounts are created by the administrator. The admin bootstrap password applies only when first creating the account.

## HTTP API

Except for login and health, send `Authorization: Bearer <token>`. API errors return an error string and an HTTP status.

| Method and path | Access | Input or output |
| --- | --- | --- |
| GET /health | Public | Redis PING readiness |
| POST /api/login | Public | name, password → token, user |
| GET /api/state | All | Scoped cases, hospitals, units and ETA |
| POST /api/cases | Admin, dispatcher | label, type (cardiac/general), lat, lng |
| DELETE /api/cases/:id | Admin, dispatcher | Cancel a queued case |
| PATCH /api/cases/:id | Assigned crew | status (transporting/completed) |
| POST /api/location | Crew | lat, lng for own unit |
| PUT /api/hospitals/:id | Admin, own hospital | beds, cardiac, expectedBeds for updates. Creation requires admin, name, lat, lng |
| GET /api/users | Admin | Account identities and roles |
| POST /api/users | Admin | name, password, role, resource. Resource is the crew unit ID or registered facility ID |

WebSockets use `auth: {token}` at connection time. Crews emit `location` with coordinates and an acknowledgement callback. Clients receive `state` snapshots. Data persistence and atomic operations target one Redis primary. The dashboard reads the case history in memory, so large retained histories need pagination or archiving.

## Verification and benchmark

With a local Redis instance running, use `npm test`, `npm run build` and `npm run bench`. Tests require an empty dedicated logical database and default to localhost database 15. Override with TEST_REDIS_URL if needed. The benchmark uses a unique temporary key and deletes it on completion.

Three integration tests cover competing dispatch attempts, priority and FIFO, radius, routing, capacity reservation, stale capacity edits, case transitions, ETA, offline detection, four-role REST authorization and authenticated Socket.IO updates. The frontend production bundle was built successfully.

The included benchmark result is from Redis 7.2.7 on loopback with 10,000 synthetic unit locations, 100 warmups and 1,000 sequential queries. Median **1.15 ms**, p95 **1.91 ms**, p99 **3.34 ms**, max **7.20 ms**. This measures a Redis client round trip for nearest-unit lookup. Queue scheduling, hospital scoring, Internet latency and display refresh are separate. The scheduler runs every three seconds.

## GitHub, Render and Vercel

Deployment configuration is included. No provider credentials or live deployment URL are bundled.

1. Push the extracted project, including .github, to a GitHub repository. The workflow runs tests against Redis, builds the frontend and builds both Compose images.
2. Import render.yaml as a Render Blueprint. It specifies a Docker API service and a persistent Key Value service on starter plans. Review provider pricing before provisioning. Set ADMIN_PASSWORD (12+ characters) and WEB_ORIGIN to your exact HTTPS frontend origin. JWT_SECRET is generated on Render. Check the API's /health for a Redis PONG.
3. Create a Vercel project for the repository root. Set production VITE_API_URL to the HTTPS origin of the Render web service. vercel.json supplies the Vite build command and output directory. Set Render WEB_ORIGIN to the resulting stable Vercel origin. Redeploy if either origin changes. Initial deployments may be triggered from provider dashboards.
4. In GitHub's production environment, configure RENDER_DEPLOY_HOOK, VERCEL_TOKEN, VERCEL_ORG_ID and VERCEL_PROJECT_ID. Set repository variable ENABLE_DEPLOY to true. Subsequent successful main-branch checks trigger the Render deploy hook and publish the prebuilt Vercel frontend. Render completes its deployment asynchronously. Verify its final deployment status and test a crew socket connection from the frontend.
5. Sign in as admin to create real project accounts and sample facilities, or run the seed script once in the Render service shell after setting a separate DEMO_PASSWORD. The seed data is intended for demos.

This is a prototype for demonstrating dispatch software. Operational use in an emergency service would require validated routing and dispatch policies, failover, audit controls and operational testing.
