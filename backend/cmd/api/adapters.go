package main

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/labstack/echo/v4"
	"github.com/shopspring/decimal"

	"github.com/manjo/ticketing/backend/internal/auth"
	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/internal/notification"
	"github.com/manjo/ticketing/backend/internal/order"
	"github.com/manjo/ticketing/backend/internal/payment"
	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/internal/ticket"
	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/cache"
	"github.com/manjo/ticketing/backend/pkg/logger"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

// This file is the only place where two domains meet.
//
// Each domain declares the contract it needs from its neighbours (ARCHITECTURE.md
// §3.2), and the adapters below translate one domain's types into another's. No
// internal/<domain> package imports another, so any of them can be lifted into its
// own service later without untangling an import graph (Constitution Principle II).

// --- points.Ranking: the domain reaching the cached leaderboard ------------

// The points domain must not see a Redis client, and `cache.Ranking` speaks in
// windows while the domain speaks in bounds. This is the hop, and it is ONLY a
// hop: every method files its call under the window it was handed.
//
// Which rankings an entry belongs to is the domain's decision, made in
// `points.Service.project`. It used to be made here — this adapter applied
// every entry to the all-time window and nothing else, which left a board read
// under a set duration serving a ranking no credit ever reached (2026-09-17).

type pointsRankingAdapter struct{ ranking cache.Ranking }

func (a pointsRankingAdapter) Apply(
	ctx context.Context,
	eventID uuid.UUID,
	from, to *time.Time,
	email string,
	delta decimal.Decimal,
	occurredAt interface{ UnixMicro() int64 },
) error {
	at, ok := occurredAt.(time.Time)
	if !ok {
		// The domain hands its ledger entry's own timestamp, which is a
		// time.Time. Anything else means the interface changed underneath this
		// adapter, and using time.Now() instead would silently file the entry
		// under the wrong window.
		return fmt.Errorf("points ranking: expected a time.Time, got %T", occurredAt)
	}
	return a.ranking.Apply(ctx, windowOf(eventID, from, to), email, delta, at)
}

func (a pointsRankingAdapter) Admit(ctx context.Context, eventID uuid.UUID, from, to *time.Time, email string, admittedAt time.Time) error {
	return a.ranking.Admit(ctx, windowOf(eventID, from, to), email, admittedAt)
}

func (a pointsRankingAdapter) Drop(ctx context.Context, eventID uuid.UUID, from, to *time.Time) error {
	return a.ranking.Drop(ctx, windowOf(eventID, from, to))
}

// windowOf builds the cache key's window from the domain's bounds. A nil bound
// is the zero time, which `cache.Window` already reads as unbounded.
func windowOf(eventID uuid.UUID, from, to *time.Time) cache.Window {
	w := cache.Window{EventID: eventID}
	if from != nil {
		w.From = *from
	}
	if to != nil {
		w.To = *to
	}
	return w
}

func (a pointsRankingAdapter) Materialised(ctx context.Context, eventID uuid.UUID, from, to *time.Time) (bool, error) {
	return a.ranking.Materialised(ctx, windowOf(eventID, from, to))
}

func (a pointsRankingAdapter) Materialise(ctx context.Context, eventID uuid.UUID, from, to *time.Time, entries []points.RankedEmail) error {
	rows := make([]cache.RankEntry, 0, len(entries))
	for _, entry := range entries {
		rows = append(rows, cache.RankEntry{
			Email: entry.Email, Points: entry.Points, LastAt: entry.LastAt,
		})
	}
	return a.ranking.Materialise(ctx, windowOf(eventID, from, to), rows)
}

func (a pointsRankingAdapter) Top(ctx context.Context, eventID uuid.UUID, from, to *time.Time, limit int) ([]points.RankedEmail, error) {
	entries, err := a.ranking.Top(ctx, windowOf(eventID, from, to), limit)
	if err != nil {
		return nil, err
	}
	return rankedEmails(entries), nil
}

func (a pointsRankingAdapter) Page(ctx context.Context, eventID uuid.UUID, from, to *time.Time, offset, limit int) ([]points.RankedEmail, error) {
	entries, err := a.ranking.Page(ctx, windowOf(eventID, from, to), offset, limit)
	if err != nil {
		return nil, err
	}
	return rankedEmails(entries), nil
}

func (a pointsRankingAdapter) Count(ctx context.Context, eventID uuid.UUID, from, to *time.Time) (int64, error) {
	return a.ranking.Count(ctx, windowOf(eventID, from, to))
}

// rankedEmails translates the cache's entries into the points domain's.
//
// Shared by Top and Page rather than written twice: they return the same shape
// and a second copy is a second place the translation can drift.
func rankedEmails(entries []cache.RankEntry) []points.RankedEmail {
	out := make([]points.RankedEmail, 0, len(entries))
	for _, entry := range entries {
		out = append(out, points.RankedEmail{
			Email: entry.Email, Points: entry.Points, LastAt: entry.LastAt,
		})
	}
	return out
}

func (a pointsRankingAdapter) Rank(ctx context.Context, eventID uuid.UUID, from, to *time.Time, email string) (points.RankedEmail, bool, error) {
	entry, found, err := a.ranking.Rank(ctx, windowOf(eventID, from, to), email)
	if err != nil || !found {
		return points.RankedEmail{}, found, err
	}
	return points.RankedEmail{
		Email: entry.Email, Points: entry.Points, LastAt: entry.LastAt,
	}, true, nil
}

// --- points.ActorResolver: the till learning who is at it ------------------

// The acting tenant lives on the `auth` actor, which `points` may not import.
// Narrowed to the four ids it needs — no display name, no role.
func pointsActor(c echo.Context) (points.Acting, bool) {
	actor, ok := auth.ActorFrom(c)
	if !ok {
		return points.Acting{}, false
	}
	acting := points.Acting{UserID: actor.UserID}
	if actor.EventID != nil {
		acting.EventID = *actor.EventID
	}
	if actor.TenantID != nil {
		acting.TenantID = *actor.TenantID
	}
	if actor.BoothID != nil {
		acting.BoothID = *actor.BoothID
	}
	return acting, true
}

// --- points.SessionCheck: a held-open stream re-asking about its sign-in ---

// The session lives in `auth`, which `points` may not import (Principle II), so
// the check arrives as a closure — the same shape as the actor resolver above.
//
// It runs on the stream's heartbeat, and its whole job is to notice that access
// ENDED while the connection stayed open: a sign-out, a deactivation, an
// organisation switched off. Sliding sessions make that gap worth closing more
// rather than less — one connection can outlive many refreshes, so authorising
// it once at connect would be authorising it for the shift.
//
// It re-reads the CREDENTIAL from the held-open request rather than the id the
// middleware resolved, so this asks the same question every ordinary request
// asks: is the thing this client is holding still good? Resolving by id would
// answer a narrower one — does the row still exist — and would keep a stream
// alive for a credential that had since stopped working.
func streamSessionCheck(sessions *auth.Sessions) points.SessionCheck {
	return func(c echo.Context) error {
		credential, ok := auth.CredentialFrom(c)
		if !ok {
			// Unreachable behind Authenticate, which is what accepted this
			// cookie in the first place. Refusing rather than allowing keeps
			// the direction right if this is ever mounted without it.
			return errors.New("stream has no session")
		}
		_, err := sessions.Resolve(c.Request().Context(), credential)
		return err
	}
}

// --- order.ActorResolver: the Fee tab learning which event it is on --------

// The acting event lives on the `auth` actor, which `order` may not import.
// Narrowed to the one id it needs — no display name, no role, no tenant.
//
// A Super Admin resolves to `uuid.Nil` here and the /admin fee routes refuse
// them, which is correct: they reach every fee through /super-admin/fees, and
// giving them an event-scoped twin would put one capability behind two routes
// and leave cmd/api/permissions_test.go unable to say which authorises what.
func orderActor(c echo.Context) (order.Acting, bool) {
	actor, ok := auth.ActorFrom(c)
	if !ok || actor.EventID == nil {
		return order.Acting{}, false
	}
	return order.Acting{EventID: *actor.EventID}, true
}

// --- points.Tickets: a booth or a till reaching the ticket domain ----------

// The points domain must know who a scanned ticket belongs to, and Principle II
// does not let it import internal/ticket to find out. This is the hop, in the
// one package allowed to see both — the same shape order reaches event through.
//
// It forwards whether the holder has been ADMITTED — the one piece of the
// ticket's state points acts on (spec 027 FR-170: nobody earns before the gate).
// (This comment said the opposite until 2026-09-15 — "what it does NOT forward:
// the ticket's admission status" — which stopped being true when migration 000026
// added `Admitted` below.) What it still does not forward is the ADMISSION
// WINDOW: the till and the booth ignore a ticket's dates (A-07), and a scanner
// that refused a ticket on its date would be enforcing the door's rules where
// they do not apply. When earning ends is the leaderboard window's decision
// (spec 028 FR-275), which points reads from its own table.

type pointsTicketsAdapter struct{ tickets *ticket.Service }

func (a pointsTicketsAdapter) HolderOf(ctx context.Context, rawCode string) (points.TicketHolder, error) {
	h, err := a.tickets.Holder(ctx, rawCode)
	return pointsHolder(h, err)
}

func (a pointsTicketsAdapter) HolderByID(ctx context.Context, id uuid.UUID) (points.TicketHolder, error) {
	h, err := a.tickets.HolderByID(ctx, id)
	return pointsHolder(h, err)
}

func (a pointsTicketsAdapter) HoldsTicketAt(ctx context.Context, eventID uuid.UUID, email string) (bool, error) {
	return a.tickets.EmailHoldsTicketAt(ctx, eventID, email)
}

func (a pointsTicketsAdapter) HoldsLiveTicketAt(ctx context.Context, eventID uuid.UUID, email string) (bool, error) {
	return a.tickets.EmailHoldsLiveTicketAt(ctx, eventID, email)
}

func (a pointsTicketsAdapter) AdmittedAt(ctx context.Context, eventID uuid.UUID, email string) (bool, error) {
	return a.tickets.EmailAdmittedAt(ctx, eventID, email)
}

// pointsHolder translates one domain's holder into the other's.
//
// Shared by both lookups deliberately: they answer the same question with
// different keys, and a translation written twice is a canonicalisation applied
// once. That would split one visitor's points across two balances with nothing
// reporting an error.
func pointsHolder(h ticket.Holder, err error) (points.TicketHolder, error) {
	if errors.Is(err, ticket.ErrNotFound) {
		return points.TicketHolder{}, points.ErrTicketNotFound
	}
	if err != nil {
		return points.TicketHolder{}, err
	}
	return points.TicketHolder{
		TicketID:   h.TicketID,
		TicketCode: h.TicketCode,
		EventID:    h.EventID,
		// Canonicalised at the boundary rather than left to each caller: two
		// spellings of one address must be one competitor, and the balance is
		// keyed on the address itself.
		Email: points.CanonicalEmail(h.AttendeeEmail),
		Name:  h.AttendeeName,
		// The status NAME crosses no boundary. This package is the one allowed
		// to see both domains, so it is the one that decides what USED means to
		// points — a boolean the points domain cannot misread and cannot grow a
		// second branch on (spec 027, migration 000026).
		Admitted: h.Status == ticket.StatusUsed,
	}, nil
}

// --- order.EventProvider: checkout's view of the event domain --------------

type eventProviderAdapter struct{ events *event.Service }

func (a eventProviderAdapter) TicketTypeForCheckout(ctx context.Context, tx pgx.Tx, id uuid.UUID) (order.TicketTypeInfo, error) {
	row, err := a.events.GetTicketTypeForCheckout(ctx, tx, id)
	if err != nil {
		return order.TicketTypeInfo{}, err
	}
	return order.TicketTypeInfo{
		ID:         row.ID,
		EventID:    row.EventID,
		Name:       row.Name,
		Price:      row.Price,
		SalesStart: row.SalesStart,
		SalesEnd:   row.SalesEnd,
		// Already on the row — GetTicketTypeByID selects quota — so carrying it
		// across costs no query, no round trip and no lock. See the field's own
		// doc comment for why booking must not read it.
		QuotaRemaining: row.Quota,
		// Spec 022: the event domain's flag reaching the order domain the only way
		// Principle II permits — through this adapter, which is the one place
		// allowed to see both.
		IsVisible: row.IsVisible,
	}, nil
}

func (a eventProviderAdapter) CheckAndDeductQuota(ctx context.Context, tx pgx.Tx, id uuid.UUID, qty int32) error {
	err := a.events.CheckAndDeductQuota(ctx, tx, id, qty)
	if errors.Is(err, event.ErrInsufficientQuota) {
		return order.ErrInsufficientQuota
	}
	return err
}

func (a eventProviderAdapter) PackageForCheckout(ctx context.Context, tx pgx.Tx, id uuid.UUID) (order.PackageInfo, error) {
	pkg, err := a.events.GetPackageForCheckout(ctx, tx, id)
	if err != nil {
		return order.PackageInfo{}, err
	}
	info := order.PackageInfo{
		ID:         pkg.ID,
		EventID:    pkg.EventID,
		Name:       pkg.Name,
		Price:      pkg.Price,
		SalesStart: pkg.SalesStart,
		SalesEnd:   pkg.SalesEnd,
		Components: make([]order.PackageComponentInfo, 0, len(pkg.Components)),
	}
	for _, c := range pkg.Components {
		info.Components = append(info.Components, order.PackageComponentInfo{
			TicketTypeID: c.TicketTypeID,
			Quantity:     c.PerUnit,
			SalesStart:   c.SalesStart,
			SalesEnd:     c.SalesEnd,
		})
	}
	return info, nil
}

func (a eventProviderAdapter) RestoreQuota(ctx context.Context, tx pgx.Tx, id uuid.UUID, qty int32) error {
	return a.events.RestoreQuota(ctx, tx, id, qty)
}

func (a eventProviderAdapter) CurrentTerms(ctx context.Context, eventID uuid.UUID) (order.EventTermsInfo, error) {
	row, err := a.events.CurrentTermsForEvent(ctx, eventID)
	if errors.Is(err, event.ErrNotFound) {
		return order.EventTermsInfo{}, order.ErrNoTerms
	}
	if err != nil {
		return order.EventTermsInfo{}, err
	}
	// UpdatedAt is what actually detects an edit: UpsertEventTerms overwrites in
	// place and preserves the row id, so the id alone can never report a change
	// (spec 022). Nil means a document written before the column existed; the
	// zero time is then compared, which fails closed — the guest re-reads.
	info := order.EventTermsInfo{ID: row.ID, EventID: eventID}
	if row.UpdatedAt != nil {
		info.UpdatedAt = *row.UpdatedAt
	}
	return info, nil
}

func (a eventProviderAdapter) RegistrationTargetBySlug(ctx context.Context, slug string, ticketTypeID uuid.UUID) (order.RegistrationTarget, error) {
	target, err := a.events.RegistrationTargetBySlug(ctx, slug, ticketTypeID)
	if errors.Is(err, event.ErrNotFound) {
		// Every cause the event domain reports as "not found" — unpublished
		// event, unknown slug, unknown ticket type, type belonging to another
		// event — becomes ONE sentinel here, so no handler can accidentally
		// distinguish them on the wire (spec 022 FR-012).
		return order.RegistrationTarget{}, order.ErrRegistrationTargetMissing
	}
	if err != nil {
		return order.RegistrationTarget{}, err
	}
	return order.RegistrationTarget{
		TicketTypeID:   target.TicketTypeID,
		TicketTypeName: target.TicketTypeName,
		EventID:        target.EventID,
		EventName:      target.EventName,
		EventSlug:      target.EventSlug,
		IsVisible:      target.IsVisible,
		SalesStart:     target.SalesStart,
		SalesEnd:       target.SalesEnd,
		QuotaRemaining: target.QuotaRemaining,
	}, nil
}

// --- order.PaymentGateway: checkout's view of the payment provider ---------

type gatewayAdapter struct {
	gateway payment.Gateway
	// payments is set after the payment service exists, because the two are
	// mutually dependent: checkout needs the gateway, and a duplicate-reference
	// refusal needs the payment service to release the order and record it.
	//
	// The back-reference lives here rather than inside either domain precisely
	// because this file is where domains are allowed to know about each other. A
	// nil value degrades to "translate the error but release nothing", which is
	// wrong but not silent — the log line below says so.
	payments *payment.Service
	log      *logger.Logger
}

func (a *gatewayAdapter) Name() string { return a.gateway.Name() }

func (a *gatewayAdapter) CreateTransaction(ctx context.Context, req order.PaymentRequest) (order.PaymentSession, error) {
	items := make([]payment.TransactionItem, 0, len(req.Items))
	for _, item := range req.Items {
		items = append(items, payment.TransactionItem{
			ID: item.ID, Name: item.Name, Price: item.Price, Quantity: item.Quantity,
		})
	}

	session, err := a.gateway.CreateTransaction(ctx, payment.TransactionRequest{
		OrderNumber:   req.OrderNumber,
		GrossAmount:   req.GrossAmount,
		CustomerName:  req.CustomerName,
		CustomerEmail: req.CustomerEmail,
		CustomerPhone: req.CustomerPhone,
		Items:         items,
	})
	if errors.Is(err, payment.ErrDuplicateReference) {
		// Release the seats now and record why on the order's own history, then
		// translate onto the order domain's own sentinel so checkout can tell the
		// guest to start again rather than offering a retry that cannot work.
		if a.payments != nil {
			if releaseErr := a.payments.ReleaseDuplicateSession(ctx, req.OrderNumber, err); releaseErr != nil {
				a.log.ErrorContext(ctx, "could not release an order refused as a duplicate reference; its seats stay held until the sweeper",
					"order_number", req.OrderNumber, "error", releaseErr.Error())
			}
		} else {
			a.log.ErrorContext(ctx, "duplicate reference with no payment service wired; seats stay held until the sweeper",
				"order_number", req.OrderNumber)
		}
		return order.PaymentSession{}, fmt.Errorf("%w: %w", order.ErrGatewaySessionDuplicate, err)
	}
	if err != nil {
		return order.PaymentSession{}, err
	}

	// The gateway has agreed to open a session, so record what it called it —
	// here, on the same branch that releases the order when it refuses (spec 017
	// FR-001). This is the only moment the external reference exists: it rides
	// this answer and no callback carries it.
	//
	// Swallowed on failure, deliberately. The order is payable as of the line
	// above, and destroying a live payment session because an audit row would not
	// insert would cost the guest their seats to save a record of them.
	if a.payments != nil {
		if recordErr := a.payments.RecordSessionOpened(ctx, req.OrderNumber, session); recordErr != nil {
			a.log.ErrorContext(ctx, "could not record the session-open reference; the order is payable but untraceable to the gateway",
				"order_number", req.OrderNumber, "error", recordErr.Error())
		}
	} else {
		a.log.ErrorContext(ctx, "session opened with no payment service wired; its gateway reference is not recorded",
			"order_number", req.OrderNumber)
	}

	return order.PaymentSession{
		ProviderRef:       session.ProviderRef,
		QRString:          session.QRString,
		QRImageURL:        session.QRImageURL,
		ExpiresAt:         session.ExpiresAt,
		ExpiryFromGateway: session.ExpiryFromGateway,
		RedirectURL:       session.RedirectURL,
	}, nil
}

// ExternalRefForOrder satisfies order.PaymentRecords: what reference this order's
// payment session was opened under, read back off the payment domain's own
// records rather than the gateway.
//
// The same adapter serves both contracts because it already holds the payment
// service for the two writes above, and because this file is the one place a
// back-reference between the domains is allowed to live. A nil service degrades
// to "no reference" rather than an error: the caller is assembling a checkout
// response, and a missing support identifier must never cost a guest their
// payable code.
func (a *gatewayAdapter) ExternalRefForOrder(ctx context.Context, orderID uuid.UUID) (string, error) {
	if a.payments == nil {
		return "", nil
	}
	return a.payments.ExternalRefForOrder(ctx, orderID)
}

// --- payment.OrderProvider: the webhook's view of the order domain ---------

type paymentOrderAdapter struct{ orders *order.Repository }

func (a paymentOrderAdapter) OrderByNumber(ctx context.Context, orderNumber string) (payment.OrderRef, error) {
	rec, err := a.orders.GetOrderByNumber(ctx, orderNumber)
	if errors.Is(err, order.ErrNotFound) {
		return payment.OrderRef{}, payment.ErrOrderNotFound
	}
	if err != nil {
		return payment.OrderRef{}, err
	}
	return payment.OrderRef{
		ID:               rec.ID,
		OrderNumber:      rec.OrderNumber,
		Status:           rec.Status,
		PaymentExpiresAt: rec.PaymentExpiresAt,
	}, nil
}

func (a paymentOrderAdapter) OrderByID(ctx context.Context, orderID uuid.UUID) (payment.OrderRef, error) {
	rec, err := a.orders.GetOrderByID(ctx, orderID)
	if errors.Is(err, order.ErrNotFound) {
		return payment.OrderRef{}, payment.ErrOrderNotFound
	}
	if err != nil {
		return payment.OrderRef{}, err
	}
	return payment.OrderRef{
		ID:               rec.ID,
		OrderNumber:      rec.OrderNumber,
		Status:           rec.Status,
		PaymentExpiresAt: rec.PaymentExpiresAt,
	}, nil
}

// SettleExpired backs the settle path: a redelivered notification reviving an
// order this system had already expired (FR-019).
//
// Both statuses are fixed here rather than passed in. The underlying query can
// express any from→to move, and binding it at the composition root is what makes
// FR-019d unreachable by construction: no caller in the payment domain can ask
// for a CANCELLED order to be revived, because the method has nowhere to say it.
func (a paymentOrderAdapter) SettleExpired(ctx context.Context, tx pgx.Tx, orderID uuid.UUID) (bool, error) {
	return a.orders.UpdateOrderStatusFrom(ctx, tx, orderID, payment.OrderStatusExpired, payment.OrderStatusPaid)
}

func (a paymentOrderAdapter) DueForExpiry(ctx context.Context, now time.Time, limit int32) ([]payment.OrderRef, error) {
	candidates, err := a.orders.ListOrdersDueForExpiry(ctx, now, limit)
	if err != nil {
		return nil, err
	}

	out := make([]payment.OrderRef, 0, len(candidates))
	for _, candidate := range candidates {
		out = append(out, payment.OrderRef{
			ID:               candidate.ID,
			OrderNumber:      candidate.OrderNumber,
			Status:           candidate.Status,
			PaymentExpiresAt: candidate.PaymentExpiresAt,
		})
	}
	return out, nil
}

func (a paymentOrderAdapter) TicketTypeIDs(ctx context.Context, orderID uuid.UUID) ([]uuid.UUID, error) {
	return a.orders.ListTicketTypeIDsByOrderID(ctx, orderID)
}

func (a paymentOrderAdapter) QuotaHolds(ctx context.Context, tx pgx.Tx, orderID uuid.UUID) ([]payment.QuotaHold, error) {
	// Not ListOrderItemsByOrderID: a package line carries no ticket type, so
	// restoring from raw lines would release nothing for a bundle. This query
	// expands package lines through their composition.
	holds, err := a.orders.ListQuotaHoldsByOrderID(ctx, tx, orderID)
	if err != nil {
		return nil, err
	}

	out := make([]payment.QuotaHold, 0, len(holds))
	for _, hold := range holds {
		out = append(out, payment.QuotaHold{TicketTypeID: hold.TicketTypeID, Quantity: hold.Quantity})
	}
	return out, nil
}

func (a paymentOrderAdapter) UpdateStatusIfPending(ctx context.Context, tx pgx.Tx, orderID uuid.UUID, status string) (bool, error) {
	return a.orders.UpdateOrderStatusIfPending(ctx, tx, orderID, status)
}

// --- payment.QuotaReserver: the settle path's view of the event domain -------

// quotaReserverAdapter exists separately from the QuotaRestorer the event
// service already satisfies, because taking quota back is a capability only the
// settle path needs — every other path in the payment domain releases it. It
// translates the event domain's insufficient-quota error onto the payment
// domain's own, so the refusal reads as "these seats are gone" rather than as an
// internal fault.
type quotaReserverAdapter struct{ events *event.Service }

func (a quotaReserverAdapter) ReserveQuota(ctx context.Context, tx pgx.Tx, ticketTypeID uuid.UUID, qty int32) error {
	err := a.events.CheckAndDeductQuota(ctx, tx, ticketTypeID, qty)
	if errors.Is(err, event.ErrInsufficientQuota) {
		return payment.ErrQuotaUnavailable
	}
	return err
}

// RemainingQuota reports what each ticket type has left, so a refused settle can
// name the shortfall an operator has to top up (FR-019c) and the holds view can
// show held against remaining (FR-022e).
//
// It reads through the event service rather than joining ticket_types from the
// payment domain, which is what keeps Principle II intact for a figure that
// belongs to another domain's tables.
func (a quotaReserverAdapter) RemainingQuota(ctx context.Context, ticketTypeIDs []uuid.UUID) (map[uuid.UUID]payment.TicketTypeQuota, error) {
	records, err := a.events.TicketTypeQuotas(ctx, ticketTypeIDs)
	if err != nil {
		return nil, err
	}

	out := make(map[uuid.UUID]payment.TicketTypeQuota, len(records))
	for id, rec := range records {
		out[id] = payment.TicketTypeQuota{Name: rec.Name, Remaining: rec.Remaining}
	}
	return out, nil
}

// --- notification.OrderProvider: delivery's view of the order domain -------

// guestReads supplies the itemized order summary (line names resolved through
// the event domain) that every recipient's receipt prints since spec 011 —
// reusing the guest order read rather than re-deriving displays here.
// payments supplies the receipt's Transaction Details block (spec 016 FR-010).
// The composition root may hold both domains; neither may import the other.
type notificationOrderAdapter struct {
	orders     *order.Repository
	guestReads *order.PublicService
	payments   *payment.Service
}

func (a notificationOrderAdapter) OrderForDelivery(ctx context.Context, orderID uuid.UUID) (notification.OrderDelivery, error) {
	rec, err := a.orders.GetOrderByID(ctx, orderID)
	if errors.Is(err, order.ErrNotFound) {
		// Translated here rather than leaking a repository sentinel: the resend
		// endpoint must answer 404 for an order that does not exist.
		return notification.OrderDelivery{}, apperr.NotFound(apperr.CodeOrderNotFound, "Order not found.")
	}
	if err != nil {
		return notification.OrderDelivery{}, err
	}

	// Contact identity is nullable since 008 (booking precedes the forms), but
	// delivery only ever runs for PAID orders, where checkout has snapshotted
	// the primary contact (spec 011).
	buyerName, buyerEmail := "", ""
	if rec.BuyerName != nil {
		buyerName = *rec.BuyerName
	}
	if rec.BuyerEmail != nil {
		buyerEmail = *rec.BuyerEmail
	}

	detail, err := a.guestReads.TicketOrderByNumber(ctx, rec.OrderNumber)
	if err != nil {
		return notification.OrderDelivery{}, err
	}
	items := make([]notification.ReceiptLine, 0, len(detail.Items))
	for _, it := range detail.Items {
		name := ""
		if it.PackageName != nil {
			name = *it.PackageName
		} else if it.TicketTypeName != nil {
			name = *it.TicketTypeName
		}
		descriptor := ""
		if it.Description != nil {
			descriptor = *it.Description
		}
		items = append(items, notification.ReceiptLine{
			Name:      name,
			Quantity:  it.Quantity,
			UnitPrice: it.UnitPrice.Decimal(),
			Subtotal:  it.Subtotal.Decimal(),
			// Carried through, never collapsed to a single date: a bundle admits
			// on several days and spec 015 exists because one value cannot say so.
			AdmissionStarts: it.AdmissionStarts,
			Descriptor:      descriptor,
		})
	}
	fees := make([]notification.ReceiptFee, 0, len(detail.Fees))
	for _, fee := range detail.Fees {
		fees = append(fees, notification.ReceiptFee{Name: fee.Name, Amount: fee.Amount.Decimal()})
	}
	var subtotal *decimal.Decimal
	if detail.Subtotal != nil {
		d := detail.Subtotal.Decimal()
		subtotal = &d
	}

	buyerPhone := ""
	if rec.BuyerPhone != nil {
		buyerPhone = *rec.BuyerPhone
	}

	// Spec 022: which of the two delivery shapes this order gets.
	//
	// DERIVED by the order read, not stored (Principle IV v6.0.0): the order
	// carries a line for a ticket type that is not guest-visible. Still never
	// inferred here from a zero total or a missing payments row — both of those
	// are absences an abandoned purchase also shows, and a purchasable type priced
	// at zero is explicitly legal (FR-003).
	//
	// Because it is derived, this value can change for an order that has already
	// been delivered: if an admin makes that ticket type purchasable again, a
	// RESEND of this registration will render a receipt for an order that never
	// had a payment. Accepted deliberately when the stored marker was removed.
	isRegistration := rec.IsRegistration

	// The receipt's Transaction Details block. A failure here must not stop a
	// delivery: the order is PAID either way, and a receipt missing its
	// instrument is a far better outcome than a buyer with no tickets.
	settlement, err := a.payments.SettlementForOrder(ctx, orderID)
	if err != nil {
		settlement = payment.Settlement{}
	}

	return notification.OrderDelivery{
		ID:          rec.ID,
		OrderNumber: rec.OrderNumber,
		BuyerName:   buyerName,
		BuyerEmail:  buyerEmail,
		BuyerPhone:  buyerPhone,
		CreatedAt:   timeOrZero(rec.CreatedAt),
		UpdatedAt:   timeOrZero(rec.UpdatedAt),
		Status:      rec.Status,
		TotalAmount: rec.TotalAmount,
		Subtotal:    subtotal,
		Items:       items,
		Fees:        fees,
		Event: notification.DeliveryEvent{
			// WHICH event, so the documents can wear its own mark (spec 031).
			//
			// Resolved through the order's attendee slots, because `orders` has
			// no event_id column and `PublicOrderEvent` carries no id. A failure
			// here leaves uuid.Nil, which the notification domain reads as "no
			// event logo" and answers with the platform mark — never a failed
			// delivery, for the same reason the settlement read above degrades
			// rather than raising.
			ID:      eventIDForDelivery(ctx, a.orders, orderID),
			Name:    detail.Event.Name,
			Venue:   detail.Event.Venue,
			Address: detail.Event.Address,
		},
		Payment: notification.PaymentSummary{
			// The instrument, resolved here rather than in the renderer. A null
			// payment_type falls back to the acquirer's name and then to QRIS, so
			// the receipt never prints an empty Payment Method cell — and never
			// hardcodes an instrument that Principle V exists to let us change.
			Method: firstNonEmpty(settlement.Method, strOrEmpty(rec.PaymentProvider), "QRIS"),
			Status: "Paid",
			// The SETTLEMENT time, deliberately not orders.updated_at: that column
			// moves when email_sent is written, so a resend would claim a later
			// payment time than the original.
			PaidAt: settlement.PaidAt,
		},
		IsRegistration: isRegistration,
	}, nil
}

// eventIDForDelivery resolves which event an order belongs to, or uuid.Nil.
//
// Nil rather than an error, deliberately: the ONLY thing this id is used for is
// choosing a brand mark, and an order whose event cannot be resolved must still
// have its tickets delivered (spec 031 FR-016).
func eventIDForDelivery(ctx context.Context, orders *order.Repository, orderID uuid.UUID) uuid.UUID {
	eventID, err := orders.EventIDForOrder(ctx, orderID)
	if err != nil {
		return uuid.Nil
	}
	return eventID
}

// timeOrZero unwraps a nullable timestamp for display. Zero renders as an
// omitted stamp rather than as 1 Jan year 1.
func timeOrZero(t *time.Time) time.Time {
	if t == nil {
		return time.Time{}
	}
	return *t
}

func strOrEmpty(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

func (a notificationOrderAdapter) MarkEmailSent(ctx context.Context, orderID uuid.UUID) error {
	return a.orders.SetEmailSent(ctx, orderID)
}

func (a notificationOrderAdapter) OrderIDByNumber(ctx context.Context, orderNumber string) (uuid.UUID, error) {
	rec, err := a.orders.GetOrderByNumber(ctx, orderNumber)
	if errors.Is(err, order.ErrNotFound) {
		return uuid.Nil, apperr.NotFound(apperr.CodeOrderNotFound, "Order not found.")
	}
	if err != nil {
		return uuid.Nil, err
	}

	return rec.ID, nil
}

// --- notification.TicketProvider: delivery's view of the ticket domain -----

type notificationTicketAdapter struct{ tickets *ticket.Repository }

func (a notificationTicketAdapter) TicketDetailsForOrder(ctx context.Context, orderID uuid.UUID) ([]notification.TicketDetail, error) {
	details, err := a.tickets.ListDetailsByOrderID(ctx, orderID)
	if err != nil {
		return nil, err
	}

	out := make([]notification.TicketDetail, 0, len(details))
	for _, detail := range details {
		out = append(out, notification.TicketDetail{
			TicketCode:     detail.TicketCode,
			AttendeeName:   detail.AttendeeName,
			AttendeeEmail:  detail.AttendeeEmail,
			TicketTypeName: detail.TicketTypeName,
			EventName:      detail.EventName,
			Venue:          detail.Venue,
			EventStart:     detail.EventStart,
			EventEnd:       detail.EventEnd,
		})
	}
	return out, nil
}

// --- payment.TicketDeliverer: fulfilment's view of the notification domain --

// ticketDelivererAdapter narrows SendTicketEmail's signature (which returns the
// recipient for the admin resend) back to the error-only contract payment
// declares — fulfilment has no use for the address.
type ticketDelivererAdapter struct{ notifications *notification.Service }

func (a ticketDelivererAdapter) SendTicketEmail(ctx context.Context, orderID uuid.UUID) error {
	_, err := a.notifications.SendTicketEmail(ctx, orderID)
	return err
}

// --- order.EventLookup: the admin order views' view of the event domain ----

type orderEventLookupAdapter struct{ events *event.Service }

func (a orderEventLookupAdapter) TicketTypeNames(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]string, error) {
	return a.events.TicketTypeNames(ctx, ids)
}

func (a orderEventLookupAdapter) TicketTypeIDsForEvent(ctx context.Context, eventID uuid.UUID) ([]uuid.UUID, error) {
	return a.events.TicketTypeIDsForEvent(ctx, eventID)
}

func (a orderEventLookupAdapter) TicketTypeDisplays(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]order.TicketTypeDisplay, error) {
	records, err := a.events.TicketTypeDisplays(ctx, ids)
	if err != nil {
		return nil, err
	}

	displays := make(map[uuid.UUID]order.TicketTypeDisplay, len(records))
	for id, record := range records {
		displays[id] = order.TicketTypeDisplay{
			TicketTypeName:  record.TicketTypeName,
			Description:     record.Description,
			EventName:       record.EventName,
			EventSlug:       record.EventSlug,
			EventVenue:      record.EventVenue,
			EventAddress:    record.EventAddress,
			EventStartDate:  record.EventStartDate,
			EventEndDate:    record.EventEndDate,
			AdmissionStarts: record.AdmissionStarts,
		}
	}
	return displays, nil
}

func (a orderEventLookupAdapter) PackageDisplays(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]order.PackageDisplay, error) {
	records, err := a.events.PackageDisplays(ctx, ids)
	if err != nil {
		return nil, err
	}

	displays := make(map[uuid.UUID]order.PackageDisplay, len(records))
	for id, record := range records {
		displays[id] = order.PackageDisplay{
			PackageName:     record.PackageName,
			Description:     record.Description,
			EventName:       record.EventName,
			EventSlug:       record.EventSlug,
			EventVenue:      record.EventVenue,
			EventAddress:    record.EventAddress,
			EventStartDate:  record.EventStartDate,
			EventEndDate:    record.EventEndDate,
			AdmissionStarts: record.AdmissionStarts,
		}
	}
	return displays, nil
}

// --- auth.OrgPoints: the admin console's view of the points domain ---------

// orgPointsAdapter lets `auth` display what `points` owns.
//
// The totals and the award configuration both travel this way for the same
// reason: the rule belongs where it is enforced. `auth` reads no points table
// at all — it asks, here, in the one package permitted to see both domains
// (Principle II).
type orgPointsAdapter struct{ points *points.Service }

func (a orgPointsAdapter) TotalsByTenant(ctx context.Context, eventID uuid.UUID) (map[uuid.UUID]decimal.Decimal, error) {
	return a.points.TotalsByTenant(ctx, eventID)
}

func (a orgPointsAdapter) AwardConfigs(ctx context.Context, eventID uuid.UUID) (map[uuid.UUID]auth.BoothAwardConfig, error) {
	configs, err := a.points.BoothAwardConfigs(ctx, eventID)
	if err != nil {
		return nil, err
	}

	out := make(map[uuid.UUID]auth.BoothAwardConfig, len(configs))
	for _, cfg := range configs {
		out[cfg.BoothID] = auth.BoothAwardConfig{
			Award:     cfg.Points,
			Override:  cfg.Override,
			Limit:     cfg.Limit,
			LimitMode: cfg.LimitMode,
			Period:    cfg.Period,
		}
	}
	return out, nil
}

// eventBrandAssetsAdapter satisfies event.BrandAssets over the points domain,
// which owns the `uploads` table.
//
// The event's banner and logo are event branding by every product measure, but
// their metadata lives in `uploads` alongside payment proofs — one table, one
// lifecycle, one sweeper. Principle II forbids `event` from importing the points
// repository, so the hop is declared there as an interface and closed here, in
// the one package allowed to see both domains.
//
// Deliberately thin. The supersede-then-claim ordering and the after-commit
// object removal are real invariants and live in `points`, where tests reach
// them; an adapter is the wrong place for logic because nothing here is tested
// directly.
// pointsEventAdapter is the visitor leaderboard's view of a published event
// (spec 029 research R6). It lives here, not in either domain, for the reason
// every adapter in this file does: Principle II forbids points importing event.
type pointsEventAdapter struct{ events *event.Service }

func (a pointsEventAdapter) PublishedEvent(ctx context.Context, id uuid.UUID) (points.EventRef, error) {
	detail, err := a.events.PublishedEventByID(ctx, id)
	if errors.Is(err, event.ErrNotFound) {
		return points.EventRef{}, points.ErrNotFound
	}
	if err != nil {
		return points.EventRef{}, err
	}
	ref := points.EventRef{ID: detail.ID, Name: detail.Name, Slug: detail.Slug, EndDate: detail.EndDate}

	// The logo is decoration, and a public board must not fail for one. A store
	// that cannot answer leaves the header without an image rather than turning
	// the whole board into an error.
	if url, ok, logoErr := a.events.BrandAssetURL(ctx, id, objectstore.TypeEventLogo); logoErr == nil && ok {
		ref.LogoURL = url
	}
	return ref, nil
}

type eventBrandAssetsAdapter struct {
	repo *points.Repository
	svc  *points.Service
}

func (a eventBrandAssetsAdapter) Record(ctx context.Context, objectKey string, kind objectstore.Type, createdBy uuid.UUID, contentType string) (uuid.UUID, error) {
	return a.repo.CreateUpload(ctx, objectKey, kind, createdBy, contentType)
}

func (a eventBrandAssetsAdapter) Replace(ctx context.Context, kind objectstore.Type, eventID, uploadID uuid.UUID, sizeBytes *int64) (string, error) {
	return a.svc.ReplaceBrandAsset(ctx, kind, eventID, uploadID, sizeBytes)
}

func (a eventBrandAssetsAdapter) CurrentAll(ctx context.Context, eventID uuid.UUID) (map[objectstore.Type]string, error) {
	return a.repo.BrandAssetsOf(ctx, eventID)
}

func (a eventBrandAssetsAdapter) CurrentMany(ctx context.Context, kind objectstore.Type, eventIDs []uuid.UUID) (map[uuid.UUID]string, error) {
	return a.repo.BrandAssetsFor(ctx, kind, eventIDs)
}

func (a eventBrandAssetsAdapter) Current(ctx context.Context, kind objectstore.Type, eventID uuid.UUID) (string, bool, error) {
	upload, ok, err := a.repo.BrandAssetFor(ctx, kind, eventID)
	if err != nil || !ok {
		return "", false, err
	}
	return upload.ObjectKey, true, nil
}

// --- notification.EventLogos: an event's brand mark, for its documents -----

// notificationEventLogoAdapter resolves an event's logo for the ticket email and
// the e-ticket PDF (spec 031 FR-009, FR-017).
//
// A SIBLING of eventBrandAssetsAdapter above, not a reuse of it. That one exists
// to serve the event domain's `BrandAssets` port and its `Current` DISCARDS the
// content type; this one needs bytes. Widening the first to serve a second
// consumer would make one interface answer to two unrelated requirements.
//
// It needs the uploads table and the store, and nothing else. The event
// service's own `BrandAssetURL` is deliberately NOT used: it returns a URL, and
// FR-010 forbids the documents referencing a remote address — mainstream clients
// block remote images, and a remote fetch from a transactional receipt is shaped
// exactly like a tracking pixel.
type notificationEventLogoAdapter struct {
	repo  *points.Repository
	store objectstore.Proofs
}

func (a notificationEventLogoAdapter) LogoRef(ctx context.Context, eventID uuid.UUID) (string, bool, error) {
	upload, ok, err := a.repo.BrandAssetFor(ctx, objectstore.TypeEventLogo, eventID)
	if err != nil || !ok {
		return "", false, err
	}
	return upload.ObjectKey, true, nil
}

// LogoBytes reads the whole object, bounded.
//
// `MaxProofBytes+1` rather than the limit itself: the upload policy refuses
// anything larger, so a read that comes back at exactly the bound has been
// TRUNCATED and the extra byte is what makes that detectable rather than
// silently producing a corrupt image. The notification domain then fails to
// decode it and falls back to the platform mark, which is the right outcome
// either way — but the log line says "not a usable image" rather than nothing.
func (a notificationEventLogoAdapter) LogoBytes(ctx context.Context, key string) ([]byte, error) {
	if a.store == nil {
		return nil, objectstore.ErrDisabled
	}
	return a.store.ReadPrefix(ctx, key, objectstore.MaxProofBytes+1)
}

// orderHandleReissuerAdapter lets the EVENT domain re-stamp default visitor
// handles when its prefix changes (spec 029 FR-037, research R11).
//
// `attendees` belongs to the ORDER domain and the prefix to the event's, so the
// one statement that touches both sides of the change is written where the
// table lives and called through an interface the event domain declares. It
// takes the transaction, because FR-038 makes the pair all-or-nothing.
type orderHandleReissuerAdapter struct{ orders *order.Repository }

func (a orderHandleReissuerAdapter) ReissueDefaultHandles(ctx context.Context, tx pgx.Tx, eventID uuid.UUID, prefix string) (int64, error) {
	return a.orders.ReissueDefaultHandles(ctx, tx, eventID, prefix)
}

// pointsAdmissionAdapter puts a visitor the gate just admitted on the leaderboard
// (spec 029 FR-008, FR-011; research R26 — Constitution v9.0.0).
//
// The ticket domain says WHICH ticket and WHEN; the points domain keys a ranking
// on an ADDRESS. Resolving one to the other is the hop, so it happens here and in
// neither domain. A holder that cannot be resolved is logged and dropped: the
// admission has committed, a person is at the gate, and the ledger path lists
// the visitor from `tickets` whether or not the cached ranking ever hears of it.
type pointsAdmissionAdapter struct {
	tickets *ticket.Service
	points  *points.Service
	log     *logger.Logger
}

func (a pointsAdmissionAdapter) Admitted(ctx context.Context, eventID uuid.UUID, ticketCode string, admittedAt time.Time) {
	holder, err := a.tickets.Holder(ctx, ticketCode)
	if err != nil {
		a.log.WarnContext(ctx, "admitted holder not resolved; the cached ranking will list them on rebuild",
			"event_id", eventID.String(), "error", err.Error())
		return
	}
	a.points.RecordAdmission(ctx, eventID, holder.AttendeeEmail, admittedAt)
}

// leaderboardNotifierAdapter wakes every open board after a prefix change, so
// the new names appear within one frame (FR-038).
//
// It publishes with NO email: a prefix change moves many visitors' names at
// once, and "everyone's may have changed" is exactly what the hub's empty
// publish means — every identified viewer then re-reads their own standing.
type leaderboardNotifierAdapter struct{ points *points.Service }

func (a leaderboardNotifierAdapter) PrefixChanged(eventID uuid.UUID) {
	a.points.Live().Publish(eventID)
}
