# syntax=docker/dockerfile:1

# ---- Stage 1: dependencies --------------------------------------------------
FROM oven/bun:1.4-alpine AS deps

WORKDIR /app

# Only the manifest and lockfile, so this layer is reused for every build that
# does not change dependencies. `--frozen-lockfile` installs exactly what the
# lockfile pins and FAILS if the manifest disagrees, which is the property worth
# having in an image build (frontend-architecture-refactor FR-062, FR-066).
#
# DEV DEPENDENCIES ARE INSTALLED DELIBERATELY, and the builder stage needs them:
# `next` itself, and `babel-plugin-react-compiler`, without which
# `reactCompiler: true` fails the build outright with "Failed to resolve package
# babel-plugin-react-compiler" (FR-067, research R47). An install narrowed to
# production dependencies would break here, a long way from any clue. Nothing
# from this stage reaches the runtime image — that stage copies only the
# standalone output.
COPY package.json bun.lock ./
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile

# ---- Stage 2: build ---------------------------------------------------------
FROM oven/bun:1.4-alpine AS builder

WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Deliberately no NEXT_PUBLIC_* build args. Inlining configuration here would
# weld the image to one environment and make "promote the UAT image to prod"
# impossible. The server reads it all at start-up instead and hands it to the
# browser — see lib/runtime-config.ts.

# The QRIS frame identity was retired with the frame text it fed (spec 020), so
# there is nothing browser-visible left to configure at all — see the note on
# RuntimeConfig in lib/runtime-config.ts. The injection mechanism stays for the
# next such value; the build still takes no NEXT_PUBLIC_* argument.

ENV NEXT_TELEMETRY_DISABLED=1

# There is no Node in this image, so Bun runs the framework's CLI itself — the
# same path `bun --bun next build` takes locally, which is the invocation SC-063
# names and the one this project verifies against.
RUN bun run build

# ---- Stage 3: runtime -------------------------------------------------------
FROM oven/bun:1.4-alpine AS runtime

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# What differs between deployments. Set these per environment; the same image
# then serves UAT and production without a rebuild.
#
# The API address is the only one, and it gets a default because a wrong one
# fails loudly. The five QRIS values that used to sit here went with the frame
# that printed them (spec 020); a deployment still exporting them starts
# normally and ignores them.
#
# The default is the compose SERVICE NAME, not localhost: inside its own
# container `localhost:8080` is the frontend addressing itself, so every
# upstream call would fail in a way that looks like the API being down
# (frontend-architecture-refactor FR-005i-i).
ENV API_BASE_URL=http://api:8080/api/v1
# Run as an unprivileged user, and this line is NOT a translation of the one it
# replaces (research R37).
#
# The previous base provided uid 1000 "node" AND left the image running as it.
# These images create uid 1000 "bun" and then run as **root** — verified against
# `oven/bun:1.4-alpine` itself, where the default `id` reports uid=0. Porting the
# old line by swapping the name would have shipped a production container running
# as root, silently and with nothing to notice it.
USER bun

# The standalone bundle carries its own trimmed node_modules and server.js, and
# Bun runs that server. This is the ONE seam the acceptance suite cannot reach —
# it builds and serves a production build, but never starts the container — so it
# is covered by the smoke check instead (FR-066).
# `public` and `.next/static` are not included by design and must be copied in
# alongside it, or every asset 404s.
COPY --from=builder --chown=bun:bun /app/.next/standalone ./
COPY --from=builder --chown=bun:bun /app/.next/static ./.next/static
COPY --from=builder --chown=bun:bun /app/public ./public

EXPOSE 3000

CMD ["bun", "server.js"]
