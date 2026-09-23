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
//go:embed assets/brand/jive-logo-white.png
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

// logoImage returns the brand mark to draw, and what format it is in.
//
// ─────────────────────────────────────────────────────────────────────────────
// ONE PRECEDENCE CHAIN, THREE SOURCES:
//
//	brand.Logo  →  brand.LogoPath  →  embeddedLogo
//
//  1. THE EVENT'S OWN mark, already fetched and downscaled (spec 031 FR-009).
//     Empty for an event that has none and for every failure resolving one, so
//     it falls through rather than blanking the document.
//  2. An OPERATOR-SUPPLIED file, for rebranding the platform without a rebuild.
//     A path that cannot be read falls back to the embedded asset rather than to
//     nothing: a typo in an environment variable must not silently strip the
//     mark from every document (spec 016 FR-023a).
//  3. THE EMBEDDED asset, which is always present and always a valid PNG.
//
// Only (1) can be a JPEG. The other two are PNGs this repository controls, so
// their format is not in question — which is why the format is carried on
// Branding beside the bytes rather than sniffed here.
// ─────────────────────────────────────────────────────────────────────────────
func logoImage(brand Branding) ([]byte, ImageFormat) {
	content, format, _ := logoPart(brand)
	return content, format
}

// logoPart returns the mark, its format, and the NAME its inline part carries.
//
// The name says which mark it is. An event's own is `event-logo.<ext>`; the
// platform's keeps the filename it has always had, so a message carrying the
// default asset is byte-identical to one sent before spec 031 — the change is
// visible only when there is genuinely an event logo to show.
func logoPart(brand Branding) (content []byte, format ImageFormat, filename string) {
	if len(brand.Logo) > 0 {
		return brand.Logo, brand.LogoFormat, brand.LogoFormat.filename()
	}
	if path := strings.TrimSpace(brand.LogoPath); path != "" {
		if content, err := os.ReadFile(path); err == nil && len(content) > 0 {
			// An operator's override is declared a PNG because that is what the
			// asset it replaces is. A file that is something else fails at
			// registration — which, since FR-016a, degrades to the wordmark
			// rather than failing the document.
			return content, formatPNG, cidLogo
		}
	}
	return embeddedLogo, formatPNG, cidLogo
}
