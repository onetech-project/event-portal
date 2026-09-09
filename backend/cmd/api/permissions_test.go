package main

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The seeder guard (spec 027 FR-015).
//
// # Why this is a build-time test and not a runtime check
//
// The authorization middleware FAILS CLOSED. A route with no permission row is
// not open — it is unreachable, for everyone, including a Super Admin. That is
// the safe direction, and it is also a miserable thing to debug: the symptom is
// a 403 on a route that plainly exists, with nothing in the logs to say the
// seed is what is missing. Here it is one failing test naming the route.
//
// # Why it reads source rather than calling e.Routes()
//
// `run()` in main.go is a single function that builds a pool, a cache, an
// object store and a gateway client before it registers anything, so there is
// no way to obtain the router without standing all of that up. The route
// literals and the seed are both static artifacts, so they are compared as
// such — the same approach TestCompositionRootInstallsAnIPExtractor already
// takes in this package, and for the same reason.
//
// # Scope
//
// Only the role-prefixed surfaces are permissioned. The guest API is
// deliberately unauthenticated (Principle VI), and sign-in cannot require a
// permission it exists to issue the credential for.

// notYetRegistered are seeded permissions whose routes later phases of spec 027
// add. Direction 2 tolerates these and NOTHING else.
//
// It is a ratchet: an entry that becomes registered fails the test below, so
// the list cannot rot into a permanent exemption. It must reach empty when the
// spec is complete.
//
// IT IS NOW EMPTY (2026-09-02, US7). Every seeded permission names a registered
// route and every registered route has a permission — the two directions agree
// with no exceptions on either side.
//
// Keep it, and keep it empty. A future spec seeds permissions before the routes
// exist, and this is where those go; deleting it would leave the next person
// weakening direction 2 instead, which is the check that catches a typo in a
// seeded path — the kind that makes a route unreachable while the seed LOOKS
// present.
var notYetRegistered = map[string]string{}

func TestEveryRegisteredStaffRouteHasASeededPermission(t *testing.T) {
	// Direction 1, and it admits NO exceptions. This is the one that stops a
	// route shipping unreachable.
	registered := registeredRoutes(t)
	seeded := seededPermissions(t)

	require.NotEmpty(t, registered, "no staff routes found; the extraction has gone stale")

	for _, route := range registered {
		assert.Contains(t, seeded, route,
			"route %q has no permission row — the middleware fails closed, so it is "+
				"unreachable for everyone including a Super Admin. Seed it in "+
				"migrations/000019_rbac_auth.up.sql.", route)
	}
}

func TestEverySeededPermissionNamesARegisteredRoute(t *testing.T) {
	// Direction 2. Lower stakes than direction 1 — a permission naming no route
	// grants nothing, because nothing can ever match it — but it catches the
	// typo that makes a route unreachable while the seed LOOKS present.
	registered := map[string]bool{}
	for _, r := range registeredRoutes(t) {
		registered[r] = true
	}

	for _, perm := range seededPermissions(t) {
		if registered[perm] {
			continue
		}
		story, pending := notYetRegistered[perm]
		assert.True(t, pending,
			"permission %q names no registered route. Either the route is missing, "+
				"or the seed has a typo that makes the real route unreachable.", perm)
		_ = story
	}
}

func TestThePendingListDoesNotGoStale(t *testing.T) {
	// The ratchet. An entry that HAS been registered must leave the list, or the
	// exemption quietly becomes permanent and direction 2 stops guarding it.
	registered := map[string]bool{}
	for _, r := range registeredRoutes(t) {
		registered[r] = true
	}

	for perm, story := range notYetRegistered {
		assert.False(t, registered[perm],
			"%q (%s) is now registered but is still listed as not-yet-registered; "+
				"remove it from notYetRegistered", perm, story)
	}
}

// registeredRoutes reads every route the API mounts behind the authorization
// middleware, as "METHOD /full/path".
//
// It derives WHICH routes those are from main.go rather than from the shape of
// a path, because the shape does not distinguish them: guest handlers register
// bare literals on the public group exactly as console handlers register bare
// literals on the console group. An earlier draft of this guard classified by
// prefix and confidently demanded a permission for the ticket-booking
// endpoint. So: find the Register* calls made on the two authorized groups,
// then read only those functions.
func registeredRoutes(t *testing.T) []string {
	t.Helper()

	// The variable names main.go gives its two authorized groups, and the URL
	// prefix each carries. Renaming one of these in main.go without updating
	// this map makes the guard find nothing, which the emptiness check below
	// turns into a failure rather than a silent pass.
	groupPrefix := map[string]string{
		"adminAPI": "/api/v1/super-admin",
		"staffAPI": "/api/v1",
	}

	main, err := os.ReadFile("main.go")
	require.NoError(t, err)
	src := string(main)

	// Which registration functions are mounted on which group, keyed by
	// (PACKAGE, function) rather than by function alone.
	//
	// ─────────────────────────────────────────────────────────────────────────
	// THE PACKAGE HALF IS LOAD-BEARING, AND ITS ABSENCE WAS A REAL BUG.
	//
	// `RegisterAdminRoutes` is defined by six handlers — event, order, ticket,
	// notification, payment on `adminAPI`, and auth and points on `staffAPI`.
	// Keyed by name alone the last one parsed wins, so spec 027's admin routes
	// were checked against `/api/v1/super-admin/admin/tenants` and reported as
	// unpermissioned when they were nothing of the kind.
	//
	// The false failure is the benign direction. The same collision can produce
	// a false PASS: a route mounted on one group, checked under the other
	// group's prefix, matching a permission that governs a different URL
	// entirely. This guard exists because an unpermissioned route is
	// unreachable, so it must not be satisfiable by a namesake.
	// ─────────────────────────────────────────────────────────────────────────
	pkgOf := receiverPackages(src)
	mounted := map[[2]string]string{}

	// Matched on the WHOLE LINE, because main.go mounts handlers two ways:
	//
	//	pointsHandler.RegisterAdminRoutes(staffAPI)               — a variable
	//	event.NewHandler(eventSvc).RegisterPackageRoutes(adminAPI) — inline
	//
	// An earlier version of this fix required a `\w+` receiver and therefore
	// matched only the first, silently dropping the packages surface from the
	// guard entirely. Direction 2 caught it — which is the cheaper direction to
	// be caught by, and the reason this test checks both.
	// `[,)]` after the group, not `\)`: a registration may take further
	// arguments — `RegisterBrandRoutes(staffAPI, actor)` does — and requiring the
	// group to be the only one dropped it from the guard.
	line := regexp.MustCompile(`(?m)^.*\.(Register\w+)\((adminAPI|staffAPI)[,)].*$`)
	inline := regexp.MustCompile(`(\w+)\.New\w*\(`)
	variable := regexp.MustCompile(`^\s*(\w+)\.Register`)

	for _, m := range line.FindAllStringSubmatch(src, -1) {
		whole, fn, group := m[0], m[1], m[2]

		var pkg string
		switch {
		case inline.MatchString(whole):
			pkg = inline.FindStringSubmatch(whole)[1]
		case variable.MatchString(whole):
			pkg = pkgOf[variable.FindStringSubmatch(whole)[1]]
		}
		// A registration this test cannot attribute would have its routes
		// silently skipped, which is the failure mode the whole guard exists to
		// prevent. Fail rather than shrug.
		require.NotEmptyf(t, pkg,
			"cannot tell which package mounts %s in %q, so its routes would go unchecked",
			fn, strings.TrimSpace(whole))

		mounted[[2]string{pkg, fn}] = groupPrefix[group]
	}
	require.NotEmpty(t, mounted,
		"no Register* calls found on an authorized group; main.go's wiring or this pattern has changed")

	var out []string

	// Routes registered directly in main.go on one of those groups.
	for _, m := range regexp.MustCompile(`(adminAPI|staffAPI)\.(GET|POST|PUT|PATCH|DELETE)\("([^"]*)"`).FindAllStringSubmatch(src, -1) {
		out = append(out, m[2]+" "+groupPrefix[m[1]]+m[3])
	}

	// Routes registered inside the mounted functions.
	root, err := filepath.Abs("../../internal")
	require.NoError(t, err)
	route := regexp.MustCompile(`g\.(GET|POST|PUT|PATCH|DELETE)\("([^"]*)"`)

	err = filepath.Walk(root, func(path string, info os.FileInfo, err error) error {
		if err != nil || info.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return err
		}
		body, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		// The package a file belongs to is its directory name, which is the
		// convention this tree follows without exception.
		pkg := filepath.Base(filepath.Dir(path))
		for name, fn := range functions(string(body)) {
			prefix, ok := mounted[[2]string{pkg, name}]
			if !ok {
				continue
			}
			for _, m := range route.FindAllStringSubmatch(fn, -1) {
				out = append(out, m[1]+" "+prefix+m[2])
			}
		}
		return nil
	})
	require.NoError(t, err)

	sort.Strings(out)
	return out
}

// receiverPackages maps each handler variable in main.go to the package that
// built it, so a registration can be attributed to the right source tree.
//
// It reads the construction, not the type: `pointsHandler := points.NewHandler(…)`
// says `points`, and `eventAdminHandler := event.NewHandler(…).WithActor(…)`
// says `event` because the package qualifier is the first thing after the `:=`.
func receiverPackages(src string) map[string]string {
	out := map[string]string{}
	ctor := regexp.MustCompile(`(?m)^\s*(\w+)\s*:=\s*(\w+)\.New\w*\(`)
	for _, m := range ctor.FindAllStringSubmatch(src, -1) {
		out[m[1]] = m[2]
	}
	return out
}

// functions splits a source file into {name: body} for its top-level
// functions. Crude on purpose: it needs only to attribute route literals to the
// function they sit in, and a closing brace in column 0 is what ends a
// top-level function in gofmt-ed Go — which every file here is.
func functions(src string) map[string]string {
	out := map[string]string{}
	decl := regexp.MustCompile(`(?m)^func (?:\([^)]*\) )?(\w+)\(`)

	locs := decl.FindAllStringSubmatchIndex(src, -1)
	for i, loc := range locs {
		name := src[loc[2]:loc[3]]
		end := len(src)
		if i+1 < len(locs) {
			end = locs[i+1][0]
		}
		out[name] = src[loc[0]:end]
	}
	return out
}

// seededPermissions reads the leaf rows out of EVERY migration that seeds them.
//
// ─────────────────────────────────────────────────────────────────────────────
// EVERY up-migration, not just 000019, and the difference was a real failure.
//
// This read one file, on the assumption that permissions are seeded in one
// place. That stopped being true the first time a later migration added a
// route's permission: the guard reported a correctly-permissioned route as
// unreachable, which is the benign direction. The other direction is worse and
// was equally available — a permission seeded later could carry a typo in its
// path, and direction 2 would never see the row to complain about it.
//
// Reading the whole directory has one limitation worth stating: a permission
// seeded by one migration and DELETED by a later one still looks seeded here.
// Nothing does that today, and a route retired that way would fail direction 2
// loudly rather than silently, so it is left as a known edge rather than
// guessed at.
// ─────────────────────────────────────────────────────────────────────────────
func seededPermissions(t *testing.T) []string {
	t.Helper()

	files, err := filepath.Glob(filepath.Join("..", "..", "migrations", "*.up.sql"))
	require.NoError(t, err)
	require.NotEmpty(t, files, "no migrations found; the layout has changed")

	// The leaf INSERT's value rows: (name, parent, 'METHOD', '/path', description).
	reg := regexp.MustCompile(`\('[^']*', \d+, '([A-Z]+)', '([^']+)'`)
	var matches [][]string
	for _, file := range files {
		src, err := os.ReadFile(file)
		require.NoError(t, err)
		matches = append(matches, reg.FindAllStringSubmatch(string(src), -1)...)
	}
	require.NotEmpty(t, matches, "no seeded permissions found; the migration or this pattern has changed")

	out := make([]string, 0, len(matches))
	for _, m := range matches {
		out = append(out, m[1]+" "+m[2])
	}
	sort.Strings(out)

	// A duplicate would mean two rows requiring themselves of one request,
	// which the partial unique index forbids — but the index only fires when
	// the migration runs, and this fires when the build does.
	seen := map[string]bool{}
	for _, p := range out {
		assert.False(t, seen[p], "permission %q is seeded twice", p)
		seen[p] = true
	}
	return out
}
