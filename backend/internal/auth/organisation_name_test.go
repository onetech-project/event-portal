package auth_test

import (
	"context"
	"net/netip"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/auth"
)

/*
The operator's workspace header names the ORGANISATION, not the person
(spec 027 FR-150): "Booth Vape Saber", not the game master's own name.

The value rides on the actor resolution every authenticated request already
performs — a projection of joins that query already makes for `org_is_active`.
A second round trip would have been a second query on every request in the
system, which is the thing that query's own comment forbids.
*/

func TestATenantUserActsAsTheirTenant(t *testing.T) {
	l := newLifecycle(t)
	created, err := l.create(t, "cashier-"+uuid.NewString()[:8])
	require.NoError(t, err)

	session, err := l.svc.SignIn(context.Background(), auth.SignInRequest{
		Username: created.Username,
		Password: created.InitialPassword,
	}, netip.Addr{}, "seed-test")
	require.NoError(t, err)

	require.NotNil(t, session.Actor.OrganisationName,
		"a cashier acts as a tenant and their header has nothing to name without this")
	assert.Equal(t, "Kopi", *session.Actor.OrganisationName)

	// The PERSON is carried separately and is still there — the header shows
	// the organisation, and other surfaces still attribute to the human.
	assert.Equal(t, "Budi", session.Actor.DisplayName)
}

func TestAnActorScopedToNoOrganisationHasNoName(t *testing.T) {
	// An Admin, a Gate Keeper and a Super Admin act as no organisation. This is
	// the case that made `COALESCE(t.name, b.name)` unusable: sqlc infers it
	// non-nullable, and the scan then fails for exactly these roles.
	l := newLifecycle(t)

	admin, err := l.svc.CreateStaffUser(context.Background(), l.author, auth.NewStaffUser{
		Username:    "gate-" + uuid.NewString()[:8],
		DisplayName: "Gate",
		RoleID:      auth.RoleGateKeeper,
		ScopeKind:   auth.ScopeEvent,
		EventID:     &l.eventID,
	})
	require.NoError(t, err)

	session, err := l.svc.SignIn(context.Background(), auth.SignInRequest{
		Username: admin.Username,
		Password: admin.InitialPassword,
	}, netip.Addr{}, "seed-test")

	require.NoError(t, err, "resolving an actor with no organisation must not fail")
	assert.Nil(t, session.Actor.OrganisationName)
}
