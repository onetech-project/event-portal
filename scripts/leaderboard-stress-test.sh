#!/usr/bin/env bash
# Leaderboard stress test.
#
# Drives the real HTTP API (no direct DB writes) with four concurrent actors —
# ticket seeder, tenant transactions, game-master interactions, admin
# adjustments — while a fifth loop polls GET /leaderboard/:event_id so you can
# watch it move. Settlement is faked via the same signed-callback trick the
# Playwright suite uses (frontend/__test__/support/payment.ts): the API must
# be pointed at a payment gateway stub (or PG_CALLBACK_TOKEN must match
# whatever ManjoConfig.CallbackToken your `api` container was started with).
#
# A tenant sale and a game-master award both refuse a ticket that has not
# been admitted at the gate yet (409, ticket-not-admitted). The seeder admits
# each ticket itself via the super-admin gate route
# (POST /super-admin/tickets/:code/use) right after settlement, so no
# separate Gate Keeper login is needed.
#
# Prerequisites (this script does NOT create these):
#   - The stack is up: postgres, redis, api, on API_BASE below.
#   - A super-admin user exists (backend/cmd/seedadmin).
#   - A tenant user and a game-master user already exist with permission to
#     hit /api/v1/tenant/* and /api/v1/game-master/* (create them once via the
#     admin console — there is no seed script for these roles).
#   - PG_CALLBACK_TOKEN matches the API's configured Manjo callback token.
#
# Fixed config lives in an ENV_FILE — scripts/.env.leaderboard by default,
# copied from scripts/.env.leaderboard.example — since it changes per
# environment (or per which event you're pointing at), not per run:
# API_BASE, the four logins, PG_CALLBACK_TOKEN, and optionally EVENT_ID /
# TICKET_TYPE_ID to seed against an existing event instead of creating a
# throwaway one each run (its Terms & Conditions is authored automatically
# if it has none yet, and its first sellable ticket type is used unless
# TICKET_TYPE_ID also overrides that). Per-run knobs (duration, seed volume,
# loop pacing) stay as environment overrides on the command line instead,
# since those change every run:
#
#   cd frontend && bun run stress:leaderboard -- DURATION_SECONDS=600 SEED_TICKETS=100
#
# A variable already exported on the command line wins over the same name in
# ENV_FILE. Direct invocation also works:
#
#   ./scripts/leaderboard-stress-test.sh
#   ENV_FILE=/path/to/other.env ./scripts/leaderboard-stress-test.sh
#
# Stop with Ctrl-C; all background loops and temp files are cleaned up.

set -uo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" >/dev/null 2>&1 && pwd -P)"
ENV_FILE="${ENV_FILE:-$SCRIPT_DIR/.env.leaderboard}"
if [[ -f "$ENV_FILE" ]]; then
  while IFS='=' read -r key value; do
    [[ -z "$key" || "$key" == \#* ]] && continue
    # Command-line/exported values win; ENV_FILE only fills in what is unset.
    if [[ -z "${!key+x}" ]]; then
      export "${key}=${value}"
    fi
  done < <(grep -v '^\s*#' "$ENV_FILE" | grep '=')
else
  echo "note: $ENV_FILE not found; relying on already-exported env vars." >&2
fi

API_BASE="${API_BASE:-http://localhost:8080/api/v1}"
BASE_URL="${API_BASE%/api/v1}"

SUPER_ADMIN_USER="${SUPER_ADMIN_USER:?set SUPER_ADMIN_USER in $ENV_FILE}"
SUPER_ADMIN_PASS="${SUPER_ADMIN_PASS:?set SUPER_ADMIN_PASS in $ENV_FILE}"
TENANT_USER="${TENANT_USER:?set TENANT_USER in $ENV_FILE (pre-created tenant login)}"
TENANT_PASS="${TENANT_PASS:?set TENANT_PASS in $ENV_FILE}"
GM_USER="${GM_USER:?set GM_USER in $ENV_FILE (pre-created game-master login)}"
GM_PASS="${GM_PASS:?set GM_PASS in $ENV_FILE}"
PG_CALLBACK_TOKEN="${PG_CALLBACK_TOKEN:?set PG_CALLBACK_TOKEN in $ENV_FILE (must match the api containers Manjo callback token)}"

# Pacing / volume knobs.
SEED_TICKETS="${SEED_TICKETS:-40}"            # tickets the seeder produces before it stops
SEED_INTERVAL="${SEED_INTERVAL:-1}"           # seconds between bookings
TENANT_TX_INTERVAL="${TENANT_TX_INTERVAL:-2}" # seconds between tenant sales
GM_AWARD_INTERVAL="${GM_AWARD_INTERVAL:-3}"   # seconds between game-master awards
ADMIN_ADJUST_INTERVAL="${ADMIN_ADJUST_INTERVAL:-15}" # seconds between admin void/reverse/window edits
LEADERBOARD_POLL_INTERVAL="${LEADERBOARD_POLL_INTERVAL:-3}"
DURATION_SECONDS="${DURATION_SECONDS:-300}"   # total run time; 0 = run until Ctrl-C

need() { command -v "$1" >/dev/null 2>&1 || { echo "missing dependency: $1" >&2; exit 1; }; }
need curl
need jq

WORKDIR="$(mktemp -d)"
TICKETS_FILE="$WORKDIR/tickets.tsv"           # ticket_code<TAB>ticket_id, one per booked+settled ticket
LOG_DIR="$WORKDIR/logs"
mkdir -p "$LOG_DIR"
: > "$TICKETS_FILE"

PIDS=()
cleanup() {
  echo
  echo "Stopping background loops..."
  for pid in "${PIDS[@]:-}"; do
    kill "$pid" >/dev/null 2>&1 || true
  done
  wait >/dev/null 2>&1 || true
  echo "Logs kept at: $LOG_DIR"
}
trap cleanup EXIT INT TERM

log() { printf '[%s] %s\n' "$(date +%H:%M:%S)" "$*"; }

# new_uuid -> a random v4 UUID, tried in order of what's most likely present.
#
# The old one-liner fell back to `jq -nr '.[0]' <<<'null'` when
# /proc/sys/kernel/random/uuid was unreadable (containers vary), which prints
# the literal string "null" rather than failing loudly — silently turning
# every checkout's attendee id into an invalid slot id and making every
# single checkout 400 with the same VALIDATION_ERROR, indistinguishable from
# a real bug without reading the logged response body.
new_uuid() {
  if command -v uuidgen >/dev/null 2>&1; then
    uuidgen | tr 'A-Z' 'a-z'
  elif [[ -r /proc/sys/kernel/random/uuid ]]; then
    cat /proc/sys/kernel/random/uuid
  else
    python3 -c 'import uuid; print(uuid.uuid4())' 2>/dev/null || \
      printf '%04x%04x-%04x-4%03x-%04x-%04x%04x%04x\n' \
        "$RANDOM" "$RANDOM" "$RANDOM" "$((RANDOM % 4096))" \
        "$(( (RANDOM % 4096) & 0x3fff | 0x8000 ))" "$RANDOM" "$RANDOM" "$RANDOM"
  fi
}

# ---------------------------------------------------------------------------
# Auth helpers
# ---------------------------------------------------------------------------

# login <username> <password> -> prints the raw {code,message,data} envelope
#
# The Go API itself never sets a Set-Cookie header — c.SetCookie is called
# nowhere in backend/internal/auth (only the Next.js frontend does that,
# after reading `session_token` out of this body). So there is no cookie jar
# to capture here; the caller carries session_token forward by hand and
# sends it back as the `staff_session` cookie itself (see bearer_token).
login() {
  local user="$1" pass="$2"
  curl -sS -X POST "$API_BASE/auth/login" \
    -H 'content-type: application/json' \
    -d "$(jq -nc --arg u "$user" --arg p "$pass" '{username:$u,password:$p}')"
}

# bearer_token <session_token> -> prints the bearer JWT
#
# Every endpoint answers inside the {code,message,data} envelope
# (backend/pkg/httpx/envelope.go) — every jq filter in this script reads
# through .data for exactly that reason.
bearer_token() {
  local session_token="$1"
  curl -sS -X POST "$API_BASE/auth/token" \
    -H "Cookie: staff_session=${session_token}" | jq -r '.data.token'
}

# ---------------------------------------------------------------------------
# One-time setup: super-admin session, event + ticket type
# ---------------------------------------------------------------------------

setup() {
  log "Logging in as super admin..."
  local admin_login admin_session
  admin_login="$(login "$SUPER_ADMIN_USER" "$SUPER_ADMIN_PASS")"
  admin_session="$(jq -r '.data.session_token // empty' <<<"$admin_login")"
  if [[ -z "$admin_session" ]]; then
    echo "super-admin login failed: $admin_login" >&2
    exit 1
  fi
  ADMIN_TOKEN="$(bearer_token "$admin_session")"
  if [[ -z "$ADMIN_TOKEN" || "$ADMIN_TOKEN" == "null" ]]; then
    echo "super-admin /auth/token failed" >&2
    exit 1
  fi
  export ADMIN_TOKEN

  log "Logging in as tenant ($TENANT_USER)..."
  local tenant_login tenant_session
  tenant_login="$(login "$TENANT_USER" "$TENANT_PASS")"
  tenant_session="$(jq -r '.data.session_token // empty' <<<"$tenant_login")"
  if [[ -z "$tenant_session" ]]; then
    echo "tenant login failed: $tenant_login" >&2
    exit 1
  fi
  TENANT_TOKEN="$(bearer_token "$tenant_session")"
  if [[ -z "$TENANT_TOKEN" || "$TENANT_TOKEN" == "null" ]]; then
    echo "tenant /auth/token failed" >&2
    exit 1
  fi
  # tenant_id is the organisation the admin void/list routes key on, not the
  # staff user's own id (actor.user_id).
  TENANT_ID="$(jq -r '.data.actor.tenant_id' <<<"$tenant_login")"
  if [[ -z "$TENANT_ID" || "$TENANT_ID" == "null" ]]; then
    echo "tenant login's actor carries no tenant_id: $tenant_login" >&2
    exit 1
  fi
  export TENANT_TOKEN TENANT_ID

  log "Logging in as game master ($GM_USER)..."
  local gm_login gm_session
  gm_login="$(login "$GM_USER" "$GM_PASS")"
  gm_session="$(jq -r '.data.session_token // empty' <<<"$gm_login")"
  if [[ -z "$gm_session" ]]; then
    echo "game-master login failed: $gm_login" >&2
    exit 1
  fi
  GM_TOKEN="$(bearer_token "$gm_session")"
  if [[ -z "$GM_TOKEN" || "$GM_TOKEN" == "null" ]]; then
    echo "game-master /auth/token failed" >&2
    exit 1
  fi
  # booth_id is the organisation the admin list/reverse routes key on, not the
  # staff user's own id (actor.user_id).
  BOOTH_ID="$(jq -r '.data.actor.booth_id' <<<"$gm_login")"
  if [[ -z "$BOOTH_ID" || "$BOOTH_ID" == "null" ]]; then
    echo "game-master login's actor carries no booth_id: $gm_login" >&2
    exit 1
  fi
  export GM_TOKEN BOOTH_ID

  local slug

  if [[ -n "${EVENT_ID:-}" ]]; then
    # Reuse an already-existing event instead of creating a throwaway one.
    # Looked up by id through the admin read (works for a draft event too,
    # unlike the public slug-keyed reads used below for terms/ticket types).
    log "Using existing event (id=$EVENT_ID)..."
    local event_detail
    event_detail="$(curl -sS "$API_BASE/super-admin/events/$EVENT_ID" \
      -H "authorization: Bearer $ADMIN_TOKEN")"
    slug="$(jq -r '.data.slug // empty' <<<"$event_detail")"
    if [[ -z "$slug" ]]; then
      echo "event lookup failed for EVENT_ID=$EVENT_ID: $event_detail" >&2
      exit 1
    fi
    export EVENT_ID
    log "Found event: $EVENT_ID (slug=$slug)"

    local has_terms
    has_terms="$(jq -r '.data.has_terms // false' <<<"$event_detail")"
    if [[ "$has_terms" != "true" ]]; then
      log "Event has no Terms & Conditions yet; authoring a stress-test placeholder..."
      local terms_resp
      terms_resp="$(curl -sS -X PUT "$API_BASE/super-admin/events/$EVENT_ID/terms" \
        -H "authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json' \
        -d '{"content":"<p>Stress test terms and conditions.</p>"}')"
      echo "$terms_resp" >>"$LOG_DIR/setup.log"
    fi

    if [[ -n "${TICKET_TYPE_ID:-}" ]]; then
      log "Using ticket type override: $TICKET_TYPE_ID"
    else
      # Remaining quota (ticket_types.quota IS remaining, never an original
      # allocation) is shared with whatever else is selling against this
      # event — a heavy run against a real event's live ticket type will eat
      # into that quota for real.
      local tt_list
      tt_list="$(curl -sS "$API_BASE/ticket/$slug")"
      TICKET_TYPE_ID="$(jq -r '.data[0].id // empty' <<<"$tt_list")"
      if [[ -z "$TICKET_TYPE_ID" ]]; then
        echo "no sellable ticket types found for EVENT_ID=$EVENT_ID (slug=$slug): $tt_list" >&2
        exit 1
      fi
    fi
    export TICKET_TYPE_ID
    log "Using ticket type: $TICKET_TYPE_ID"
  else
    log "Creating stress-test event..."
    slug="stress-${RANDOM}${RANDOM}"
    local now start end
    now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    start="$(date -u -d '-1 hour' +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -v-1H +%Y-%m-%dT%H:%M:%SZ)"
    end="$(date -u -d '+1 day' +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -v+1d +%Y-%m-%dT%H:%M:%SZ)"

    local event_body event_resp
    event_body="$(jq -nc --arg name "Leaderboard Stress $slug" --arg slug "$slug" \
      --arg venue "Stress Arena" --arg addr "Nowhere St 1" \
      --arg start "$start" --arg end "$end" \
      '{name:$name,slug:$slug,description:null,venue:$venue,address:$addr,start_date:$start,end_date:$end,banner_url:null,status:"PUBLISHED",scale:null}')"
    event_resp="$(curl -sS -X POST "$API_BASE/super-admin/events" \
      -H "authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json' \
      -d "$event_body")"
    EVENT_ID="$(jq -r '.data.id // .data.event_id // empty' <<<"$event_resp")"
    if [[ -z "$EVENT_ID" ]]; then
      echo "event creation failed: $event_resp" >&2
      exit 1
    fi
    export EVENT_ID
    log "Event created: $EVENT_ID (slug=$slug)"

    log "Setting terms & conditions (booking refuses with TERMS_MISSING otherwise)..."
    local terms_resp
    terms_resp="$(curl -sS -X PUT "$API_BASE/super-admin/events/$EVENT_ID/terms" \
      -H "authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json' \
      -d '{"content":"<p>Stress test terms and conditions.</p>"}')"
    echo "$terms_resp" >>"$LOG_DIR/setup.log"

    log "Creating ticket type..."
    local tt_body tt_resp
    tt_body="$(jq -nc --arg eid "$EVENT_ID" --arg start "$start" --arg end "$end" \
      '{event_id:$eid,name:"Stress Ticket",description:null,price:"10000.00",quota:100000,sales_start:$start,sales_end:$end,event_start:$start,event_end:$end,is_visible:true}')"
    tt_resp="$(curl -sS -X POST "$API_BASE/super-admin/ticket-types" \
      -H "authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json' \
      -d "$tt_body")"
    TICKET_TYPE_ID="$(jq -r '.data.id // .data.ticket_type_id // empty' <<<"$tt_resp")"
    if [[ -z "$TICKET_TYPE_ID" ]]; then
      echo "ticket type creation failed: $tt_resp" >&2
      exit 1
    fi
    export TICKET_TYPE_ID
    log "Ticket type created: $TICKET_TYPE_ID"
  fi

  # Checkout separately requires each ORDER to have recorded agreement
  # (POST /ticket/terms-condition/:order_id) against the event's current terms
  # document, identified by id + updated_at (409002/CodeTermsChanged if a stale
  # version is echoed back) — read once here and reused for every booking,
  # since nothing in this run edits the terms afterwards. This public read is
  # keyed by SLUG despite the `:event_id` path segment name.
  local terms_doc
  terms_doc="$(curl -sS "$API_BASE/ticket/terms-condition/$slug")"
  TERMS_ID="$(jq -r '.data.id // empty' <<<"$terms_doc")"
  TERMS_UPDATED_AT="$(jq -r '.data.updated_at // empty' <<<"$terms_doc")"
  if [[ -z "$TERMS_ID" ]]; then
    echo "could not read terms document for $slug: $terms_doc" >&2
    exit 1
  fi
  export TERMS_ID TERMS_UPDATED_AT

  log "Fetching gender list..."
  GENDER_ID="$(curl -sS "$API_BASE/ticket/genders" | jq -r '.data[0].id // empty')"
  [[ -n "$GENDER_ID" ]] || GENDER_ID=1
  export GENDER_ID

  log "Setup done. event=$EVENT_ID ticket_type=$TICKET_TYPE_ID tenant_id=$TENANT_ID booth_id=$BOOTH_ID"
}

# ---------------------------------------------------------------------------
# 1. Ticket seeder: book -> checkout -> fake QRIS settlement -> resolve ticket_id
# ---------------------------------------------------------------------------

ticket_seeder() {
  local log_file="$LOG_DIR/seeder.log"
  local i=0
  while (( i < SEED_TICKETS )); do
    i=$((i + 1))
    local book_body book_resp order_id
    book_body="$(jq -nc --arg eid "$EVENT_ID" --arg tt "$TICKET_TYPE_ID" \
      '{event_id:$eid,items:[{ticket_type_id:$tt,package_id:null,quantity:1}]}')"
    book_resp="$(curl -sS -X POST "$API_BASE/ticket/book" -H 'content-type: application/json' -d "$book_body")"
    order_id="$(jq -r '.data.order_id // empty' <<<"$book_resp")"
    if [[ -z "$order_id" ]]; then
      echo "book failed: $book_resp" >>"$log_file"
      sleep "$SEED_INTERVAL"
      continue
    fi

    # Checkout refuses (409 TERMS_NOT_RECORDED) until agreement is recorded
    # against this specific order, pinned to the terms document read in setup.
    local agree_body agree_resp
    agree_body="$(jq -nc --arg tid "$TERMS_ID" --arg upd "$TERMS_UPDATED_AT" \
      '{agreed:true,event_terms_id:$tid,event_terms_updated_at:(if $upd=="" then null else $upd end)}')"
    agree_resp="$(curl -sS -X POST "$API_BASE/ticket/terms-condition/$order_id" \
      -H 'content-type: application/json' -d "$agree_body")"
    echo "agree($order_id): $agree_resp" >>"$log_file"

    # checkout's attendees[].id must be a real SLOT id the order already
    # carries (matchVisitorsToSlots, service.go:715) — any other uuid,
    # ours generated or not, is refused with the same VALIDATION_ERROR on
    # every single checkout. Slots are minted at booking time and only
    # surface through this read.
    local order_detail slot_id
    order_detail="$(curl -sS "$API_BASE/ticket/order/$order_id")"
    slot_id="$(jq -r '.data.slots[0].id // empty' <<<"$order_detail")"
    if [[ -z "$slot_id" ]]; then
      echo "no slot id for order $order_id: $order_detail" >>"$log_file"
      sleep "$SEED_INTERVAL"
      continue
    fi

    local uid name email phone dob checkout_body checkout_resp
    uid="$(new_uuid)"
    # The attendee name doubles as a search key below (the admin attendees
    # list has no order-number filter, only a partial name/ticket-code
    # search), so it carries a uuid to stay unique across every booking —
    # kept separate from slot_id, which is what checkout actually requires.
    name="Stress $uid"
    email="stress-$i-$RANDOM@example.test"
    # Must be 12-15 digits, nothing else (visitorPhonePattern, dto.go:268).
    phone="$(printf '62812%07d' $((RANDOM % 10000000)))"
    dob="1995-01-0$(( (i % 9) + 1 ))"
    checkout_body="$(jq -nc --arg id "$slot_id" --arg name "$name" --arg email "$email" \
      --arg phone "$phone" --arg dob "$dob" --argjson gid "$GENDER_ID" \
      '{attendees:[{id:$id,name:$name,email:$email,phone:$phone,dob:$dob,gender_id:$gid}]}')"
    checkout_resp="$(curl -sS -X POST "$API_BASE/ticket/checkout/$order_id" \
      -H 'content-type: application/json' -d "$checkout_body")"
    echo "checkout($order_id): $checkout_resp" >>"$log_file"

    # Fake settlement: sign a completed callback the way the e2e gateway stub does.
    local now callback_body
    now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    callback_body="$(jq -nc --arg ri "$order_id" --arg nti "stress-tx-$i-$RANDOM" \
      --arg td "$now" '{ri:$ri,nti:$nti,td:$td,tft:"stress-test",tt:0,s:5}')"
    curl -sS -X POST "$BASE_URL/v1.0/callback/exec" \
      -H 'content-type: application/json' \
      -H "authorization: Bearer $PG_CALLBACK_TOKEN" \
      -d "$callback_body" >>"$log_file" 2>&1

    # Give the callback a moment to land, then pull the ticket code + id.
    # There is no order-number filter on this list, only a partial
    # name/ticket-code `search` — the uuid baked into the attendee name
    # above is what makes this match exactly one row.
    sleep 1
    local scan_ticket_code
    scan_ticket_code="$(curl -sS -G "$API_BASE/super-admin/attendees" --data-urlencode "search=$uid" \
      -H "authorization: Bearer $ADMIN_TOKEN" | jq -r '.data.items[0].ticket_code // empty')"
    if [[ -z "$scan_ticket_code" ]]; then
      echo "no ticket_code yet for order $order_id (settlement may be async)" >>"$log_file"
      sleep "$SEED_INTERVAL"
      continue
    fi

    # Tenant sales and game-master awards both refuse a ticket that hasn't
    # been admitted at the gate yet (409 ticket-not-admitted). A super-admin
    # session can admit on the gate keeper's behalf, so no separate
    # gate-keeper login is needed here.
    local gate_resp
    gate_resp="$(curl -sS -X POST "$API_BASE/super-admin/tickets/$scan_ticket_code/use" \
      -H "authorization: Bearer $ADMIN_TOKEN")"
    echo "gate-admit($scan_ticket_code): $gate_resp" >>"$log_file"

    local ticket_id
    ticket_id="$(curl -sS "$API_BASE/tenant/scan/$scan_ticket_code" \
      -H "authorization: Bearer $TENANT_TOKEN" | jq -r '.data.ticket_id // empty')"
    if [[ -n "$ticket_id" ]]; then
      printf '%s\t%s\n' "$scan_ticket_code" "$ticket_id" >> "$TICKETS_FILE"
      log "seeded ticket $i/$SEED_TICKETS: code=$scan_ticket_code id=$ticket_id"
    else
      echo "scan failed for $scan_ticket_code" >>"$log_file"
    fi

    sleep "$SEED_INTERVAL"
  done
  log "Ticket seeder finished ($SEED_TICKETS requested)."
}

random_ticket_line() {
  # Prints "code<TAB>id" from a random already-seeded ticket, or nothing.
  [[ -s "$TICKETS_FILE" ]] || return 1
  shuf -n 1 "$TICKETS_FILE" 2>/dev/null || tail -n 1 "$TICKETS_FILE"
}

# ---------------------------------------------------------------------------
# 2. Tenant transactions: sales attributed to visitors, driving leaderboard points
# ---------------------------------------------------------------------------

tenant_transactions_loop() {
  local log_file="$LOG_DIR/tenant-tx.log"
  while true; do
    local line code amount body resp
    line="$(random_ticket_line)" || { sleep "$TENANT_TX_INTERVAL"; continue; }
    code="$(cut -f1 <<<"$line")"
    amount="$(( (RANDOM % 9000) + 1000 )).00"
    body="$(jq -nc --arg tc "$code" --arg amt "$amount" '{ticket_code:$tc,amount:$amt}')"
    resp="$(curl -sS -X POST "$API_BASE/tenant/transaction" \
      -H "authorization: Bearer $TENANT_TOKEN" -H 'content-type: application/json' -d "$body")"
    echo "$(date +%H:%M:%S) tx code=$code amount=$amount -> $resp" >>"$log_file"
    sleep "$TENANT_TX_INTERVAL"
  done
}

# ---------------------------------------------------------------------------
# 3. Game-master interactions: booth awards
# ---------------------------------------------------------------------------

game_interactions_loop() {
  local log_file="$LOG_DIR/game-award.log"
  while true; do
    local line ticket_id body resp
    line="$(random_ticket_line)" || { sleep "$GM_AWARD_INTERVAL"; continue; }
    ticket_id="$(cut -f2 <<<"$line")"
    body="$(jq -nc --arg tid "$ticket_id" '{ticket_id:$tid}')"
    resp="$(curl -sS -X POST "$API_BASE/game-master/award" \
      -H "authorization: Bearer $GM_TOKEN" -H 'content-type: application/json' -d "$body")"
    echo "$(date +%H:%M:%S) award ticket_id=$ticket_id -> $resp" >>"$log_file"
    sleep "$GM_AWARD_INTERVAL"
  done
}

# ---------------------------------------------------------------------------
# 4. Admin adjustments: void a sale, reverse an award, or nudge the window
# ---------------------------------------------------------------------------

admin_adjustment_loop() {
  local log_file="$LOG_DIR/admin-adjust.log"
  while true; do
    sleep "$ADMIN_ADJUST_INTERVAL"
    case $(( RANDOM % 3 )) in
      0)
        local txs tx_id resp
        txs="$(curl -sS "$API_BASE/admin/tenants/$TENANT_ID/transactions" \
          -H "authorization: Bearer $ADMIN_TOKEN")"
        tx_id="$(jq -r '.data.items[0].id // empty' <<<"$txs")"
        if [[ -n "$tx_id" ]]; then
          resp="$(curl -sS -X POST "$API_BASE/admin/tenants/$TENANT_ID/transactions/$tx_id/void" \
            -H "authorization: Bearer $ADMIN_TOKEN")"
          echo "$(date +%H:%M:%S) void tx=$tx_id -> $resp" >>"$log_file"
          log "admin: voided tenant transaction $tx_id"
        fi
        ;;
      1)
        local awards entry_id resp
        awards="$(curl -sS "$API_BASE/admin/booths/$BOOTH_ID/awards" \
          -H "authorization: Bearer $ADMIN_TOKEN")"
        entry_id="$(jq -r '.data.items[0].id // empty' <<<"$awards")"
        if [[ -n "$entry_id" ]]; then
          resp="$(curl -sS -X POST "$API_BASE/admin/booths/$BOOTH_ID/awards/$entry_id/reverse" \
            -H "authorization: Bearer $ADMIN_TOKEN")"
          echo "$(date +%H:%M:%S) reverse award=$entry_id -> $resp" >>"$log_file"
          log "admin: reversed booth award $entry_id"
        fi
        ;;
      2)
        local from resp
        from="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
        resp="$(curl -sS -X PUT "$API_BASE/admin/leaderboard" \
          -H "authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json' \
          -d "$(jq -nc --arg f "$from" '{from:$f,to:null}')")"
        echo "$(date +%H:%M:%S) set window from=$from -> $resp" >>"$log_file"
        log "admin: nudged leaderboard window start to $from"
        ;;
    esac
  done
}

# ---------------------------------------------------------------------------
# 5. Watch the leaderboard while everything above is happening
# ---------------------------------------------------------------------------

leaderboard_watch_loop() {
  while true; do
    local resp
    resp="$(curl -sS "$API_BASE/leaderboard/$EVENT_ID")"
    echo "----- $(date +%H:%M:%S) leaderboard -----"
    jq -r '
      .data |
      "total=\(.total) page=\(.page)/\(.total_pages)",
      (.podium // [] | to_entries[] | "  podium[\(.key)] \(.value.name // .value.visitor_name // "?") = \(.value.points // .value.score // "?")"),
      (.standings // [] | .[0:5][] | "  #\(.rank // "?") \(.name // .visitor_name // "?") = \(.points // .score // "?")")
    ' <<<"$resp" 2>/dev/null || echo "$resp"
    sleep "$LEADERBOARD_POLL_INTERVAL"
  done
}

# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

setup

ticket_seeder & PIDS+=($!)
tenant_transactions_loop & PIDS+=($!)
game_interactions_loop & PIDS+=($!)
admin_adjustment_loop & PIDS+=($!)
leaderboard_watch_loop & PIDS+=($!)

log "All loops running. Logs under $LOG_DIR. Ctrl-C to stop."

if (( DURATION_SECONDS > 0 )); then
  sleep "$DURATION_SECONDS"
  log "Duration elapsed ($DURATION_SECONDS s), stopping."
else
  wait
fi
