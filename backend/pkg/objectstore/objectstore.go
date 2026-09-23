// Package objectstore holds payment-proof images and the event brand assets,
// and nothing else. It is shared, non-domain infrastructure and therefore lives
// under pkg/ beside cache and db (Principle I).
//
// It is not a source of truth. Losing it costs the audit trail for past sales;
// it blocks no guest path and no award.
package objectstore

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
)

// MaxProofBytes is the ceiling pinned into every upload credential.
//
// It is enforced by the STORE, not by this API: the browser uploads directly,
// so nothing here ever sees the bytes. That is the whole reason the credential
// has to carry the limit — a maximum this process cannot enforce would be a
// claim rather than a limit, which Principle IX forbids describing as one.
const MaxProofBytes = 5 << 20

// AllowedContentTypes is an equality allowlist, deliberately not a prefix.
//
// "image/*" would admit image/svg+xml, which is a scriptable format: an SVG
// served from the store is a stored-XSS vector aimed at whichever member of
// staff opens the proof. The requirement says "JPG, JPEG and PNG", which is two
// MIME values and not three.
var AllowedContentTypes = map[string]string{
	"image/jpeg": "jpg",
	"image/png":  "png",
}

var (
	// ErrUnsupportedContentType reports a type outside the allowlist.
	ErrUnsupportedContentType = errors.New("objectstore: unsupported content type")

	// ErrDisabled reports that no store is configured. Callers turn this into a
	// refusal that names the step, never into a silent success.
	ErrDisabled = errors.New("objectstore: not configured")
)

// Proofs is the contract the points domain depends on. Domains receive this
// interface and never a *minio.Client, so the store can be replaced or removed
// without touching one of them.
type Proofs interface {
	// MintUpload issues a credential for exactly ONE object: one key, one
	// content type, one size range.
	//
	// It performs NO network I/O. That is a structural guarantee rather than an
	// optimisation — it is what makes it impossible for a handler to dial the
	// store between BEGIN and COMMIT, which Principles IV and XI both forbid.
	MintUpload(ctx context.Context, spec UploadSpec) (UploadCredential, error)

	// PresignRead issues a short-lived URL for a member of staff to view a
	// proof. The bucket stays private: an unsigned GET at the same address is
	// refused, which is what keeps proofs staff-only.
	PresignRead(ctx context.Context, key string, ttl time.Duration) (string, error)

	// PublicURL returns the address at which a PUBLIC-READ object is served,
	// or false for a key under a private prefix.
	//
	// The refusal is the point. A brand asset is meant to be readable by anyone
	// holding the address; a payment proof is not, and handing back a plain URL
	// for one would turn an FR-086 staff-only object into a link. The PREFIX
	// decides, so a caller cannot opt a private object into being public by
	// asking for the wrong one.
	PublicURL(key string) (string, bool)

	// Remove deletes objects. Removing a key that was never uploaded is a
	// no-op, which is what lets the orphan sweeper delete an intent row and its
	// object without first checking whether the upload ever happened.
	Remove(ctx context.Context, keys ...string) error

	// ReadPrefix returns the first n bytes of an object.
	//
	// The ONLY method here that moves object bytes into this process, and it is
	// bounded on purpose. Everything else in the upload path is designed so the
	// API never sees the content: the browser uploads directly and reads
	// through a signed URL.
	//
	// TWO CALLERS, AND THE SECOND ONE READS A WHOLE FILE.
	//
	//  1. Verifying what actually landed (FR-156) cannot be done without
	//     looking, so it looks at as little as possible — eight bytes.
	//  2. Since spec 031, an event's brand logo is embedded in the ticket email
	//     and the e-ticket PDF. Those need the whole image, so that caller
	//     passes MaxProofBytes+1.
	//
	// This comment used to end "nothing may widen it into a general download",
	// written when (1) was the only caller. (2) genuinely is a download, so that
	// sentence is retired rather than quietly contradicted — but the invariant
	// it was protecting is NOT. What matters is that every read states a CEILING
	// and that the ceiling is one the upload policy already enforces; what never
	// mattered was the number being small. An unbounded read, or one bounded by
	// something the caller chose freely, is still forbidden.
	ReadPrefix(ctx context.Context, key string, n int) ([]byte, error)

	// Ping reports whether the store is reachable. Used by the health handler,
	// which reports the store DEGRADED and never failed.
	Ping(ctx context.Context) error

	// Enabled reports whether this is a real store. False for NoOp.
	Enabled() bool
}

// Upload types, and the ids ARE the schema contract seeded by migration 000021's
// master_upload_type. Resolved by id, never by name, exactly as
// master_social_media's platforms are — renaming a row must not change
// behaviour.
// CacheControlSetter attaches a Cache-Control header to a stored object
// (spec 031 FR-008b).
//
// ─────────────────────────────────────────────────────────────────────────────
// AN OPTIONAL INTERFACE, NOT A WIDENING OF `Proofs`, and that is deliberate.
//
// Only brand assets need this: they are the only objects a browser fetches
// directly, and their keys end in a fresh UUID, so a replaced logo is a new
// ADDRESS and a long cache lifetime can never serve a stale one. A payment proof
// is presigned per read and wants no caching at all.
//
// Adding it to `Proofs` would oblige `NoOp` and three test fakes to implement a
// method none of them has any use for. A caller upgrades by type assertion
// instead, and a store that does not implement it simply stores no header —
// a missing hint, never a failure.
//
// WHY IT CANNOT HAPPEN AT UPLOAD: the credential is a presigned POST policy, and
// minio-go's `PostPolicy` has no `SetCacheControl`. Upstream master carries the
// same setter list, `SetCondition` is restricted to three X-Amz-* keys, and the
// policy's conditions are unexported — so the header can only be written
// server-side, after the object has landed.
// ─────────────────────────────────────────────────────────────────────────────
type CacheControlSetter interface {
	SetCacheControl(ctx context.Context, key, value string) error
}

// BrandCacheControl is what a brand object is stored with.
//
// `immutable` is honest rather than optimistic: ObjectKey ends in
// uuid.NewString(), so no two uploads share an address and a replaced logo is
// fetched from a different one. Nothing can go stale at this key.
const BrandCacheControl = "public, max-age=31536000, immutable"

type Type int16

const (
	TypeTenantProof Type = 1
	TypeEventBanner Type = 2
	TypeEventLogo   Type = 3

	// The three proofs of one visitor story submission (spec 029, migration
	// 000053). Three types rather than a role column, so (type_id, ref_id)
	// still says what an upload is.
	TypeStoryFollowEvent    Type = 4
	TypeStoryFollowPlatform Type = 5
	TypeStoryProof          Type = 6
)

// Visibility is how an object is exposed, and it is DERIVED FROM THE TYPE, in
// this file, in code.
//
// ─────────────────────────────────────────────────────────────────────────────
// IT IS NOT A COLUMN ON `uploads` AND NOT A FIELD ON `master_upload_type`, AND
// THAT IS A SECURITY DECISION RATHER THAN A STYLE ONE.
//
// The bucket policy is attached to a PREFIX. The prefix therefore already
// decides, in the only place that is actually enforced, whether an object can be
// read without a credential. A stored flag would be a second thing claiming to
// know the answer, kept in step by nothing — and the failure mode when the two
// disagree is every payment proof served publicly, silently, to anyone.
//
// So there is exactly one map, below, and it lives beside the function that
// builds the key from it. A row cannot contradict its own key because a row
// never states a visibility (FR-094).
// ─────────────────────────────────────────────────────────────────────────────
type Visibility int

const (
	// Private objects are readable only through a short-lived presigned GET
	// issued to a member of staff of the owning event.
	Private Visibility = iota
	// PublicRead objects sit on a prefix granted read-only, non-listable public
	// access. Listing is off because an enumerable bucket would expose every
	// proof (FR-061).
	PublicRead
)

// typePolicy is the ONE place a type's storage treatment is decided.
//
// Every seeded type must appear here. `PolicyFor` refuses an unknown type rather
// than defaulting, because the safe-looking default — treat it as private — would
// silently break a new public asset, and the unsafe one would silently expose a
// new private one. A type added to the master table without a decision here
// fails loudly, which is what the sweep in visibility_test.go pins.
var typePolicy = map[Type]struct {
	prefix     string
	visibility Visibility
}{
	TypeTenantProof: {prefix: "proofs", visibility: Private},
	TypeEventBanner: {prefix: "brand", visibility: PublicRead},
	TypeEventLogo:   {prefix: "brand", visibility: PublicRead},
	// Story proofs are a visitor's screenshots of their own Instagram account.
	// Their own PRIVATE prefix rather than proofs/, so the webhook, an audit and
	// a future retention rule can each tell visitor evidence from a merchant's.
	TypeStoryFollowEvent:    {prefix: "stories", visibility: Private},
	TypeStoryFollowPlatform: {prefix: "stories", visibility: Private},
	TypeStoryProof:          {prefix: "stories", visibility: Private},
}

// ErrUnknownType reports a type with no storage policy.
var ErrUnknownType = errors.New("objectstore: no storage policy for upload type")

// VisibilityOfKey resolves how an object may be read from its KEY.
//
// Keys are built by ObjectKey as `<prefix>/...`, so the first segment is the
// prefix the bucket policy is attached to — the same fact, read back. This
// exists so a caller holding only a key (the public-URL path) reaches the same
// answer as one holding a type, rather than deciding for itself.
//
// An unrecognised prefix is Private with an error, never Private silently: a
// key shape this function does not know about is a bug, and treating it as
// private-but-fine would hide it until something needed the object to be public.
func VisibilityOfKey(key string) (Visibility, error) {
	prefix, _, found := strings.Cut(key, "/")
	if !found || prefix == "" {
		return Private, fmt.Errorf("%w: key %q has no prefix", ErrUnknownType, key)
	}
	for _, p := range typePolicy {
		if p.prefix == prefix {
			return p.visibility, nil
		}
	}
	return Private, fmt.Errorf("%w: prefix %q", ErrUnknownType, prefix)
}

// PolicyFor returns a type's key prefix and visibility.
func PolicyFor(t Type) (prefix string, visibility Visibility, err error) {
	p, ok := typePolicy[t]
	if !ok {
		return "", Private, fmt.Errorf("%w: %d", ErrUnknownType, t)
	}
	return p.prefix, p.visibility, nil
}

// UploadSpec is what the caller knows before a key exists.
//
// EventID and TenantID are used to BUILD the key and are not stored as columns —
// `uploads` carries neither. TenantID is zero for a brand asset, which belongs
// to no tenant.
type UploadSpec struct {
	Type        Type
	EventID     uuid.UUID
	TenantID    uuid.UUID
	ContentType string
}

// UploadCredential is what the browser needs to perform the upload.
type UploadCredential struct {
	// Key is SERVER-chosen and returned so the caller can record an intent row.
	// Never client-supplied: a client-chosen key, or a policy that only pinned
	// a key PREFIX, would let one tenant write into another tenant's namespace.
	Key string

	// URL is the form target, and Fields are the form fields to send before the
	// file. ORDER MATTERS on the browser side: S3 ignores any field appearing
	// after `file`, so the file goes last.
	URL    string
	Fields map[string]string

	ExpiresAt time.Time
}

// ObjectKey builds the server-chosen key for an upload.
//
// The PREFIX comes from the type, which is what puts the object under the right
// bucket policy — proofs private, brand assets public-read. Nothing else in the
// system decides that.
//
// Date segments are not decoration: they give the orphan sweeper and any manual
// audit a prefix to scan, and they keep a single directory from accumulating
// every object an event ever took.
//
// The trailing UUID is what makes a key unguessable, which FR-061 requires of
// the PUBLIC prefix in particular — a brand asset is readable by anyone holding
// the address, so the address must not be derivable from an event id.
//
// A brand asset has no tenant, so its key omits that segment rather than
// carrying a zero UUID that would read like a real one.
func ObjectKey(spec UploadSpec, at time.Time) (string, error) {
	ext, ok := AllowedContentTypes[spec.ContentType]
	if !ok {
		return "", fmt.Errorf("%w: %q", ErrUnsupportedContentType, spec.ContentType)
	}
	prefix, _, err := PolicyFor(spec.Type)
	if err != nil {
		return "", err
	}

	scope := spec.EventID.String()
	if spec.TenantID != uuid.Nil {
		scope += "/" + spec.TenantID.String()
	}
	return fmt.Sprintf("%s/%s/%04d/%02d/%02d/%s.%s",
		prefix, scope,
		at.Year(), int(at.Month()), at.Day(),
		uuid.NewString(), ext), nil
}

// --- NoOp ------------------------------------------------------------------

// NoOp satisfies Proofs while storing nothing. It is what gets wired when the
// store is disabled or unconfigured, so the kill switch is a substitution
// rather than a branch inside the points domain — the same shape cache.NoOp
// already has.
//
// MintUpload REFUSES rather than returning an empty credential. A tenant sale
// exists to capture evidence, and quietly recording one with no proof would be
// worse than refusing it: the refusal is visible and names the step that
// failed, which a missing image never would.
type NoOp struct{}

func (NoOp) MintUpload(context.Context, UploadSpec) (UploadCredential, error) {
	return UploadCredential{}, ErrDisabled
}
func (NoOp) PresignRead(context.Context, string, time.Duration) (string, error) {
	return "", ErrDisabled
}
func (NoOp) PublicURL(string) (string, bool) { return "", false }

// ReadPrefix refuses rather than returning nothing. Empty bytes would sniff as
// an unrecognised type, so a disabled store would silently REJECT every upload
// that had already landed — a configuration mistake presenting as evidence that
// operators are uploading forgeries.
func (NoOp) ReadPrefix(context.Context, string, int) ([]byte, error) {
	return nil, ErrDisabled
}
func (NoOp) Remove(context.Context, ...string) error { return nil }
func (NoOp) Ping(context.Context) error              { return ErrDisabled }
func (NoOp) Enabled() bool                           { return false }

// compile-time check
var _ Proofs = NoOp{}
