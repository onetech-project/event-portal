package event

import (
	"bytes"
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/logger"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

/*
	═══════════════════════════════════════════════════════════════════════════
	THE EVENT'S LOGO ON THE PUBLIC DETAIL READ (spec 031 FR-001, FR-002).

	An INTERNAL test, deliberately. The whole of the new behaviour lives in
	`brandAssetURLOrNil`, and reaching it through `GetPublishedEventBySlug` would
	drag in the repository — which means a pool, which means
	`testsupport.RequirePool`, which TRUNCATES and so cannot run beside anything.
	The integration of this value into the payload is covered by the acceptance
	suite, where a real browser reads a real event.

	What these pin is the ONE property the spec cares about: every way of not
	having a logo produces nil, and NONE of them produces an error. A guest page
	may reference a brand asset but must never fail without one — PRD.md and the
	constitution's object-storage bullet both say so, and this is the function
	that has to honour it.
	═══════════════════════════════════════════════════════════════════════════
*/

// logoStore is a store that resolves a public address without dialing anything.
type logoStore struct {
	objectstore.NoOp
}

func (logoStore) Enabled() bool { return true }

func (logoStore) PublicURL(key string) (string, bool) {
	return "https://cdn.example/" + key, true
}

// logoAssets is the `uploads` hop. `key` empty means the event has no logo;
// `err` non-nil means the table could not be read.
type logoAssets struct {
	key string
	err error
}

func (logoAssets) Record(context.Context, string, objectstore.Type, uuid.UUID, string) (uuid.UUID, error) {
	return uuid.New(), nil
}

func (logoAssets) Replace(context.Context, objectstore.Type, uuid.UUID, uuid.UUID, *int64) error {
	return nil
}

func (a logoAssets) Current(context.Context, objectstore.Type, uuid.UUID) (string, bool, error) {
	if a.err != nil {
		return "", false, a.err
	}
	if a.key == "" {
		return "", false, nil
	}
	return a.key, true, nil
}

func logoService(assets BrandAssets, store objectstore.Proofs) *Service {
	svc := NewService(nil, nil, nil, logger.NewWithWriter(&bytes.Buffer{}, logger.LevelError))
	if assets == nil && store == nil {
		// The unconfigured case: WithBrandAssets was never called, which is what
		// a deployment with no object store looks like.
		return svc
	}
	return svc.WithBrandAssets(assets, store)
}

func TestBrandAssetURLGivesThePublicAddressWhenTheEventHasALogo(t *testing.T) {
	svc := logoService(logoAssets{key: "brand/ev.png"}, logoStore{})

	url := svc.brandAssetURLOrNil(context.Background(), uuid.New())

	require.NotNil(t, url)
	assert.Equal(t, "https://cdn.example/brand/ev.png", *url)
}

func TestBrandAssetURLIsNilWhenTheEventHasNoLogo(t *testing.T) {
	svc := logoService(logoAssets{}, logoStore{})

	assert.Nil(t, svc.brandAssetURLOrNil(context.Background(), uuid.New()))
}

// An object store that was never configured is a MISSING FEATURE, not a broken
// event. This is the shape of a deployment running without one at all.
func TestBrandAssetURLIsNilWhenTheStoreIsNotConfigured(t *testing.T) {
	svc := logoService(nil, nil)

	assert.Nil(t, svc.brandAssetURLOrNil(context.Background(), uuid.New()))
}

// THE ONE THAT MATTERS. A store or table that cannot answer must leave the
// field empty and the event readable — never propagate an error that would turn
// every guest page for this event into a failure.
func TestBrandAssetURLIsNilWhenTheLookupFails(t *testing.T) {
	svc := logoService(logoAssets{err: errors.New("uploads unreachable")}, logoStore{})

	assert.Nil(t, svc.brandAssetURLOrNil(context.Background(), uuid.New()))
}

// A key the store refuses to serve publicly yields no link rather than a
// private one. `PublicURL` is what enforces the prefix, and this pins that the
// refusal is honoured rather than papered over with the raw key.
func TestBrandAssetURLIsNilWhenTheKeyIsNotPubliclyServable(t *testing.T) {
	svc := logoService(logoAssets{key: "proofs/not-a-brand-asset.png"}, refusingStore{})

	assert.Nil(t, svc.brandAssetURLOrNil(context.Background(), uuid.New()))
}

type refusingStore struct{ objectstore.NoOp }

func (refusingStore) Enabled() bool { return true }

func (refusingStore) PublicURL(string) (string, bool) { return "", false }
