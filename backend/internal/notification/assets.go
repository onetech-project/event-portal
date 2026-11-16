package notification

import (
	_ "embed"
	"os"
	"strings"
)

// Brand assets are compiled into the binary rather than read from disk at
// runtime (spec 016 T066).
//
// The runtime image is `gcr.io/distroless/static-debian12:nonroot` — there is no
// shell, no package manager, and no guarantee about the process's working
// directory. A relative asset path would work in every local test and fail in
// the container, which is the worst shape a deployment bug can take. Embedding
// makes the asset unconditionally present.
//
// The configured path remains as an override, for an operator who needs to
// rebrand without a rebuild.
//
// THE PLATFORM MARK IS MANJO'S (spec 033). The green wordmark on a transparent
// ground, 408×132, the same artwork on every ground — it measures 4.6:1 against
// the email and e-ticket band (#151a26), so no white variant exists to drift. It
// replaced the JIVE mark, which was one client's mark on a product sold to many.
//
// This file is a COPY of assets/brand-source/manjo.png, and the web serves another
// at frontend/public/brand/manjo.png. They cannot be one file — the two images are
// built from separate Docker contexts — so `TestEmbeddedPlatformMarkIsTheManjoMaster`
// pins this copy to the master's SHA-256, and the frontend pins its own to the same
// value (research R3).
//
//go:embed assets/brand/manjo.png
var embeddedLogo []byte

// The location pin drawn before the venue in the email body (FR-025).
//
// AUTHORED, not extracted (spec 016 T069). The design's pin is the `📍` emoji as
// a text layer, which Figma cannot export — every route returns a blank image —
// and FR-025 forbids shipping the character itself, because each platform draws
// its own. So this is a plain map-pin silhouette drawn to match the design's
// weight and size. It is the one glyph in this feature that is ours rather than
// the designer's, and it is worth a look before release.
//
//go:embed assets/icons/location-pin.png
var embeddedPin []byte

// pinPNG returns the location-pin icon, preferring an operator-supplied file.
func pinPNG(brand Branding) []byte {
	if path := strings.TrimSpace(brand.PinPath); path != "" {
		if content, err := os.ReadFile(path); err == nil && len(content) > 0 {
			return content
		}
	}
	return embeddedPin
}

// ─────────────────────────────────────────────────────────────────────────────
// ONE PRECEDENCE CHAIN, THREE SOURCES:
//
//	brand.Logo  →  brand.LogoPath  →  embeddedLogo (the Manjo mark)
//
//  1. THE EVENT'S OWN mark, already fetched and downscaled (spec 031 FR-009).
//     Empty for an event that has none and for every failure resolving one, so
//     it falls through rather than blanking the document.
//  2. An OPERATOR-SUPPLIED file, for rebranding the platform without a rebuild.
//     A path that cannot be read falls back to the embedded asset rather than to
//     nothing: a typo in an environment variable must not silently strip the
//     mark from every document (spec 016 FR-023a).
//  3. THE EMBEDDED asset, which is always present and always a valid PNG — its
//     bytes are pinned by TestEmbeddedPlatformMarkIsTheManjoMaster.
//
// Only (1) can be a JPEG. The other two are PNGs this repository controls, so
// their format is not in question — which is why the format is carried on
// Branding beside the bytes rather than sniffed here.
//
// Since spec 033 the chain is a LIST rather than a single answer: the email takes
// its head, and the e-ticket walks it (see logoCandidates).
// ─────────────────────────────────────────────────────────────────────────────

// markSource says which rung of the precedence chain a mark came from. It is
// what lets the email describe the mark it actually carries (spec 033 FR-015),
// and what names each rung's image inside a PDF (FR-014).
type markSource int

const (
	sourceEvent markSource = iota
	sourceOverride
	sourcePlatform
)

// pdfName is the gofpdf image name for a rung. gofpdf caches an image BY NAME for
// the life of the document, and a ticket document draws the band once per page,
// so two rungs sharing a name would have the second page reuse whatever the first
// registered — including a registration that failed.
func (s markSource) pdfName() string {
	switch s {
	case sourceEvent:
		return "brand-logo-event"
	case sourceOverride:
		return "brand-logo-override"
	default:
		return "brand-logo-platform"
	}
}

// logoCandidate is one rung of the chain, with everything its consumers need.
type logoCandidate struct {
	content  []byte
	format   ImageFormat
	filename string
	source   markSource
}

// logoCandidates returns EVERY usable rung of the chain, best first, ending with
// the embedded mark — which is always present, so the list is never empty.
//
// The email takes the first: every rung has already been validated as far as the
// email can tell (the event's mark was decoded by deriveLogo, the override was
// read off disk), and nothing downstream of the email can refuse it. The e-ticket
// walks them, because gofpdf CAN refuse an image the decoder accepted — a 16-bit
// or interlaced PNG small enough to embed verbatim — and a refused rung must step
// down to the next IMAGE, not to text (spec 033 FR-014).
func logoCandidates(brand Branding) []logoCandidate {
	candidates := make([]logoCandidate, 0, 3)
	if len(brand.Logo) > 0 {
		candidates = append(candidates, logoCandidate{
			content: brand.Logo, format: brand.LogoFormat,
			filename: brand.LogoFormat.filename(), source: sourceEvent,
		})
	}
	if path := strings.TrimSpace(brand.LogoPath); path != "" {
		if content, err := os.ReadFile(path); err == nil && len(content) > 0 {
			// An operator's override is declared a PNG because that is what the
			// asset it replaces is. A file that is something else fails at
			// registration — and since spec 033, the e-ticket steps down to the
			// embedded mark rather than to the wordmark.
			candidates = append(candidates, logoCandidate{
				content: content, format: formatPNG, filename: cidLogo, source: sourceOverride,
			})
		}
	}
	return append(candidates, logoCandidate{
		content: embeddedLogo, format: formatPNG, filename: cidLogo, source: sourcePlatform,
	})
}

// logoPart returns the mark the EMAIL carries: its bytes, format, the NAME its
// inline part carries, and which rung it came from.
//
// The name says which mark it is. An event's own is `event-logo.<ext>`; the
// platform's — and an operator's override of it — is `cidLogo`.
func logoPart(brand Branding) (content []byte, format ImageFormat, filename string, source markSource) {
	first := logoCandidates(brand)[0]
	return first.content, first.format, first.filename, first.source
}
