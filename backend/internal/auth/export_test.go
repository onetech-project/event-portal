package auth

import "github.com/google/uuid"

// NewActorForTest builds an Actor holding exactly the given "METHOD /pattern"
// routes.
//
// It lives in an _test.go file so it ships in no binary, and it exists because
// Actor.granted is unexported ON PURPOSE: nothing outside this package may
// assemble a set of permissions, and a test that could reach past that would be
// exercising a shape no caller can produce. This is the one sanctioned way in,
// and it goes through the same map the repository builds.
func NewActorForTest(userID uuid.UUID, scopeKind string, routes ...string) Actor {
	granted := make(map[string]struct{}, len(routes))
	for _, r := range routes {
		granted[r] = struct{}{}
	}
	return Actor{
		UserID:       userID,
		ScopeKind:    scopeKind,
		UserIsActive: true,
		OrgIsActive:  true,
		granted:      granted,
	}
}

// Size reports how many identifiers the lockout is currently tracking, so a
// test can prove expired entries are actually evicted rather than merely
// reported as unlocked. Not exported in production: nothing should branch on
// the size of this map.
func (l *Lockout) Size() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.entries)
}

// NewRouteMapForTest builds a startup route map holding exactly the given
// "METHOD /pattern" routes per role.
//
// It lives in an _test.go file so it ships in no binary, and it exists for the
// same reason NewActorForTest does: the map's contents are unexported ON
// PURPOSE, because nothing outside this package may assemble a set of
// permissions. The real map is read from `role_permissions` at startup; this is
// the one sanctioned way to stand one up without a database.
func NewRouteMapForTest(byRole map[int16][]string) *RouteMap {
	out := &RouteMap{byRole: make(map[int16]map[string]struct{}, len(byRole))}
	for role, routes := range byRole {
		granted := make(map[string]struct{}, len(routes))
		for _, r := range routes {
			granted[r] = struct{}{}
		}
		out.byRole[role] = granted
	}
	return out
}
