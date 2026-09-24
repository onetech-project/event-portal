package event

import (
	"bytes"
	"context"
	"errors"
	"testing"
	"time"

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
	`brandImages`, and reaching it through `GetPublishedEventBySlug` would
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

// fakeSigner signs without dialing anything. The REAL BrandLinks runs on top of
// it, so the FR-006 gate — only brand keys get a link — is the production code,
// not a fake's opinion of it.
type fakeSigner struct{ err error }

func (fakeSigner) Identity() string { return "fake" }

func (f fakeSigner) PresignRead(_ context.Context, key string, _ time.Duration) (string, error) {
	if f.err != nil {
		return "", f.err
	}
	return "https://store.test/ticketing/" + key + "?X-Amz-Signature=fake", nil
}

func brandLinks(signer fakeSigner) *objectstore.BrandLinks {
	return objectstore.NewBrandLinks(signer, nil, 168*time.Hour, 144*time.Hour, time.Now)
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

func (logoAssets) Replace(context.Context, objectstore.Type, uuid.UUID, uuid.UUID, *int64) (string, error) {
	return "", nil
}

func (a logoAssets) CurrentMany(context.Context, objectstore.Type, []uuid.UUID) (map[uuid.UUID]string, error) {
	return map[uuid.UUID]string{}, a.err
}

func (a logoAssets) CurrentAll(context.Context, uuid.UUID) (map[objectstore.Type]string, error) {
	if a.err != nil {
		return nil, a.err
	}
	if a.key == "" {
		return map[objectstore.Type]string{}, nil
	}
	return map[objectstore.Type]string{objectstore.TypeEventLogo: a.key}, nil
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

func logoService(assets BrandAssets, links BrandLinker) *Service {
	svc := NewService(nil, nil, nil, logger.NewWithWriter(&bytes.Buffer{}, logger.LevelError))
	if assets == nil && links == nil {
		// The unconfigured case: WithBrandAssets was never called, which is what
		// a deployment with no object store looks like.
		return svc
	}
	return svc.WithBrandAssets(assets, objectstore.NoOp{}, links)
}

// Spec 032 FR-005: the logo is a SIGNED link, never an unsigned address.
func TestBrandAssetURLGivesASignedLinkWhenTheEventHasALogo(t *testing.T) {
	for _, key := range []string{"event/ev/2026-09-24/a.png", "brand/ev/2026/09/24/a.png"} {
		svc := logoService(logoAssets{key: key}, brandLinks(fakeSigner{}))

		url := logoOf(svc)

		require.NotNil(t, url, key)
		assert.Equal(t, "https://store.test/ticketing/"+key+"?X-Amz-Signature=fake", *url)
	}
}

func TestBrandAssetURLIsNilWhenTheEventHasNoLogo(t *testing.T) {
	svc := logoService(logoAssets{}, brandLinks(fakeSigner{}))

	assert.Nil(t, logoOf(svc))
}

// An object store that was never configured is a MISSING FEATURE, not a broken
// event. This is the shape of a deployment running without one at all.
func TestBrandAssetURLIsNilWhenTheStoreIsNotConfigured(t *testing.T) {
	svc := logoService(nil, nil)

	assert.Nil(t, logoOf(svc))
}

// THE ONE THAT MATTERS. A store or table that cannot answer must leave the
// field empty and the event readable — never propagate an error that would turn
// every guest page for this event into a failure.
func TestBrandAssetURLIsNilWhenTheLookupFails(t *testing.T) {
	svc := logoService(logoAssets{err: errors.New("uploads unreachable")}, brandLinks(fakeSigner{}))

	assert.Nil(t, logoOf(svc))
}

// A signer that fails is the same as no logo, never an error (spec 032 FR-011).
func TestBrandAssetURLIsNilWhenSigningFails(t *testing.T) {
	svc := logoService(logoAssets{key: "event/ev/2026-09-24/a.png"}, brandLinks(fakeSigner{err: errors.New("boom")}))

	assert.Nil(t, logoOf(svc))
}

// A key that is not a brand asset yields no link at all (spec 032 FR-006).
// BrandLinks enforces the folder, and this pins that the refusal is honoured
// rather than papered over with the raw key.
func TestBrandAssetURLIsNilWhenTheKeyIsNotABrandAsset(t *testing.T) {
	for _, key := range []string{"proofs/not-a-brand-asset.png", "tenant/ev/tn/2026-09-24/a.jpg", "visitor/ev/2026-09-24/a.jpg"} {
		svc := logoService(logoAssets{key: key}, brandLinks(fakeSigner{}))

		assert.Nil(t, logoOf(svc), key)
	}
}

// logoOf is the detail read's logo, as brandImages resolves it.
func logoOf(svc *Service) *string {
	logo, _ := svc.brandImages(context.Background(), uuid.New(), nil)
	return logo
}
