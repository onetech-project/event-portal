import { NextResponse, type NextRequest } from "next/server";

import { adminFetchBlob } from "@/lib/server/api-blob";
import { API_CODES, ApiError } from "@/lib/server/api";

/**
 * An order's two documents, as bytes (spec 026 US1, US2).
 *
 * **A read, and therefore a route handler** — not a server action. A download
 * fetches; it writes nothing, sends no mail, and repeating one is harmless. The
 * contract is explicit that reads MUST NOT travel through an action
 * (frontend-architecture-refactor FR-014a), and no page can host this response
 * either: the answer is a PDF, not markup. That is exactly the case FR-006d
 * leaves to a read-only handler.
 *
 * It also keeps the download on a real URL the browser requests, which is what
 * makes the failure path observable from the outside — an action's result is
 * an opaque RSC payload, so a refusal injected at the network boundary could
 * neither be aimed at it nor seen.
 *
 * The credential still never leaves this side. The browser asks its OWN origin
 * with the `HttpOnly` cookie it cannot read; this attaches the bearer token
 * server-side (FR-006). So the address below is not a working link for anyone
 * without the session, and the token never enters a URL (spec 026 FR-016).
 */

/** The two documents an order can produce. Not a free path — a closed set. */
const DOCUMENTS = ["tickets", "receipt"] as const;

type Document = (typeof DOCUMENTS)[number];

function isDocument(value: string): value is Document {
  return (DOCUMENTS as readonly string[]).includes(value);
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; document: string }> },
) {
  const { id, document } = await params;

  // The segment is checked against the closed set rather than forwarded, so this
  // handler cannot be turned into a general channel to the API by a caller
  // editing the address bar (FR-014a).
  if (!isDocument(document)) {
    return NextResponse.json(
      { code: API_CODES.notFound, message: "No such document." },
      { status: 404 },
    );
  }

  try {
    const file = await adminFetchBlob(
      `/super-admin/orders/${encodeURIComponent(id)}/${document}`,
    );

    // Content-Disposition is passed through rather than rebuilt: the name comes
    // from the document itself, so the file an operator saves is named the same
    // as the one the buyer was emailed (spec 026 FR-008).
    return new NextResponse(file.blob, {
      headers: {
        "Content-Type": file.blob.type || "application/pdf",
        "Content-Disposition": `attachment; filename="${file.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    // The envelope survives, because the caller branches on the numeric code —
    // 401001 to send the operator back to sign-in, 400007 to explain that a
    // registration has no receipt (spec 026 FR-014).
    if (error instanceof ApiError) {
      return NextResponse.json(
        { code: error.code, message: error.message },
        { status: error.status === 0 ? 502 : error.status },
      );
    }
    return NextResponse.json(
      { code: API_CODES.internal, message: "Something went wrong." },
      { status: 500 },
    );
  }
}
