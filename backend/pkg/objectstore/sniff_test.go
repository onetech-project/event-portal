package objectstore_test

import (
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

func TestSniffRecognisesTheTwoTypesTheStoreAccepts(t *testing.T) {
	t.Parallel()

	assert.Equal(t, "image/jpeg",
		objectstore.SniffContentType([]byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46}))
	assert.Equal(t, "image/png",
		objectstore.SniffContentType([]byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}))
}

// The JPEG variants. The fourth byte names the flavour -- E0 JFIF, E1 Exif,
// E8 SPIFF -- and a phone camera emits Exif, so a test that only covered JFIF
// would pass while rejecting every photograph an operator actually takes.
func TestSniffAcceptsEveryJPEGFlavour(t *testing.T) {
	t.Parallel()

	for _, marker := range []byte{0xE0, 0xE1, 0xE8, 0xDB} {
		assert.Equal(t, "image/jpeg",
			objectstore.SniffContentType([]byte{0xFF, 0xD8, 0xFF, marker}),
			"marker %#x", marker)
	}
}

// THE ATTACK THIS EXISTS TO STOP.
//
// Every one of these can be uploaded today under a declared `image/jpeg`,
// because the declaration is the client's and nothing has ever read the bytes.
func TestSniffRefusesWhateverWasActuallyUploaded(t *testing.T) {
	t.Parallel()

	cases := map[string][]byte{
		"a zip archive":   {0x50, 0x4B, 0x03, 0x04},
		"a PDF":           []byte("%PDF-1.7"),
		"an ELF binary":   {0x7F, 0x45, 0x4C, 0x46},
		"a shell script":  []byte("#!/bin/sh"),
		"HTML":            []byte("<!DOCTYPE "),
		"GIF89a":          []byte("GIF89a\x01\x00"),
		"a WebP":          []byte("RIFF\x00\x00\x00\x00"),
		"empty":           {},
		"a truncated PNG": {0x89, 0x50, 0x4E},
	}
	for name, prefix := range cases {
		assert.Empty(t, objectstore.SniffContentType(prefix), name)
	}
}

// SVG is not merely missing from the list -- it is unrecognisable to a prefix
// test, because it is XML and has no binary signature. That is why an SVG can
// never be admitted by accident, which matters more than usual here: an SVG
// served from the store is a stored-XSS vector aimed at whichever member of
// staff opens the proof.
func TestSniffCannotBeTalkedIntoAnSVG(t *testing.T) {
	t.Parallel()

	for _, svg := range [][]byte{
		[]byte(`<svg xmlns="http`),
		[]byte(`<?xml version="1`),
		[]byte("\xEF\xBB\xBF<svg xm"), // with a UTF-8 BOM
	} {
		assert.Empty(t, objectstore.SniffContentType(svg))
	}
}

// The sniffer and the allowlist must name the SAME types. Two lists in two
// vocabularies is two lists that drift, and the drift would be silent: an
// upload verified as a type the store does not accept, or refused as one it
// does.
func TestSniffOnlyEverNamesAnAllowedType(t *testing.T) {
	t.Parallel()

	for _, prefix := range [][]byte{
		{0xFF, 0xD8, 0xFF, 0xE0},
		{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A},
	} {
		got := objectstore.SniffContentType(prefix)
		assert.Contains(t, objectstore.AllowedContentTypes, got)
	}
	assert.Len(t, objectstore.AllowedContentTypes, 2,
		"a third accepted type needs a signature here, or it can never be verified")
}
