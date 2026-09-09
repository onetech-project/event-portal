package objectstore

import "bytes"

// SniffLength is how many leading bytes SniffContentType needs.
//
// Eight, because the longest signature it recognises is PNG's. Reading more
// would move more bytes across the network for every upload and prove nothing
// extra; reading fewer cannot tell PNG from anything else beginning 0x89.
const SniffLength = 8

var (
	// FF D8 FF. The fourth byte varies by JFIF/Exif/SPIFF variant, so it is
	// deliberately not part of the test.
	jpegMagic = []byte{0xFF, 0xD8, 0xFF}
	// The full 8-byte PNG signature. Its tail (CR LF SUB LF) exists to detect
	// transfers that mangled line endings, so checking only 0x89 "PNG" would
	// throw away the part that catches a corrupted file.
	pngMagic = []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}
)

// SniffContentType reports the real type of an object from its leading bytes,
// or "" when the bytes are not one this store accepts.
//
// ─────────────────────────────────────────────────────────────────────────────
// THIS IS THE ONLY THING THAT EVER CHECKS WHAT WAS ACTUALLY UPLOADED.
//
// `AllowedContentTypes` constrains what a caller may ASK for, and the upload
// policy pins that answer into the store's own rules — but both are working
// from a Content-Type the CLIENT chose when it requested a credential. A
// browser sends the truth. A script sending `image/jpeg` and a zip archive
// satisfies every check that existed before this function.
//
// It is deliberately NOT `http.DetectContentType`. That returns a best guess
// for 30-odd types and falls back to `application/octet-stream`, so using it
// would mean allowlisting its output — a second allowlist, in a different
// vocabulary, that could drift from `AllowedContentTypes`. This recognises
// exactly the two types the store accepts and calls everything else unknown.
// ─────────────────────────────────────────────────────────────────────────────
//
// SVG is not merely absent from the list; it is UNRECOGNISABLE to it, which is
// the stronger property. It has no binary signature — an SVG is XML — so no
// prefix test can ever admit one by accident.
func SniffContentType(prefix []byte) string {
	switch {
	case bytes.HasPrefix(prefix, jpegMagic):
		return "image/jpeg"
	case bytes.HasPrefix(prefix, pngMagic):
		return "image/png"
	default:
		return ""
	}
}
