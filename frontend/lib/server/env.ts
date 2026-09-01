/**
 * The ticketing API's address, as the APPLICATION SERVER sees it.
 *
 * This is the server-side counterpart of the published variable in `../env.ts`,
 * and the two deliberately hold DIFFERENT VALUES (frontend-architecture-refactor FR-005i-ii). Both
 * exist only for the length of the transition: browser code has not finished
 * moving to the server, so some pages still need a browser-reachable address
 * while the server needs a network-internal one. T081 deletes the published one,
 * and that deletion — not this file — is what proves FR-001.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE DEFAULT IS NOT `localhost`
 *
 * Every address in this project used to default to `localhost` on the API's
 * port, which is correct for a browser on the developer's machine and WRONG for
 * the application server. Inside the frontend container, `localhost:8080` is the
 * frontend itself: the API is a different network namespace, reachable by its
 * compose service name and nothing else. A rename that kept the old default
 * would produce a deployment where every upstream call quietly fails to reach
 * anything (FR-005i-i).
 *
 * So the default is the containerised address, and the host-run cases override
 * it explicitly:
 *
 *   frontend/.env          `npm run dev` on the host  → localhost:<API_PORT>
 *   playwright*.config.ts  the acceptance suite       → its own API port
 *   bun-test.setup.ts      the unit tier              → a fixture address
 *   docker-compose.yml     the container              → the default, stated
 *
 * The failure mode this chooses is the loud one. A host-run server with no
 * `API_BASE_URL` fails to resolve `api` and says so; the reverse — a container
 * resolving `localhost` to itself — returns the frontend's own 404 page and
 * looks like an API bug.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Read through a function rather than a module constant so tests (and any future
 * runtime-injected config) can change it without the value being frozen at
 * import time.
 */
export function apiBaseUrl(): string {
  return (process.env.API_BASE_URL ?? "http://api:8080/api/v1").replace(
    /\/$/,
    "",
  );
}
