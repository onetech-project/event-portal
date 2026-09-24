# Runs the unit test suite.
test:
	go test ./... -v

# Runs the unit test suite with coverage instrumentation and prints the
# per-function + total coverage summary. coverage.out is consumed by
# sonar-project.properties (sonar.go.coverage.reportPaths) for SonarQube.
# It goes through scripts/test.sh rather than calling `go test` directly: that
# script pins -p 1, and without it the database-backed packages run concurrently
# against the one shared test schema, each truncating the others' fixtures. The
# result is a few hundred spurious failures and a meaningless profile.
test-cover:
	./scripts/test.sh ./... -coverprofile=coverage.out -covermode=atomic
	go tool cover -func=coverage.out

# Renders coverage.out as an HTML report for local inspection.
coverage-html: test-cover
	go tool cover -html=coverage.out -o coverage.html

# Files whose coverage number says nothing about whether the code is tested.
# An extended regex matched against the file paths in coverage.out; anything it
# matches is dropped before the in-scope total is computed. Four categories, and
# a file belongs here only if it fits one of them:
#
#   1. sqlc output — `*sql/` packages are generated from queries/*.sql and are
#      DO NOT EDIT. A test for them would be a test of sqlc.
#   2. Process wiring — main.go and adapters.go exist to connect domains to one
#      another and to boot the process. They are exercised by the Playwright
#      acceptance suite against the assembled system (Constitution Principle
#      VIII), which is the only place that wiring can honestly be verified; a
#      unit test would have to reconstruct the whole graph to say anything.
#   3. Test scaffolding — testsupport is fixtures. It is *used* by tests, so it
#      cannot be *covered* by them.
#   4. Raw infra wrappers — thin adapters over pgx, the OTLP exporter and a
#      ticker. Their bodies are third-party calls and error plumbing; the logic
#      that matters sits in the domains that call them.
#
# Deliberately NOT excluded, because they hold real branching logic and their
# numbers are meaningful: pkg/cache, pkg/config, pkg/httpx, pkg/apperr,
# notification/{pdf,receipt_pdf,smtp,assets}.go, payment/{manjo,stream}.go and
# cmd/api/ops.go.
COVERAGE_EXCLUDE = /(admin|event|order|payment|ticket)sql/|/cmd/api/(main|adapters)\.go|/cmd/seedadmin/|/cmd/objectmove/main\.go|/internal/testsupport/|/pkg/db/db\.go|/pkg/observability/tracing\.go|/internal/payment/sweeper\.go

# Prints the total coverage % for business logic only, excluding the raw
# infra wrappers/generated code/wiring listed in COVERAGE_EXCLUDE. Use this
# number, not the raw `test-cover` total, to judge whether the code that's
# actually unit-testable is well covered.
#
# coverage.inscope.out is a filtered profile, so `go tool cover -html` and
# -func both work on it if you want the breakdown rather than the headline.
coverage-inscope: test-cover
	@test -n '$(COVERAGE_EXCLUDE)' || { echo 'COVERAGE_EXCLUDE is empty; an empty pattern would exclude every line' >&2; exit 1; }
	@{ head -1 coverage.out; grep -Ev '$(COVERAGE_EXCLUDE)' coverage.out | tail -n +2; } > coverage.inscope.out
	@test $$(wc -l < coverage.inscope.out) -gt 1 || { echo 'COVERAGE_EXCLUDE matched every line; nothing left to measure' >&2; exit 1; }
	@go tool cover -func=coverage.inscope.out | tail -1

.PHONY: test test-cover coverage-html coverage-inscope
