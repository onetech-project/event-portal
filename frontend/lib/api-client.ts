/**
 * The error contract, for the browser.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * There is no `apiFetch` here any more, and that absence is the point
 * (frontend-architecture-refactor FR-001).
 *
 * This module used to be how the browser reached the ticketing API. Every one of
 * those calls now happens on the server — in a page, an action, or a read-only
 * route handler — so what is left is the vocabulary the client still needs to
 * describe a failure the server handed back: the numeric codes it branches on,
 * and the error shape it branches with.
 *
 * The address is gone with the fetching. Nothing in this file, or anywhere the
 * browser can reach, knows where the API lives.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** Numeric envelope codes callers branch on (registry: specs/008 contracts). */
export const API_CODES = {
  success: 200000,
  validation: 400001,
  insufficientQuota: 400002,
  termsNotAccepted: 400003,
  unauthorized: 401001,
  notFound: 404001,
  termsNotAuthored: 404002,
  termsMissing: 409001,
  // 409007 was EMAIL_ALREADY_REGISTERED. Spec 022 FR-023 removed the rule — an
  // address may register as many times as quota allows — and the server retired
  // the number rather than reassigning it, so nothing is mapped here either.
  termsChanged: 409002,
  termsNotRecorded: 409003,
  paymentAlreadyStarted: 409004,
  paymentNotStarted: 409005,
  orderExpired: 410001,
  rateLimited: 429001,
  internal: 500000,
  paymentInitiationFailed: 502001,
  /** Transport failure — the server never answered. */
  network: 0,
} as const;

/**
 * An error carrying the API's numeric envelope code, so callers branch on the
 * contract rather than on message text. data holds the error's detail payload
 * when the contract attaches one (field map, current QR payload).
 *
 * status is 0 for a transport failure, where the server never answered.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: number;
  readonly data: unknown;

  constructor(
    status: number,
    code: number,
    message: string,
    data: unknown = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.data = data;
  }
}
