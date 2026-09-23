package notification

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"sync"
	"time"

	"github.com/google/uuid"
	"golang.org/x/image/draw"
	"golang.org/x/sync/singleflight"
)

// The event's own brand mark, on the buyer's documents (spec 031 FR-009).
//
// ─────────────────────────────────────────────────────────────────────────────
// EVERY FAILURE IN THIS FILE RETURNS THE PLATFORM MARK (FR-016).
//
// The logo is decoration. A buyer's tickets must never depend on it, so there is
// no path from anything here to a failed delivery — not a missing event, not an
// unreachable store, not bytes that are not an image. The caller gets branding
// either way and the reason is logged.
//
// That guarantee also needed a defect fixed underneath it: see `drawBrandMark`
// in pdf.go, where an unreadable image used to latch an error that failed the
// whole document. FR-016 was not true before FR-016a.
// ─────────────────────────────────────────────────────────────────────────────

// EventLogos is the contract this domain declares for an event's brand mark.
//
// Satisfied in cmd/api, because the `uploads` table belongs to the points domain
// and the objects belong to the store — and Principle II forbids this domain
// importing either. `cmd/api/architecture_test.go` enforces it.
//
// TWO STEPS, NOT ONE, and that is the whole design. A single bytes-returning
// call would pull up to 5MB out of the object store on EVERY send, including the
// overwhelming majority that hit the memo below. `LogoRef` is one indexed row
// read; `LogoBytes` runs only on a miss.
//
// No objectstore types cross this boundary. The key is an opaque string here, so
// the domain gains no storage vocabulary it would then have to keep in step.
type EventLogos interface {
	// LogoRef identifies the event's live logo object.
	//
	// ok=false means the event has no logo. That is ORDINARY and never an error
	// — most events have none, and the documents simply wear the platform mark.
	LogoRef(ctx context.Context, eventID uuid.UUID) (key string, ok bool, err error)

	// LogoBytes returns that object's contents, bounded by the implementation.
	LogoBytes(ctx context.Context, key string) ([]byte, error)
}

// WithEventLogos attaches the lookup. Optional, like every other With…: without
// it every document carries the platform mark, which is the object store's
// soft-dependency rule — a missing feature, never a broken delivery.
func (s *Service) WithEventLogos(l EventLogos) *Service {
	s.logos = l
	return s
}

// ImageFormat is what a brand mark actually is, decided by DECODING it.
//
// Never read from `uploads.content_type`: that column holds the value the CLIENT
// chose when it asked for a credential, which is precisely why the upload-verify
// sweep exists. A caller that trusted it would hand gofpdf a JPEG labelled PNG.
type ImageFormat int

const (
	formatPNG ImageFormat = iota
	formatJPEG
)

// pdfImageType is gofpdf's vocabulary. It accepts "JPG", "JPEG", "PNG" and "GIF"
// case-insensitively and normalises "jpeg" to "jpg"; anything else sets
// `unsupported image type` on the document.
func (f ImageFormat) pdfImageType() string {
	if f == formatJPEG {
		return "JPG"
	}
	return "PNG"
}

// mediaType is what the MIME part declares.
func (f ImageFormat) mediaType() string {
	if f == formatJPEG {
		return "image/jpeg"
	}
	return "image/png"
}

// filename is the inline part's name, and — through go-mail — its Content-ID.
//
// THE EXTENSION IS LOAD-BEARING. go-mail derives the part's Content-Type from
// the filename via `mime.TypeByExtension`, and a name without one becomes
// application/octet-stream, which Outlook declines to render. smtp.go says so.
func (f ImageFormat) filename() string {
	if f == formatJPEG {
		return "event-logo.jpg"
	}
	return "event-logo.png"
}

// formatOf maps the decoder's own name for what it read.
func formatOf(name string) (ImageFormat, bool) {
	switch name {
	case "png":
		return formatPNG, true
	case "jpeg":
		return formatJPEG, true
	default:
		return 0, false
	}
}

// The derived mark's bounds, in pixels.
//
// ONE image serves both destinations, measured rather than guessed:
//
//   - the e-ticket draws it 14.0mm tall (`bandHeight` 21.0 less 2×`logoBandInset`
//     3.5), which is 165px at 300 DPI and 331px at 600;
//   - the email shows it 108 CSS px wide, which is 432px at a 4× device pixel
//     ratio.
//
// 512×256 clears both with headroom and caps the decoded buffer at 512KB. A
// second variant per destination was considered and rejected: there is no
// resolution gap between them to justify one.
const (
	maxLogoWidth  = 512
	maxLogoHeight = 256
)

// maxLogoPixels bounds the DECODE, which the file-size ceiling does not.
//
// `objectstore.MaxProofBytes` bounds the FILE at 5MB. It says nothing about
// pixels: Go's PNG decoder allocates width*height*4 from the IHDR before reading
// a single pixel, and zlib's ~1032:1 ceiling means a 5MB PNG of uniform colour
// implies ~1.29 gigapixels — about 5.2GB decoded, from a file that passed every
// check that existed before this constant.
//
// 16MP caps that buffer at 64MB, which is a defensible single allocation in an
// API process. It is also above a 12MP phone photograph, so an organiser who
// photographs their signage still gets branding rather than a refusal.
const maxLogoPixels = 16_000_000

// derivedLogo is one resolved mark, or the reason there is none.
type derivedLogo struct {
	content []byte
	format  ImageFormat
	// ok false is a NEGATIVE result, cached as deliberately as a positive one.
	// Without it an event whose logo is undecodable costs a 5MB fetch and a
	// failed decode on every single email.
	ok bool
}

// logoMemo holds derived marks, keyed by OBJECT KEY.
//
// Keys are unique per upload — `objectstore.ObjectKey` ends in a fresh UUID — so
// a replaced logo is a different address and there is NOTHING TO INVALIDATE.
// What is needed is a bound, so a long-lived process serving many events does
// not accumulate for ever.
//
// A mutex-guarded map with idle eviction, following pkg/httpx/cooldown.go and
// internal/auth/lockout.go. Not Redis: Principle VII's cacheable surfaces are
// closed and enumerated, and nothing here is one — this holds no datum that does
// not exist in the object store, and losing all of it costs one fetch.
type logoMemo struct {
	mu      sync.Mutex
	entries map[string]*memoEntry
	// group collapses concurrent misses for the same key, so a cold process
	// under load performs one fetch per logo rather than one per email. The same
	// thing pkg/cache/through.go does for the database.
	group singleflight.Group
}

type memoEntry struct {
	logo     derivedLogo
	lastUsed time.Time
}

const (
	// maxMemoEntries bounds the map. Entries are 7-15KB, so a few hundred is
	// single-digit megabytes.
	maxMemoEntries = 256
	// memoIdleTTL evicts a logo nothing has asked for. An event finishes and its
	// mark stops being wanted; nothing else would ever remove it.
	memoIdleTTL = 6 * time.Hour
)

func newLogoMemo() *logoMemo {
	return &logoMemo{entries: make(map[string]*memoEntry)}
}

// get returns a remembered mark. Misses are the caller's to fill.
func (m *logoMemo) get(key string) (derivedLogo, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	entry, ok := m.entries[key]
	if !ok {
		return derivedLogo{}, false
	}
	entry.lastUsed = time.Now()
	return entry.logo, true
}

// put remembers a mark, evicting first so the map cannot outgrow its bound.
func (m *logoMemo) put(key string, logo derivedLogo) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.evictLocked(time.Now())
	m.entries[key] = &memoEntry{logo: logo, lastUsed: time.Now()}
}

// evictLocked drops idle entries, then the oldest-touched until the map fits.
func (m *logoMemo) evictLocked(now time.Time) {
	for key, entry := range m.entries {
		if now.Sub(entry.lastUsed) > memoIdleTTL {
			delete(m.entries, key)
		}
	}
	for len(m.entries) >= maxMemoEntries {
		var oldestKey string
		var oldest time.Time
		for key, entry := range m.entries {
			if oldestKey == "" || entry.lastUsed.Before(oldest) {
				oldestKey, oldest = key, entry.lastUsed
			}
		}
		if oldestKey == "" {
			return
		}
		delete(m.entries, oldestKey)
	}
}

// brandFor returns the platform branding with this order's event logo layered on.
//
// Called ONCE per send, before both the email body and the PDF, so the two can
// never disagree about the mark — the same reason buildReceipt and buildTickets
// were centralised in the first place.
//
// Every failure returns s.brand unchanged (FR-016).
func (s *Service) brandFor(ctx context.Context, order OrderDelivery) Branding {
	logo, ok := s.eventLogo(ctx, order.Event.ID)
	if !ok {
		return s.brand
	}
	brand := s.brand
	brand.Logo = logo.content
	brand.LogoFormat = logo.format
	return brand
}

// eventLogo resolves one event's derived mark, through the memo.
func (s *Service) eventLogo(ctx context.Context, eventID uuid.UUID) (derivedLogo, bool) {
	if s.logos == nil || eventID == uuid.Nil {
		return derivedLogo{}, false
	}

	key, ok, err := s.logos.LogoRef(ctx, eventID)
	if err != nil {
		// NOT memoised: this failure is about the lookup, not about the logo,
		// and remembering it would keep an event unbranded long after the
		// database recovered. The object-level failures below are different —
		// those are facts about bytes that will not change.
		s.log.WarnContext(ctx, "event logo reference could not be read",
			"event_id", eventID.String(), "error", err.Error())
		return derivedLogo{}, false
	}
	if !ok {
		return derivedLogo{}, false
	}

	if logo, hit := s.logoMemo.get(key); hit {
		return logo, logo.ok
	}

	// One fetch per key per process, however many sends arrive at once.
	result, _, _ := s.logoMemo.group.Do(key, func() (any, error) {
		logo, durable := s.deriveLogo(ctx, key)
		// ═════════════════════════════════════════════════════════════════════
		// A CANCELLED REQUEST IS NOT A FACT ABOUT THE BYTES.
		//
		// singleflight runs this closure with the FIRST caller's context, and
		// shares whatever it returns with everyone waiting. So if that one send
		// is cancelled — the process is shutting down, the caller gave up —
		// memoising its failure would mark the logo unusable for SIX HOURS, for
		// every later send, on the strength of something that was never about
		// the logo at all.
		//
		// The same distinction LogoRef above draws: an undecodable image is a
		// permanent fact worth remembering, a timeout is not.
		// ═════════════════════════════════════════════════════════════════════
		if durable {
			s.logoMemo.put(key, logo)
		}
		return logo, nil
	})
	logo, _ := result.(derivedLogo)
	return logo, logo.ok
}

// deriveLogo fetches an object and reduces it to something both documents can
// embed. It never returns an error: an unusable logo is a logo the caller does
// not get, which is the platform mark.
//
// `durable` reports whether the answer is worth REMEMBERING. Bytes that are not
// an image will never become one, so that verdict is permanent; a context that
// was cancelled says nothing about the object and must not be cached.
func (s *Service) deriveLogo(ctx context.Context, key string) (logo derivedLogo, durable bool) {
	content, err := s.logos.LogoBytes(ctx, key)
	if err != nil {
		s.log.WarnContext(ctx, "event logo could not be read from the store",
			"object_key", key, "error", err.Error())
		// A store that was briefly unreachable is not evidence about the file —
		// the same rule the upload-verify sweep states when it leaves an
		// unreadable object PENDING rather than rejecting it.
		return derivedLogo{}, ctx.Err() == nil && !errors.Is(err, context.Canceled) &&
			!errors.Is(err, context.DeadlineExceeded)
	}

	derived, err := deriveBrandImage(content)
	if err != nil {
		s.log.WarnContext(ctx, "event logo is not a usable image",
			"object_key", key, "error", err.Error())
		// Permanent: these bytes will not become an image on a later attempt.
		return derivedLogo{}, true
	}
	return derived, true
}

// deriveBrandImage bounds, decodes and downscales one stored mark.
//
// Pure, so it is testable without a store. Returns an error rather than a
// fallback because its ONLY caller turns that into the platform mark — keeping
// the reason available is what makes the log line worth reading.
func deriveBrandImage(content []byte) (derivedLogo, error) {
	// ═════════════════════════════════════════════════════════════════════════
	// THE HEADER IS READ BEFORE ANYTHING IS ALLOCATED (FR-014).
	//
	// DecodeConfig reads dimensions out of the header — PNG answers from the
	// 25-byte IHDR, JPEG once the stream reaches SOF0 — and allocates a few
	// kilobytes. A full Decode of the same 3000x2000 image allocates ~24MB, and
	// of a decompression bomb, gigabytes. Refusing here is what makes the file
	// ceiling meaningful at all.
	//
	// Only PNG and JPEG are registered (see the imports). A GIF therefore fails
	// as image.ErrFormat and lands in the fallback BY CONSTRUCTION rather than
	// by an added check — which matches objectstore.AllowedContentTypes.
	// ═════════════════════════════════════════════════════════════════════════
	cfg, name, err := image.DecodeConfig(bytes.NewReader(content))
	if err != nil {
		return derivedLogo{}, fmt.Errorf("decode brand image header: %w", err)
	}
	if cfg.Width <= 0 || cfg.Height <= 0 {
		return derivedLogo{}, fmt.Errorf("brand image has no area: %dx%d", cfg.Width, cfg.Height)
	}
	if int64(cfg.Width)*int64(cfg.Height) > maxLogoPixels {
		return derivedLogo{}, fmt.Errorf(
			"brand image is %dx%d, over the %d pixel bound", cfg.Width, cfg.Height, maxLogoPixels)
	}

	format, ok := formatOf(name)
	if !ok {
		return derivedLogo{}, fmt.Errorf("brand image format %q is not embeddable", name)
	}

	// ALREADY SMALL ENOUGH: embed the stored bytes verbatim (FR-013).
	//
	// Re-encoding would be lossy for nothing, and the overwhelmingly common case
	// — an organiser's 20-80KB mark — pays only this bounds check.
	if cfg.Width <= maxLogoWidth && cfg.Height <= maxLogoHeight {
		return derivedLogo{content: content, format: format, ok: true}, nil
	}

	src, _, err := image.Decode(bytes.NewReader(content))
	if err != nil {
		return derivedLogo{}, fmt.Errorf("decode brand image: %w", err)
	}

	out, err := encode(scale(src), format)
	if err != nil {
		return derivedLogo{}, err
	}
	return derivedLogo{content: out, format: format, ok: true}, nil
}

// scale fits an image inside the bounds, preserving its aspect ratio.
//
// NEVER UPSCALES. A mark smaller than the bounds is returned untouched, so a
// modest logo is not blown up into a blurry one.
func scale(src image.Image) image.Image {
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()

	ratio := 1.0
	if fw := float64(maxLogoWidth) / float64(w); fw < ratio {
		ratio = fw
	}
	if fh := float64(maxLogoHeight) / float64(h); fh < ratio {
		ratio = fh
	}
	if ratio >= 1 {
		return src
	}

	dw, dh := max(1, int(float64(w)*ratio)), max(1, int(float64(h)*ratio))

	// ═════════════════════════════════════════════════════════════════════════
	// NRGBA, NOT RGBA, AND THAT IS ABOUT COLOUR RATHER THAN TASTE.
	//
	// image.RGBA stores PREMULTIPLIED alpha at 8 bits, which is lossy exactly
	// where a logo is most delicate — its soft edge:
	//
	//   {200 120 40 a=3} → premultiplied {2 1 0 3} → back as {170 85 0 a=3}
	//
	// NRGBA never round-trips through that, and it is also what png.Decode
	// already returns for an RGBA PNG, so the common path does no conversion.
	// It satisfies draw.RGBA64Image, so the scaler still takes a fast path.
	// ═════════════════════════════════════════════════════════════════════════
	dst := image.NewNRGBA(image.Rect(0, 0, dw, dh))

	// CatmullRom: the slowest and best of x/image's kernels. Affordable because
	// the memo means this runs at most once per logo per process.
	draw.CatmullRom.Scale(dst, dst.Bounds(), src, b, draw.Src, nil)
	return dst
}

// encode writes the scaled image back in the format it arrived as (FR-011).
//
// PNG stays PNG and JPEG stays JPEG. Normalising to PNG would inflate a
// photographic source several times over; normalising to JPEG would flatten a
// transparent mark onto whatever the encoder chose, which on the email's dark
// band is a white rectangle behind an organiser's logo.
//
// png.Encode picks its own colour type — it writes no alpha channel for an image
// that is opaque — so an opaque mark gets smaller with no setting required.
func encode(img image.Image, format ImageFormat) ([]byte, error) {
	var buf bytes.Buffer
	if format == formatJPEG {
		if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 85}); err != nil {
			return nil, fmt.Errorf("encode brand image as jpeg: %w", err)
		}
		return buf.Bytes(), nil
	}
	enc := png.Encoder{CompressionLevel: png.BestCompression}
	if err := enc.Encode(&buf, img); err != nil {
		return nil, fmt.Errorf("encode brand image as png: %w", err)
	}
	return buf.Bytes(), nil
}
