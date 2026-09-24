package objectstore

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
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
	// client is what this process DIALS the store with: uploads' POST policies,
	// server-side reads, copies and deletes.
	client *minio.Client
	bucket string
	ttl    time.Duration

	// signer makes every signed GET link, and it is aimed at the address a
	// BROWSER reaches the store at, which is not always the one this process
	// dials: under compose the API talks to `objectstore:9000` while the browser
	// must be sent to whatever is published on the host (spec 032 FR-009).
	//
	// A SigV4 query signature covers the Host header, so a link signed for the
	// dial host cannot be rewritten afterwards — the store would reject it. It
	// has to be signed for the browser's host in the first place.
	//
	// It NEVER DIALS. With the region pinned, presigning short-circuits
	// getBucketLocation and is HMAC and nothing else, so a signer aimed at a host
	// this process cannot even resolve is fine — and signing cannot fail because
	// the store is down.
	signer *minio.Client

	// identity names everything signer's links depend on; see Identity.
	identity string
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

	// PublicBase is the origin a BROWSER uses to reach the store, and so the
	// host every signed GET link is made for. Defaults to the dial endpoint,
	// which is right for a single-host deployment and wrong under Docker — see
	// MinIO.signer. A bare origin; one trailing slash is tolerated.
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

	signEndpoint, signTLS := opts.Endpoint, opts.UseTLS
	if base := strings.TrimSuffix(opts.PublicBase, "/"); base != "" {
		u, err := url.Parse(base)
		if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
			return nil, fmt.Errorf("objectstore: public base %q must be an http(s) origin", opts.PublicBase)
		}
		if u.Path != "" || u.RawQuery != "" || u.Fragment != "" {
			return nil, fmt.Errorf("objectstore: public base %q must have no path, query or fragment", opts.PublicBase)
		}
		signEndpoint, signTLS = u.Host, u.Scheme == "https"
	}
	signer, err := minio.New(signEndpoint, &minio.Options{
		Creds:  credentials.NewStaticV4(opts.AccessKey, opts.SecretKey, ""),
		Secure: signTLS,
		Region: opts.Region,
		// Path-style, so a link reads {base}/{bucket}/{key} — the shape the
		// unsigned brand addresses had, and one a single-host store always
		// serves. Auto lookup could pick virtual-host style for some domains.
		BucketLookup: minio.BucketLookupPath,
	})
	if err != nil {
		return nil, fmt.Errorf("objectstore: signer: %w", err)
	}
	return &MinIO{
		client: client, bucket: opts.Bucket, ttl: ttl, signer: signer,
		identity: signerIdentity(signEndpoint, fmt.Sprint(signTLS), opts.Bucket, opts.Region,
			opts.AccessKey, opts.SecretKey),
	}, nil
}

// signerIdentity hashes what a signed link depends on into a short name.
//
// HASHED, because the name ends up in a Redis key, which is plain text. It
// discloses nothing a link does not: every signed link already carries a keyed
// hash of the same secret, and those are handed to every visitor.
func signerIdentity(parts ...string) string {
	h := sha256.New()
	for _, p := range parts {
		h.Write([]byte(p))
		h.Write([]byte{0}) // so ("ab", "c") and ("a", "bc") differ
	}
	return hex.EncodeToString(h.Sum(nil)[:8])
}

// Identity names what every link this store signs depends on — the host and
// scheme it is signed for, the bucket, the region and the credentials — without
// revealing any of them. Instances sharing one configuration share an identity;
// rotating a credential or correcting OBJECTSTORE_PUBLIC_BASE_URL makes a new
// one, which is what retires every link the old configuration signed.
func (m *MinIO) Identity() string { return m.identity }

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

// PresignRead issues a time-limited GET link for one object, signed for the
// browser-facing host (MinIO.signer). It performs no network I/O.
func (m *MinIO) PresignRead(ctx context.Context, key string, ttl time.Duration) (string, error) {
	if ttl <= 0 {
		ttl = 2 * time.Minute
	}
	u, err := m.signer.PresignedGetObject(ctx, m.bucket, key, ttl, url.Values{})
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

// --- The one-time move (spec 032 FR-026) -----------------------------------
//
// Three server-side operations for cmd/objectmove, on the DIAL client — they are
// this process talking to the store, never a link handed to a browser. The Go
// tier runs no store, so they are exercised by the rehearsal against the rig's
// MinIO (quickstart §7), not by a unit test.

// Exists reports whether an object is stored at key. A missing key is (false,
// nil); any other failure is an error, so a store that cannot answer is never
// mistaken for a file that is gone.
func (m *MinIO) Exists(ctx context.Context, key string) (bool, error) {
	_, err := m.client.StatObject(ctx, m.bucket, key, minio.StatObjectOptions{})
	if err == nil {
		return true, nil
	}
	if minio.ToErrorResponse(err).Code == "NoSuchKey" {
		return false, nil
	}
	return false, fmt.Errorf("objectstore: stat %q: %w", key, err)
}

// Copy copies src to dst server-side: the bytes never pass through this process
// and are identical afterwards. With cacheControl empty the source's metadata is
// copied as it is (the S3 COPY directive, minio-go's default). With it set, the
// metadata is REPLACED to carry it — which replaces ALL of it, so the content
// type is restated from the source, exactly as SetCacheControl does.
func (m *MinIO) Copy(ctx context.Context, src, dst, cacheControl string) error {
	from := minio.CopySrcOptions{Bucket: m.bucket, Object: src}
	to := minio.CopyDestOptions{Bucket: m.bucket, Object: dst}
	if cacheControl != "" {
		stat, err := m.client.StatObject(ctx, m.bucket, src, minio.StatObjectOptions{})
		if err != nil {
			return fmt.Errorf("objectstore: stat %q: %w", src, err)
		}
		to.ReplaceMetadata = true
		to.CacheControl = cacheControl
		to.ContentType = stat.ContentType
	}
	if _, err := m.client.CopyObject(ctx, to, from); err != nil {
		return fmt.Errorf("objectstore: copy %q to %q: %w", src, dst, err)
	}
	return nil
}

// ListOlderThan lists every key under prefix last modified before cutoff.
func (m *MinIO) ListOlderThan(ctx context.Context, prefix string, cutoff time.Time) ([]string, error) {
	var keys []string
	for obj := range m.client.ListObjects(ctx, m.bucket, minio.ListObjectsOptions{Prefix: prefix, Recursive: true}) {
		if obj.Err != nil {
			return nil, fmt.Errorf("objectstore: list %q: %w", prefix, obj.Err)
		}
		if obj.LastModified.Before(cutoff) {
			keys = append(keys, obj.Key)
		}
	}
	return keys, nil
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
