package notification

// Branding is the platform's own identity, printed on the email body and on both
// of its attachments (spec 016 FR-035).
//
// It is platform-WIDE, deliberately: FR-036 forbids storing branding against an
// event, so every order's documents carry these same strings whichever event was
// bought. Only the event's own recorded name, venue and address vary per order.
//
// It is injected rather than read from config inside the renderers, so the render
// functions stay pure and testable — the same arrangement SMTPConfig already has.
type Branding struct {
	// SiteName is the wordmark: the e-ticket footer's left column and, as text,
	// the header band of the email and both PDFs.
	SiteName string
	// SiteURL is printed under SiteName on the e-ticket footer.
	SiteURL string
	// SupportEmail is the customer-service address on the receipt and e-ticket
	// footers. It is the one string here most likely to change without an
	// engineer available, which is why none of these are constants.
	SupportEmail string
	// LegalEntity is the processor named in the receipt's closing statement.
	LegalEntity string
	// Attribution closes the RECEIPT: "Powered By Manjo". It must not appear in
	// the email body — the design gives the two documents different closings, and
	// FR-029 fixes the email's wording exactly.
	Attribution string
	// Copyright closes the EMAIL BODY: "© 2026 manjo" (FR-029).
	Copyright string
	// LogoPath and PinPath OVERRIDE the assets compiled into the binary. Empty —
	// the normal case — uses the embedded ones (see assets.go). A path that
	// cannot be read falls back to the embedded asset rather than to nothing, so
	// a typo in an environment variable cannot strip the brand mark from every
	// document.
	//
	// Since spec 016 the logo is a requirement rather than an ornament
	// (FR-023a): the email carries it as an inline image part referenced by
	// content ID, and both PDFs embed it directly. The text wordmark survives
	// only as the failure path — shipping on it does not satisfy FR-023a.
	//
	// The email still never fetches a REMOTE image: mainstream clients block
	// those by default, and a remote fetch from a transactional receipt is
	// shaped exactly like a tracking pixel.
	LogoPath string
	PinPath  string

	// Logo is THIS ORDER'S EVENT's mark, already fetched and downscaled
	// (spec 031 FR-009). Empty — the normal case for an event that has not
	// uploaded one, and for every failure along the way — falls through to
	// LogoPath and then to the embedded asset.
	//
	// Bytes rather than a path, because this one is not configuration: it comes
	// from the object store per order, and the renderers stay pure by receiving
	// it the same way they receive every other branding value.
	//
	// THE PRECEDENCE CHAIN IS: Logo → LogoPath → embeddedLogo. The middle step
	// keeps its own rule — a configured path that cannot be read falls back to
	// the embedded asset rather than to nothing, so a typo in an environment
	// variable cannot strip the mark from every document.
	//
	// The embedded asset is the green Manjo mark since spec 033, and the e-ticket
	// now walks the chain rung by rung: a mark gofpdf refuses steps down to the
	// next IMAGE, and the text wordmark is reached only when none can be drawn
	// (FR-014). The email takes the chain's head and names it for whose it is
	// (FR-015).
	//
	// Spec 016 FR-035 and FR-036 said this MUST NOT vary per event. Spec 031
	// amended both: the site address, customer-service address and attribution
	// remain platform-wide, and the MARK became the event's own.
	Logo []byte
	// LogoFormat is what Logo actually is, decided by DECODING it rather than by
	// trusting the stored content type. It reaches three places that each need
	// their own vocabulary: gofpdf's image type, the MIME part's media type, and
	// the filename whose extension go-mail turns into a Content-Type.
	LogoFormat ImageFormat
}
