# Frontend → API over a private Docker network

A runbook for pointing the frontend at the API over a private Docker network instead of the
public API domain, and for having the API trust the visitor address the frontend forwards.
Written while moving UAT to this setup (2026-09-17), for doing the same on production.

## Why

Browsers never call the API. Every request goes **visitor → Next.js → API**, so the API only
ever sees the Next.js server's address. Next.js passes the visitor's address along in
`X-Forwarded-For`. The API ignores that header unless the request comes from an address listed
in `TRUSTED_PROXY_CIDRS`, because anyone can set the header.

Until the header is trusted, **every visitor counts as the same client**. Every per-client
limit is then shared by all visitors: the 4-connection leaderboard stream cap, staff sign-in,
visitor identification and the story mission. The 5th person anywhere on the site is refused.

Calling the API over a private network instead of its public HTTPS domain also:

- makes the trusted range a single known Docker subnet, rather than the server's public
  address plus whatever proxy fronts the API domain;
- removes the TLS round trip out to the internet and back on every server-side request.

The public API domain stays up. The payment gateway's settlement webhook still calls it.

> **What this does not fix.** It gets the API back to seeing each visitor's real address.
> Everyone behind one shared address (venue WiFi, a mobile carrier's shared address) still
> counts as one client. That is a separate change.

## Before you start

**Both containers must run on the same server.** A Docker network does not span hosts. If
they are on different servers, see [Different servers](#different-servers) instead.

Collect these values for production. UAT's are shown for reference.

| Value | How to find it | UAT |
|---|---|---|
| Backend compose directory | `REMOTE_BE_DIR` in `scripts/.env.deploy` | `/opt/jive/backend` |
| Frontend compose directory | `REMOTE_FE_DIR` in `scripts/.env.deploy` | `/opt/jive/frontend` |
| Backend service name | `services:` in the backend compose file | `jive-be` |
| Frontend service name | `services:` in the frontend compose file | `jive-fe` |
| Port the API listens on **inside** its container | `APP_PORT` in the backend `.env` (default `8080`) | `8080` |
| Subnet for the new network | Step 1 | `172.30.0.0/24` |

Replace `jive-be`, `jive-fe`, `8080` and `172.30.0.0/24` below if production differs.

## 1. Pick a free subnet and create the network

```bash
# Subnets already used by Docker
docker network ls -q | xargs docker network inspect \
  --format '{{.Name}} {{range .IPAM.Config}}{{.Subnet}}{{end}}'

# Anything on the host itself (VPN, cloud private network) in that range
ip route | grep '172\.30\.'
```

If neither shows `172.30.x.x`, create the network:

```bash
docker network create --subnet 172.30.0.0/24 jive-internal
```

The subnet is fixed on purpose, so `TRUSTED_PROXY_CIDRS` never has to change. Use a dedicated
network, not an existing shared one such as `ticketing-network`, for two reasons:

- the frontend does not need to reach Postgres or Redis;
- on a shared network another stack's service called `jive-be` would answer to the same name.

## 2. Backend

In the backend compose file, add `jive-internal` to the API service and declare it external.
Keep the networks the service already has, because the public domain's proxy and the
database are reached through them.

```yaml
services:
  jive-be:
    # ...
    networks:
      - ticketing-network
      - pga-shared-net
      - jive-internal

networks:
  ticketing-network:
    external: true
  pga-shared-net:
    external: true
  jive-internal:
    external: true
```

In the backend `.env`:

```env
TRUSTED_PROXY_CIDRS=172.30.0.0/24
```

Apply:

```bash
cd <REMOTE_BE_DIR> && docker compose up -d
```

Doing the backend first is safe. The frontend still arrives through the public domain until
step 3, so nothing changes for visitors yet.

## 3. Frontend

In the frontend compose file:

```yaml
services:
  jive-fe:
    # ...
    networks:
      - default
      - jive-internal

networks:
  jive-internal:
    external: true
```

In the frontend `.env` on the server:

```env
API_BASE_URL=http://jive-be:8080/api/v1
```

`jive-be` is the **service name**, which Compose registers as a hostname on every network the
service joins. The port is the one inside the container, not the host port in `ports:`.
`API_BASE_URL` is read when the app starts, so no rebuild is needed.

Apply:

```bash
cd <REMOTE_FE_DIR> && docker compose up -d
```

## 4. Update the deploy's env file

`scripts/deploy.sh --env prod` copies `frontend/.env.prod` into the server's frontend `.env` on
every deploy, and stops if the file does not exist. Create or edit it on the machine you
deploy from:

```env
API_BASE_URL=http://jive-be:8080/api/v1
```

**Do this in the same session as steps 1–3.** If a deploy runs with the public URL still in
that file, it switches production back. If it runs with the private URL before the network
exists, the frontend cannot reach the API. The file is gitignored, so it will not show up in a
diff.

## 5. Verify

```bash
# The frontend reaches the API privately. Should print the health JSON.
docker exec <frontend-container> wget -qO- http://jive-be:8080/healthz

# The API trusts the forwarded address.
# Should print: trusting X-Forwarded-For from configured proxies
cd <REMOTE_BE_DIR> && docker compose logs jive-be 2>&1 | grep -i "forwarded"
```

Then check that a real visitor's address arrives. Sign in to a staff console **from your
phone on mobile data**, and look at the address the session recorded:

```sql
SELECT ip_address, created_at FROM sessions ORDER BY created_at DESC LIMIT 3;
```

| `ip_address` shows | Meaning |
|---|---|
| Your phone's public IP | Working |
| A `172.30.0.x` address or the server's own IP | Next.js is not forwarding the address. Check `TRUST_PROXY_HEADERS` and the frontend proxy (section 6). |
| A proxy's or Cloudflare's IP | The frontend proxy is forwarding its own address, not the visitor's (section 6). |

Finish by clicking through the site: an event page, a ticket booking, and the leaderboard.

## 6. Proxy checks

Trusting a forwarded address is only as honest as the proxies that set it.

**Frontend domain.** Next.js believes `X-Real-IP`, then the last entry of `X-Forwarded-For`,
whenever `TRUST_PROXY_HEADERS` is not `false`. A compose file that does not set it leaves it on;
UAT's does not set it. The proxy in front of Next.js must overwrite those headers with the real client
address. In nginx:

```nginx
proxy_set_header X-Real-IP       $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
```

If Cloudflare sits in front of that nginx, `$remote_addr` is Cloudflare's address. Configure
nginx's `real_ip` module with Cloudflare's ranges and `real_ip_header CF-Connecting-IP`.

**API domain.** Once `TRUSTED_PROXY_CIDRS` is set, the API also trusts every private and
loopback address automatically. That is the Echo framework's behaviour. A proxy on the same
server, which the public API domain almost certainly uses, connects from such an address. It
must therefore set `X-Forwarded-For` itself, with the same nginx line as above. If it passes a
caller's header through untouched, anyone calling the public API domain can claim any address.

**Published ports.** If a proxy on the same server serves both domains, bind the containers'
ports to loopback so nothing can reach them around the proxy:

```yaml
ports:
  - "127.0.0.1:3000:3000"   # frontend
  - "127.0.0.1:8080:8080"   # backend
```

Only do this if the proxy reaches them through `127.0.0.1`. A proxy container on a Docker
network does not use the published port, and a remote proxy needs it published.

## Rollback

1. In the frontend `.env` on the server **and** in `frontend/.env.prod`, set `API_BASE_URL`
   back to the public API URL.
2. `cd <REMOTE_FE_DIR> && docker compose up -d`
3. Optionally remove `TRUSTED_PROXY_CIDRS` from the backend `.env` and
   `docker compose up -d` there. Leaving it set is harmless.

The `jive-internal` network and the `networks:` entries can stay in place. They do nothing on
their own.

## Different servers

A Docker network cannot connect two hosts. Use a private network between the servers if one
exists (a VPC or LAN), and restrict the API port to the frontend server with a firewall:

```env
# frontend .env (and frontend/.env.prod)
API_BASE_URL=http://<api-server-private-ip>:<published-port>/api/v1

# backend .env
TRUSTED_PROXY_CIDRS=<frontend-server-private-ip>/32
```

If there is no private network, keep the public API domain. Set
`TRUSTED_PROXY_CIDRS=<frontend server's public IP>/32` (from `curl -4 https://ifconfig.me`
on the frontend server). Make sure the proxy in front of the API **appends** to
`X-Forwarded-For` rather than replacing it, or the visitor's address is lost.
