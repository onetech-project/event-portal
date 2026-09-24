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
	"maps"
	"slices"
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

	// PresignRead issues a time-limited GET link for one object, made for the
	// address a BROWSER reaches the store at (spec 032 FR-009). The bucket is
	// private: an unsigned GET at the same address is refused.
	//
	// It is the only way any object is ever read by a browser. There is no
	// unsigned address to hand out — `PublicURL` was deleted by spec 032, so that
	// nothing can build one, and the compiler is what proves it. Brand links go
	// through BrandLinks, which signs only brand keys and reuses the result;
	// evidence links are signed per read, for five minutes, and never reused.
	PresignRead(ctx context.Context, key string, ttl time.Duration) (string, error)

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
// Only brand assets need this: their signed links are reused for days (spec 032
// FR-012), so the same address is requested again and again and the browser can
// keep what it downloaded. Their keys end in a fresh UUID, so a replaced logo is
// a new ADDRESS and a long cache lifetime can never serve a stale one. A payment
// proof's link is signed per read and wants no caching at all.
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

// Visibility is how an object may be read, and it is DERIVED FROM THE TYPE, in
// this file, in code.
//
// ─────────────────────────────────────────────────────────────────────────────
// IT IS NOT A COLUMN ON `uploads` AND NOT A FIELD ON `master_upload_type`, AND
// THAT IS A SECURITY DECISION RATHER THAN A STYLE ONE.
//
// No folder is public (spec 032 FR-001): every read is a signed link. What the
// folder still decides is the KIND of link — one reused for days and handed to
// every viewer of an event, or one signed for five minutes for one member of
// staff. The top-level folder of a key decides that, read back by
// VisibilityOfKey. A stored flag would be a second thing claiming to know the
// answer, kept in step by nothing — and the failure mode when the two disagree
// is a payment proof signed for a week and shown to every visitor.
//
// So there is exactly one map, below, and it lives beside the function that
// builds the key from it. A row cannot contradict its own key because a row
// never states a visibility (FR-094).
// ─────────────────────────────────────────────────────────────────────────────
type Visibility int

const (
	// Private objects are evidence. They are readable only through a
	// five-minute signed GET issued per read to a member of staff of the owning
	// event, and such a link is never reused or cached (spec 032 FR-016).
	Private Visibility = iota
	// SharedRead objects are brand assets: public by intent, shown to anyone
	// viewing their event. They are still never readable without a signature —
	// but their signed link is reusable, handed to every viewer for up to the
	// reuse window (spec 032 FR-012), so a browser can keep the image cached.
	SharedRead
)

// typePolicy is the ONE place a type's storage treatment is decided, and the
// only place a type is mapped to its top-level folder (spec 032 FR-025).
//
// Every seeded type must appear here. `PolicyFor` refuses an unknown type rather
// than defaulting, because the safe-looking default — treat it as private — would
// silently break a new brand asset, and the unsafe one would silently hand out a
// new kind of evidence as a shared link. A type added to the master table without
// a decision here fails loudly, which is what the sweep in visibility_test.go
// pins.
//
// The folder names who a file belongs to: a tenant, a visitor, or the event
// itself. `prefix` is the field's historical name; it holds the folder.
var typePolicy = map[Type]struct {
	prefix     string
	visibility Visibility
}{
	TypeTenantProof: {prefix: "tenant", visibility: Private},
	TypeEventBanner: {prefix: "event", visibility: SharedRead},
	TypeEventLogo:   {prefix: "event", visibility: SharedRead},
	// Story proofs are a visitor's screenshots of their own Instagram account.
	// Their own folder rather than tenant/, so the webhook, an audit and a future
	// retention rule can each tell visitor evidence from a merchant's.
	TypeStoryFollowEvent:    {prefix: "visitor", visibility: Private},
	TypeStoryFollowPlatform: {prefix: "visitor", visibility: Private},
	TypeStoryProof:          {prefix: "visitor", visibility: Private},
}

// legacyFolders are the folders spec 032 replaced, READ-ONLY.
//
// Files uploaded before spec 032 still sit under them until the one-time move
// (cmd/objectmove, FR-026) carries each one to its new folder. Until then they
// must be read and signed exactly as before — a logo under brand/ still gets a
// reusable link, a proof under proofs/ still gets a five-minute one. PolicyFor
// never returns one of these, so nothing new is ever written here. Once the move
// reports nothing left in every environment, this map and LegacyFolders go.
var legacyFolders = map[string]Visibility{
	"proofs":  Private,
	"stories": Private,
	"brand":   SharedRead,
}

// ErrUnknownType reports a type with no storage policy.
var ErrUnknownType = errors.New("objectstore: no storage policy for upload type")

// VisibilityOfKey resolves how an object may be read from its KEY.
//
// Keys are built as `<folder>/...`, so the first segment is the folder the
// type was mapped to — the same fact, read back. This exists so a caller holding
// only a key (the link path) reaches the same answer as one holding a type,
// rather than deciding for itself. The folders spec 032 replaced are still
// recognised, read-only (legacyFolders).
//
// An unrecognised folder is Private with an error, never Private silently: a
// key shape this function does not know about is a bug, and treating it as
// private-but-fine would hide it until something needed the object to be shown.
func VisibilityOfKey(key string) (Visibility, error) {
	folder, _, found := strings.Cut(key, "/")
	if !found || folder == "" {
		return Private, fmt.Errorf("%w: key %q has no folder", ErrUnknownType, key)
	}
	for _, p := range typePolicy {
		if p.prefix == folder {
			return p.visibility, nil
		}
	}
	if v, ok := legacyFolders[folder]; ok {
		return v, nil
	}
	return Private, fmt.Errorf("%w: folder %q", ErrUnknownType, folder)
}

// IsBrandKey reports whether a key is a brand asset's: its folder holds
// SharedRead objects, the legacy brand/ included. Only such a key may be signed
// as a reusable brand link (spec 032 FR-006).
func IsBrandKey(key string) bool {
	v, err := VisibilityOfKey(key)
	return err == nil && v == SharedRead
}

// LegacyFolders names the folders spec 032 replaced, sorted. The one-time move
// (cmd/objectmove) reads its work from exactly these — the rows it pages
// through and counts, the files phase B sweeps — so the list lives once, here,
// beside the code that still reads the keys under them.
func LegacyFolders() []string {
	return slices.Sorted(maps.Keys(legacyFolders))
}

// PolicyFor returns a type's top-level folder and visibility. It never returns
// a legacy folder.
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

// ObjectKey builds the server-chosen key for a new upload: KeyFor with a fresh
// random file name.
//
// The trailing UUID is what makes a key unguessable. A brand link is handed to
// every viewer of an event for days, so the address must not be derivable from
// an event id.
func ObjectKey(spec UploadSpec, at time.Time) (string, error) {
	ext, ok := AllowedContentTypes[spec.ContentType]
	if !ok {
		return "", fmt.Errorf("%w: %q", ErrUnsupportedContentType, spec.ContentType)
	}
	return KeyFor(spec.Type, spec.EventID, spec.TenantID, at, uuid.NewString()+"."+ext)
}

// KeyFor is the ONE builder of an object key (spec 032 FR-025):
//
//	tenant/<event>/<tenant>/<YYYY-MM-DD>/<file>   a tenant's payment proof
//	visitor/<event>/<YYYY-MM-DD>/<file>           a visitor's story proof
//	event/<event>/<YYYY-MM-DD>/<file>             an event's banner or logo
//
// New uploads reach it through ObjectKey; the one-time move (cmd/objectmove)
// calls it directly with a file's existing name. Two builders would drift, and a
// moved file would land somewhere a new one never would.
//
// The FOLDER comes from the type — nothing else decides it. The owner comes
// first so one folder holds everything an event or a tenant uploaded, and ONE
// date folder keeps a busy event's folder from holding every file it ever took
// without nesting three levels deep. The date is the UTC date, so a server's
// local zone cannot move a file into tomorrow.
//
// A zero UUID reads like a real owner, so a missing event, or a tenant proof's
// missing tenant, is refused rather than written. A brand asset or a story
// proof belongs to no tenant and carries no tenant segment at all.
func KeyFor(t Type, eventID, tenantID uuid.UUID, at time.Time, fileName string) (string, error) {
	folder, _, err := PolicyFor(t)
	if err != nil {
		return "", err
	}
	if eventID == uuid.Nil {
		return "", fmt.Errorf("objectstore: key for type %d has no event", t)
	}
	if fileName == "" || strings.Contains(fileName, "/") {
		return "", fmt.Errorf("objectstore: file name %q must be one non-empty path segment", fileName)
	}
	date := at.UTC().Format("2006-01-02")
	if t == TypeTenantProof {
		if tenantID == uuid.Nil {
			return "", fmt.Errorf("objectstore: a tenant proof's key has no tenant")
		}
		return fmt.Sprintf("%s/%s/%s/%s/%s", folder, eventID, tenantID, date, fileName), nil
	}
	return fmt.Sprintf("%s/%s/%s/%s", folder, eventID, date, fileName), nil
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
