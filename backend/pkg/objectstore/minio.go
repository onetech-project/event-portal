package objectstore

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/url"
	"strings"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

// MinIO is the S3-compatible implementation of Proofs.
type MinIO struct {
	client *minio.Client
	bucket string
	ttl    time.Duration

	// publicBase is the scheme+host a BROWSER uses to reach the store, which is
	// not always the endpoint this process dials: in Docker the API talks to
	// `minio:9000` on the compose network while the browser must be sent to
	// whatever is published on the host. Composing a public URL from the dial
	// endpoint would emit addresses that work from inside the container and
	// nowhere else — a bug that passes every backend test.
	publicBase string
}

// Options configures the store. Region is required — see New.
type Options struct {
	Endpoint  string
	AccessKey string
	SecretKey string
	Bucket    string
	Region    string
	UseTLS    bool

	// UploadTTL is how long a minted credential stays usable. Short on purpose:
	// it is handed to one browser for one upload happening now.
	UploadTTL time.Duration

	// PublicBase is the scheme+host a BROWSER uses to reach the store. Defaults
	// to the dial endpoint, which is right for a single-host deployment and
	// wrong under Docker — see MinIO.publicBase.
	PublicBase string
}

// New builds a store.
//
// # Region is load-bearing and must never be empty
//
// PresignedPostPolicy calls getBucketLocation, which short-circuits on a
// non-empty region and otherwise issues a live `GET ?location` against the
// store. With the region set, minting a credential is pure HMAC over a JSON
// document — ZERO network — and that is what makes it structurally impossible
// for a handler to dial the store between BEGIN and COMMIT.
//
// Leave it empty and nothing fails loudly: minting still works, it just quietly
// starts making a network call, and a transaction-safety guarantee turns into a
// latency spike nobody can trace. That is why this refuses rather than
// defaulting.
func New(opts Options) (*MinIO, error) {
	if opts.Region == "" {
		return nil, fmt.Errorf("objectstore: region must be set; " +
			"an empty region makes PresignedPostPolicy issue a live GET ?location, " +
			"which would put a network call inside the caller's transaction")
	}
	if opts.Bucket == "" {
		return nil, fmt.Errorf("objectstore: bucket must be set")
	}

	client, err := minio.New(opts.Endpoint, &minio.Options{
		Creds:  credentials.NewStaticV4(opts.AccessKey, opts.SecretKey, ""),
		Secure: opts.UseTLS,
		Region: opts.Region,
	})
	if err != nil {
		return nil, fmt.Errorf("objectstore: %w", err)
	}

	ttl := opts.UploadTTL
	if ttl <= 0 {
		ttl = 10 * time.Minute
	}
	base := strings.TrimSuffix(opts.PublicBase, "/")
	if base == "" {
		scheme := "http"
		if opts.UseTLS {
			scheme = "https"
		}
		base = scheme + "://" + opts.Endpoint
	}
	return &MinIO{client: client, bucket: opts.Bucket, ttl: ttl, publicBase: base}, nil
}

func (m *MinIO) Enabled() bool { return true }

// MintUpload issues a POST policy pinning key, content type and a size RANGE.
//
// A presigned POST policy is used rather than a presigned PUT because
// `content-length-range` is the only S3 primitive that expresses a MAXIMUM.
// Measured against MinIO: a presigned PUT accepts a 40 MB body with no content
// type at all, and PresignHeader with Content-Length pins an exact size rather
// than a ceiling. Exactly one candidate constrains all three things at once.
//
// The lower bound of 1 byte is not padding: a zero-byte upload would otherwise
// satisfy the policy and produce an empty "proof".
func (m *MinIO) MintUpload(_ context.Context, spec UploadSpec) (UploadCredential, error) {
	if _, ok := AllowedContentTypes[spec.ContentType]; !ok {
		return UploadCredential{}, fmt.Errorf("%w: %q", ErrUnsupportedContentType, spec.ContentType)
	}

	now := time.Now()
	key, err := ObjectKey(spec, now)
	if err != nil {
		return UploadCredential{}, err
	}

	policy := minio.NewPostPolicy()
	if err := policy.SetBucket(m.bucket); err != nil {
		return UploadCredential{}, fmt.Errorf("objectstore: set bucket: %w", err)
	}
	// SetKey, not SetKeyStartsWith. A prefix policy would let the holder choose
	// the rest of the path, and one tenant could then write into another's.
	if err := policy.SetKey(key); err != nil {
		return UploadCredential{}, fmt.Errorf("objectstore: set key: %w", err)
	}
	// Equality, not SetContentTypeStartsWith("image/") — see AllowedContentTypes.
	if err := policy.SetContentType(spec.ContentType); err != nil {
		return UploadCredential{}, fmt.Errorf("objectstore: set content type: %w", err)
	}
	if err := policy.SetContentLengthRange(1, MaxProofBytes); err != nil {
		return UploadCredential{}, fmt.Errorf("objectstore: set size range: %w", err)
	}
	expiresAt := now.Add(m.ttl)
	if err := policy.SetExpires(expiresAt); err != nil {
		return UploadCredential{}, fmt.Errorf("objectstore: set expiry: %w", err)
	}

	target, fields, err := m.client.PresignedPostPolicy(context.Background(), policy)
	if err != nil {
		return UploadCredential{}, fmt.Errorf("objectstore: mint upload: %w", err)
	}

	return UploadCredential{
		Key:       key,
		URL:       target.String(),
		Fields:    fields,
		ExpiresAt: expiresAt,
	}, nil
}

// PresignRead issues a short-lived view URL for a member of staff.
func (m *MinIO) PresignRead(ctx context.Context, key string, ttl time.Duration) (string, error) {
	if ttl <= 0 {
		ttl = 2 * time.Minute
	}
	u, err := m.client.PresignedGetObject(ctx, m.bucket, key, ttl, url.Values{})
	if err != nil {
		return "", fmt.Errorf("objectstore: presign read: %w", err)
	}
	return u.String(), nil
}

// ReadPrefix fetches the first n bytes of an object with a ranged GET.
//
// A RANGE, not a full read. `GetObject` is lazy — it opens a stream and the
// request is shaped by what is read — so without the explicit range a 5 MB
// proof could be pulled across the network to look at eight bytes of it. The
// header makes the store send only what is needed.
//
// `io.ReadFull` rather than a single Read: a Read may legally return fewer
// bytes than asked for without being at the end, and a short read here would
// sniff as an unrecognised type and reject a perfectly good photograph.
// ErrUnexpectedEOF is not an error to us — an object shorter than n bytes is a
// real answer, and a short prefix simply fails to match any signature.
func (m *MinIO) ReadPrefix(ctx context.Context, key string, n int) ([]byte, error) {
	opts := minio.GetObjectOptions{}
	if err := opts.SetRange(0, int64(n-1)); err != nil {
		return nil, fmt.Errorf("objectstore: set range: %w", err)
	}
	object, err := m.client.GetObject(ctx, m.bucket, key, opts)
	if err != nil {
		return nil, fmt.Errorf("objectstore: read prefix: %w", err)
	}
	defer func() { _ = object.Close() }()

	buf := make([]byte, n)
	read, err := io.ReadFull(object, buf)
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) && !errors.Is(err, io.EOF) {
		return nil, fmt.Errorf("objectstore: read prefix: %w", err)
	}
	return buf[:read], nil
}

// Remove deletes objects, tolerating keys that were never uploaded.
// PublicURL addresses an object under a public-read prefix.
//
// It resolves the prefix from the KEY rather than trusting the caller, so a
// proof key cannot be handed out as a link no matter who asks. Path-style
// (`base/bucket/key`) because that is what MinIO serves by default; a
// virtual-host deployment would need the bucket in the host instead.
func (m *MinIO) PublicURL(key string) (string, bool) {
	visibility, err := VisibilityOfKey(key)
	if err != nil || visibility != PublicRead {
		return "", false
	}
	return m.publicBase + "/" + m.bucket + "/" + key, true
}

func (m *MinIO) Remove(ctx context.Context, keys ...string) error {
	for _, key := range keys {
		if err := m.client.RemoveObject(ctx, m.bucket, key, minio.RemoveObjectOptions{}); err != nil {
			return fmt.Errorf("objectstore: remove %q: %w", key, err)
		}
	}
	return nil
}

// SetCacheControl rewrites an object's metadata in place, leaving its BYTES
// untouched (spec 031 FR-008b).
//
// A server-side copy onto the same key with ReplaceMetadata. The content is
// copied by the store and never travels through this process, so this is not a
// download — and the object's bytes are identical afterwards, which
// `admin-event.spec.ts` depends on when it asserts an uploaded logo is stored
// "byte for byte what was chosen".
//
// The content type must be restated: ReplaceMetadata replaces ALL of it, so
// omitting the type would leave a PNG served as application/octet-stream.
func (m *MinIO) SetCacheControl(ctx context.Context, key, value string) error {
	stat, err := m.client.StatObject(ctx, m.bucket, key, minio.StatObjectOptions{})
	if err != nil {
		return fmt.Errorf("objectstore: stat %q: %w", key, err)
	}

	src := minio.CopySrcOptions{Bucket: m.bucket, Object: key}
	dst := minio.CopyDestOptions{
		Bucket:          m.bucket,
		Object:          key,
		ReplaceMetadata: true,
		CacheControl:    value,
		ContentType:     stat.ContentType,
	}
	if _, err := m.client.CopyObject(ctx, dst, src); err != nil {
		return fmt.Errorf("objectstore: set cache-control on %q: %w", key, err)
	}
	return nil
}

// Ping reports reachability by asking whether the bucket exists — the cheapest
// call that proves both the endpoint and the credentials work.
func (m *MinIO) Ping(ctx context.Context) error {
	if _, err := m.client.BucketExists(ctx, m.bucket); err != nil {
		return fmt.Errorf("objectstore: ping: %w", err)
	}
	return nil
}

// compile-time check
var _ Proofs = (*MinIO)(nil)
