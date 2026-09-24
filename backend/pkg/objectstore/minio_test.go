package objectstore_test

import (
	"context"
	"net/url"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

/*
Signed read links are made for the address a BROWSER reaches the store at
(spec 032 FR-009, research R1).

A SigV4 query signature covers the Host header, so a link signed for the address
this process DIALS cannot be rewritten to another host afterwards — the store
would reject the signature. Under the default compose stack the API dials
`objectstore:9000`, which no browser can resolve, while the browser reaches the
store at `localhost:9100`. So links are signed by a second client aimed at the
browser-facing address, and that client never dials: with the region pinned,
presigning is HMAC and nothing else.

Every store here dials a host that does not resolve. If signing reached the
network, these tests would fail or hang rather than pass.
*/

func signingStore(t *testing.T, publicBase string) *objectstore.MinIO {
	t.Helper()
	s, err := objectstore.New(objectstore.Options{
		Endpoint:   "objectstore:9000",
		AccessKey:  "test-access",
		SecretKey:  "test-secret-value",
		Bucket:     "ticketing",
		Region:     "us-east-1",
		PublicBase: publicBase,
	})
	require.NoError(t, err)
	return s
}

func presigned(t *testing.T, s *objectstore.MinIO, key string, ttl time.Duration) *url.URL {
	t.Helper()
	done := make(chan *url.URL, 1)
	go func() {
		raw, err := s.PresignRead(context.Background(), key, ttl)
		assert.NoError(t, err)
		u, err := url.Parse(raw)
		assert.NoError(t, err)
		done <- u
	}()
	select {
	case u := <-done:
		require.NotNil(t, u)
		return u
	case <-time.After(2 * time.Second):
		t.Fatal("signing blocked, which means it tried to reach the store")
		return nil
	}
}

func TestAReadLinkIsSignedForTheBrowsersAddress(t *testing.T) {
	key := "visitor/9f0c/2026-09-24/a.jpg"
	u := presigned(t, signingStore(t, "http://localhost:9100/"), key, 5*time.Minute)

	assert.Equal(t, "http", u.Scheme)
	assert.Equal(t, "localhost:9100", u.Host, "the link names the dial host, which a browser cannot reach")
	assert.Equal(t, "/ticketing/"+key, u.Path, "path-style: {base}/{bucket}/{key}")
	assert.Equal(t, "300", u.Query().Get("X-Amz-Expires"))
	assert.NotEmpty(t, u.Query().Get("X-Amz-Signature"))
}

func TestAnHTTPSBaseYieldsAnHTTPSLink(t *testing.T) {
	u := presigned(t, signingStore(t, "https://storage-hwc-api.manjo.co.id"), "event/ev/2026-09-24/a.png", time.Hour)

	assert.Equal(t, "https", u.Scheme)
	assert.Equal(t, "storage-hwc-api.manjo.co.id", u.Host)
	assert.Equal(t, "/ticketing/event/ev/2026-09-24/a.png", u.Path)
	assert.Equal(t, "3600", u.Query().Get("X-Amz-Expires"))
}

// With no browser-facing address configured, links are made for the dial host,
// exactly as proof links were before this change — so moving proof links onto
// the signer changes nothing where they already worked.
func TestWithNoPublicBaseTheLinkNamesTheDialHost(t *testing.T) {
	u := presigned(t, signingStore(t, ""), "tenant/ev/tn/2026-09-24/a.jpg", 5*time.Minute)

	assert.Equal(t, "http", u.Scheme)
	assert.Equal(t, "objectstore:9000", u.Host)
	assert.Equal(t, "/ticketing/tenant/ev/tn/2026-09-24/a.jpg", u.Path)
}

// A brand link is reused for days, so BrandLinks files each cached link under
// the identity of the signer that made it: a signer that signs differently must
// never be handed another's links. The identity therefore changes with anything
// a link depends on, is the same on every instance sharing a configuration, and
// never prints a credential.
func TestASignersIdentityChangesWithEverythingItsLinksDependOn(t *testing.T) {
	base := objectstore.Options{
		Endpoint:   "objectstore:9000",
		AccessKey:  "test-access",
		SecretKey:  "test-secret-value",
		Bucket:     "ticketing",
		Region:     "us-east-1",
		PublicBase: "http://localhost:9100",
	}
	identity := func(change func(*objectstore.Options)) string {
		t.Helper()
		opts := base
		if change != nil {
			change(&opts)
		}
		s, err := objectstore.New(opts)
		require.NoError(t, err)
		return s.Identity()
	}

	same := identity(nil)
	require.NotEmpty(t, same)
	assert.Equal(t, same, identity(nil), "two instances with one configuration must share their links")

	for name, change := range map[string]func(*objectstore.Options){
		"secret key rotated":  func(o *objectstore.Options) { o.SecretKey = "rotated-secret" },
		"access key rotated":  func(o *objectstore.Options) { o.AccessKey = "rotated-access" },
		"public base changed": func(o *objectstore.Options) { o.PublicBase = "https://img.example.com" },
		"public base removed": func(o *objectstore.Options) { o.PublicBase = "" },
		"bucket changed":      func(o *objectstore.Options) { o.Bucket = "other" },
		"region changed":      func(o *objectstore.Options) { o.Region = "ap-southeast-3" },
	} {
		assert.NotEqual(t, same, identity(change), name)
	}

	assert.NotContains(t, same, "test-secret-value")
	assert.NotContains(t, same, "test-access")
}
