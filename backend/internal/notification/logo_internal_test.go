package notification

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"sync"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/logger"
)

/*
	═══════════════════════════════════════════════════════════════════════════
	THE EVENT'S MARK, REDUCED TO SOMETHING BOTH DOCUMENTS CAN EMBED (spec 031).

	An INTERNAL test: `deriveBrandImage` is pure and unexported, and it is where
	every decision in FR-011, FR-013 and FR-014 actually lives.

	The property running through all of it: NOTHING HERE MAY COST A BUYER THEIR
	TICKETS. Every refusal below must produce "no logo", never an error that
	reaches a delivery.
	═══════════════════════════════════════════════════════════════════════════
*/

func testLogger() *logger.Logger {
	return logger.NewWithWriter(&bytes.Buffer{}, logger.LevelError)
}

// pngOf builds a PNG of the given size. `alpha` sets the corner pixel's opacity,
// so a test can follow transparency through a rescale.
func pngOf(t *testing.T, w, h int, alpha uint8) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			img.SetNRGBA(x, y, color.NRGBA{R: 200, G: 120, B: 40, A: alpha})
		}
	}
	var buf bytes.Buffer
	require.NoError(t, png.Encode(&buf, img))
	return buf.Bytes()
}

func jpegOf(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	var buf bytes.Buffer
	require.NoError(t, jpeg.Encode(&buf, img, nil))
	return buf.Bytes()
}

// pngHeaderClaiming builds a PNG signature and IHDR announcing the given size,
// with a correct CRC and NO pixel data at all.
//
// That absence is the point: this is what a decompression bomb looks like to
// `DecodeConfig`, and a guard that refused it only after decoding would have
// allocated width*height*4 bytes to find out.
func pngHeaderClaiming(w, h uint32) []byte {
	ihdr := make([]byte, 0, 17)
	ihdr = append(ihdr, []byte("IHDR")...)
	ihdr = binary.BigEndian.AppendUint32(ihdr, w)
	ihdr = binary.BigEndian.AppendUint32(ihdr, h)
	ihdr = append(ihdr, 8, 6, 0, 0, 0) // 8-bit, truecolour+alpha, no interlace

	out := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
	out = binary.BigEndian.AppendUint32(out, 13)
	out = append(out, ihdr...)
	return binary.BigEndian.AppendUint32(out, crc32.ChecksumIEEE(ihdr))
}

func TestDeriveBrandImageScalesAnOversizedPNGAndKeepsItAPNG(t *testing.T) {
	got, err := deriveBrandImage(pngOf(t, 2000, 1200, 255))

	require.NoError(t, err)
	assert.Equal(t, formatPNG, got.format)
	assert.True(t, got.ok)

	cfg, name, err := image.DecodeConfig(bytes.NewReader(got.content))
	require.NoError(t, err)
	assert.Equal(t, "png", name, "a PNG must not become a JPEG (FR-011)")
	assert.LessOrEqual(t, cfg.Width, maxLogoWidth)
	assert.LessOrEqual(t, cfg.Height, maxLogoHeight)
	// The aspect ratio survives: 2000x1200 is 5:3, and the height is what binds.
	assert.Equal(t, 426, cfg.Width)
	assert.Equal(t, 256, cfg.Height)
}

// Transparency is PRESERVED, not composited. The email band is dark and the spec
// accepts that a logo authored for white will read poorly there — what it does
// not accept is the renderer silently deciding a background.
func TestDeriveBrandImageKeepsTransparency(t *testing.T) {
	got, err := deriveBrandImage(pngOf(t, 2000, 1200, 40))
	require.NoError(t, err)

	img, err := png.Decode(bytes.NewReader(got.content))
	require.NoError(t, err)

	_, _, _, a := img.At(img.Bounds().Dx()/2, img.Bounds().Dy()/2).RGBA()
	assert.Less(t, a, uint32(0xffff), "the mark must not be flattened onto a background")
	assert.Greater(t, a, uint32(0), "nor erased")
}

func TestDeriveBrandImageScalesAnOversizedJPEGAndKeepsItAJPEG(t *testing.T) {
	got, err := deriveBrandImage(jpegOf(t, 2000, 1200))

	require.NoError(t, err)
	assert.Equal(t, formatJPEG, got.format)

	_, name, err := image.DecodeConfig(bytes.NewReader(got.content))
	require.NoError(t, err)
	assert.Equal(t, "jpeg", name, "a JPEG must not become a PNG (FR-011)")
}

// FR-013. The common case — an organiser's 20-80KB mark — pays a bounds check
// and nothing else. Re-encoding it would be lossy for no benefit.
func TestDeriveBrandImageLeavesAnInBoundsImageByteForByte(t *testing.T) {
	original := pngOf(t, 300, 150, 255)

	got, err := deriveBrandImage(original)

	require.NoError(t, err)
	assert.Equal(t, original, got.content, "an in-bounds mark must not be re-encoded")
}

// FR-014, and the one that matters most: this refuses from the HEADER. The input
// carries no pixel data at all, so a guard that decoded first would have tried
// to allocate 20000*20000*4 — 1.6GB — before it could object.
func TestDeriveBrandImageRefusesADecompressionBombWithoutDecodingIt(t *testing.T) {
	_, err := deriveBrandImage(pngHeaderClaiming(20000, 20000))

	require.Error(t, err)
	assert.Contains(t, err.Error(), "pixel bound")
}

func TestDeriveBrandImageAcceptsAnImageAtTheBound(t *testing.T) {
	// 4000x4000 is exactly 16MP — the bound is inclusive, so this is admitted.
	_, err := deriveBrandImage(pngHeaderClaiming(4000, 4000))

	// It fails on the missing pixel data, NOT on the bound: proof the header
	// check passed and the refusal came from somewhere honest.
	require.Error(t, err)
	assert.NotContains(t, err.Error(), "pixel bound")
}

func TestDeriveBrandImageRefusesBytesThatAreNotAnImage(t *testing.T) {
	_, err := deriveBrandImage([]byte("PK\x03\x04 this is a zip named .png"))

	require.Error(t, err)
	assert.ErrorIs(t, err, image.ErrFormat)
}

// GIF is not registered, deliberately, so it fails as ErrFormat by construction
// rather than by an added check — matching objectstore.AllowedContentTypes,
// which admits only JPEG and PNG.
func TestDeriveBrandImageRefusesAGIF(t *testing.T) {
	_, err := deriveBrandImage([]byte("GIF89a\x01\x00\x01\x00\x00\x00\x00"))

	require.Error(t, err)
}

// --- the port, the memo, and the guarantee that none of it can fail a send ---

type fakeLogos struct {
	mu       sync.Mutex
	key      string
	content  []byte
	refErr   error
	bytesErr error
	refCalls int
	getCalls int
}

func (f *fakeLogos) LogoRef(context.Context, uuid.UUID) (string, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.refCalls++
	if f.refErr != nil {
		return "", false, f.refErr
	}
	if f.key == "" {
		return "", false, nil
	}
	return f.key, true, nil
}

func (f *fakeLogos) LogoBytes(context.Context, string) ([]byte, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.getCalls++
	if f.bytesErr != nil {
		return nil, f.bytesErr
	}
	return f.content, nil
}

func logoService(l EventLogos) *Service {
	svc := NewService(nil, nil, nil, Branding{SiteName: "MANJO"}, testLogger())
	if l == nil {
		return svc
	}
	return svc.WithEventLogos(l)
}

func orderFor(eventID uuid.UUID) OrderDelivery {
	return OrderDelivery{Event: DeliveryEvent{ID: eventID, Name: "MANJO 2026"}}
}

func TestBrandForCarriesTheEventsMark(t *testing.T) {
	logos := &fakeLogos{key: "brand/ev.png", content: pngOf(t, 300, 150, 255)}
	svc := logoService(logos)

	brand := svc.brandFor(context.Background(), orderFor(uuid.New()))

	assert.Equal(t, logos.content, brand.Logo)
	assert.Equal(t, formatPNG, brand.LogoFormat)
}

// FR-015. The key is unique per upload, so a hit needs no invalidation — what it
// needs is to actually happen. Without this, every email refetches the object.
func TestBrandForFetchesAnObjectOnlyOncePerProcess(t *testing.T) {
	logos := &fakeLogos{key: "brand/ev.png", content: pngOf(t, 300, 150, 255)}
	svc := logoService(logos)
	order := orderFor(uuid.New())

	for range 5 {
		require.NotEmpty(t, svc.brandFor(context.Background(), order).Logo)
	}

	assert.Equal(t, 1, logos.getCalls, "the derived mark must be remembered by object key")
}

// A NEGATIVE result is remembered too. Without it, an event whose logo is
// undecodable costs a 5MB fetch and a failed decode on every single email — the
// difference between FR-016 being cheap and being an outage in slow motion.
func TestBrandForRemembersThatAMarkIsUnusable(t *testing.T) {
	logos := &fakeLogos{key: "brand/ev.png", content: []byte("not an image")}
	svc := logoService(logos)
	order := orderFor(uuid.New())

	for range 5 {
		assert.Empty(t, svc.brandFor(context.Background(), order).Logo)
	}

	assert.Equal(t, 1, logos.getCalls, "a failed derivation must not be retried per send")
}

// Concurrent sends for the same event must not each fetch. singleflight is what
// makes a cold process under load perform one fetch per logo.
func TestBrandForCollapsesConcurrentMisses(t *testing.T) {
	logos := &fakeLogos{key: "brand/ev.png", content: pngOf(t, 2000, 1200, 255)}
	svc := logoService(logos)
	order := orderFor(uuid.New())

	var wg sync.WaitGroup
	for range 16 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			svc.brandFor(context.Background(), order)
		}()
	}
	wg.Wait()

	assert.Equal(t, 1, logos.getCalls)
}

/*
	FR-016: EVERY failure returns the platform branding unchanged.

	Table-driven because the property is the same for all of them and the point
	is exhaustiveness — any new failure mode belongs in this list.
*/
func TestBrandForFallsBackToThePlatformMarkOnEveryFailure(t *testing.T) {
	cases := map[string]*fakeLogos{
		"the uploads row cannot be read": {refErr: errors.New("database down")},
		"the event has no logo":          {},
		"the object cannot be read":      {key: "brand/ev.png", bytesErr: errors.New("store down")},
		"the bytes are not an image":     {key: "brand/ev.png", content: []byte("nope")},
		"the image is a bomb":            {key: "brand/ev.png", content: pngHeaderClaiming(20000, 20000)},
	}

	for name, logos := range cases {
		t.Run(name, func(t *testing.T) {
			svc := logoService(logos)

			brand := svc.brandFor(context.Background(), orderFor(uuid.New()))

			assert.Empty(t, brand.Logo, "the platform mark is what a failure produces")
			assert.Equal(t, "MANJO", brand.SiteName, "the rest of the branding is untouched")
		})
	}
}

// Two shapes of "not configured": no port wired at all, and an order whose event
// could not be resolved. Neither is an error.
func TestBrandForIsThePlatformMarkWhenThereIsNothingToResolve(t *testing.T) {
	assert.Empty(t, logoService(nil).
		brandFor(context.Background(), orderFor(uuid.New())).Logo)

	logos := &fakeLogos{key: "brand/ev.png", content: pngOf(t, 300, 150, 255)}
	assert.Empty(t, logoService(logos).
		brandFor(context.Background(), orderFor(uuid.Nil)).Logo)
	assert.Zero(t, logos.refCalls, "an unresolved event must not reach the table at all")
}

// A lookup failure is NOT memoised: it is about the database, not about the
// logo, and remembering it would keep an event unbranded long after recovery.
func TestBrandForRetriesAfterALookupFailure(t *testing.T) {
	logos := &fakeLogos{refErr: errors.New("database down")}
	svc := logoService(logos)
	order := orderFor(uuid.New())

	svc.brandFor(context.Background(), order)
	logos.refErr = nil
	logos.key, logos.content = "brand/ev.png", pngOf(t, 300, 150, 255)

	assert.NotEmpty(t, svc.brandFor(context.Background(), order).Logo,
		"a recovered database must produce the mark on the next send")
}

// A CANCELLED CONTEXT MUST NOT POISON THE MEMO.
//
// singleflight hands the first caller's context to the shared work, so a send
// that is abandoned mid-fetch decides the answer for everyone waiting. Caching
// that would mark a perfectly good logo unusable for six hours on the strength
// of something that was never about the logo — the same distinction LogoRef
// draws between a database that is down and bytes that are not an image.
func TestBrandForDoesNotRememberACancelledFetch(t *testing.T) {
	logos := &fakeLogos{key: "brand/ev.png", bytesErr: context.Canceled}
	svc := logoService(logos)
	order := orderFor(uuid.New())

	assert.Empty(t, svc.brandFor(context.Background(), order).Logo)

	// The store recovers. A memoised cancellation would keep the event unbranded
	// regardless; a correct one lets the very next send carry the mark.
	logos.bytesErr = nil
	logos.content = pngOf(t, 300, 150, 255)

	assert.NotEmpty(t, svc.brandFor(context.Background(), order).Logo,
		"a cancellation must not be remembered as a verdict on the image")
	assert.Equal(t, 2, logos.getCalls)
}

// An UNDECODABLE image, by contrast, IS remembered — it will never decode on a
// later attempt, and retrying it would cost a 5MB fetch per email forever.
func TestBrandForRemembersAPermanentlyBadImage(t *testing.T) {
	logos := &fakeLogos{key: "brand/ev.png", content: []byte("not an image")}
	svc := logoService(logos)
	order := orderFor(uuid.New())

	svc.brandFor(context.Background(), order)
	svc.brandFor(context.Background(), order)

	assert.Equal(t, 1, logos.getCalls)
}
