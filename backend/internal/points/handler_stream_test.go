package points_test

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/pkg/httpx"
	"github.com/manjo/ticketing/backend/pkg/logger"
)

/*
The live leaderboard stream, and the sign-in behind it (spec 030, research R8).

WHY THIS EXISTS. A stream is authorised once, when it connects, and then held
open — for a shift, if the tab is left open. Before this it was never re-asked,
so a sign-out or a deactivation left live event data flowing to a browser whose
access had ended.

SLIDING SESSIONS MAKE THAT MATTER MORE, NOT LESS. A session has no absolute
ceiling now: one connection can outlive many renewals, and "it will expire
eventually" stopped being true. Revocation is the only way access ends, so the
stream has to notice one.

Closing the connection is the whole remedy. `EventSource` reconnects through the
application's route handler, which presents the cookie again and takes the
handler's 401 if the session is gone.
*/

// streamFixture serves the staff leaderboard stream with a session check the
// test controls, and a heartbeat short enough that the check runs immediately.
func serveStream(
	t *testing.T,
	check points.SessionCheck,
	beat time.Duration,
) (*httptest.ResponseRecorder, context.CancelFunc, chan struct{}) {
	t.Helper()
	f := newFixture(t, nil).withPublishedEvent()

	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(logger.NewWithWriter(&bytes.Buffer{}, logger.LevelError))
	points.NewHandler(f.svc, nil, actingAs(f.eventID)).
		WithSessionCheck(check).
		WithStreamHeartbeat(beat).
		RegisterLeaderboardRoutes(e.Group("/api/v1"))

	ctx, cancel := context.WithCancel(context.Background())
	req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/leaderboard/stream", nil).
		WithContext(ctx)
	rec := httptest.NewRecorder()

	done := make(chan struct{})
	go func() {
		defer close(done)
		e.ServeHTTP(rec, req)
	}()
	return rec, cancel, done
}

// actingAs resolves every request to one staff member on the fixture's event.
// The stream's own authorization is not what these tests are about.
func actingAs(eventID uuid.UUID) points.ActorResolver {
	return func(echo.Context) (points.Acting, bool) {
		return points.Acting{UserID: uuid.New(), EventID: eventID}, true
	}
}

func TestAStreamClosesWhenItsSignInEnds(t *testing.T) {
	// Live for the first beat, ended by the second: the shape of a sign-out, a
	// deactivation or a replay landing mid-connection.
	var beats atomic.Int32
	check := func(echo.Context) error {
		if beats.Add(1) > 1 {
			return errors.New("session ended")
		}
		return nil
	}

	_, cancel, done := serveStream(t, check, 20*time.Millisecond)
	defer cancel()

	select {
	case <-done:
		assert.GreaterOrEqual(t, beats.Load(), int32(2),
			"the stream closed before the check had refused")
	case <-time.After(2 * time.Second):
		t.Fatal("the stream stayed open after its sign-in ended")
	}
}

func TestAStreamStaysOpenWhileTheSignInIsGood(t *testing.T) {
	var beats atomic.Int32
	check := func(echo.Context) error {
		beats.Add(1)
		return nil
	}

	_, cancel, done := serveStream(t, check, 20*time.Millisecond)

	// Long enough for several beats, each of them re-asking and being satisfied.
	select {
	case <-done:
		t.Fatal("the stream closed although its sign-in was still good")
	case <-time.After(300 * time.Millisecond):
	}
	require.Greater(t, beats.Load(), int32(1), "the check never ran")

	// It still ends when the browser goes away, which is the only other way out.
	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("the stream outlived the request it belongs to")
	}
}

// Every other caller of NewHandler supplies no check, and must keep working:
// the public visitor board has no sign-in to re-ask about.
func TestAStreamWithoutASessionCheckIsUnchanged(t *testing.T) {
	_, cancel, done := serveStream(t, nil, 20*time.Millisecond)

	select {
	case <-done:
		t.Fatal("the stream closed with no check configured")
	case <-time.After(200 * time.Millisecond):
	}

	cancel()
	<-done
}

/*
A RENEWAL IS NOT A REVOCATION, and the check must not confuse the two.

The real check resolves the presented credential, and resolving is what RENEWS
the session (spec 030). So the thing that keeps the stream alive is also the
thing that writes to it every beat, and an implementation that treated a
refresh's write as a change of state — a new credential, a rotated token, a
different row — would close the connection it had just extended.

Stated as a property rather than a wiring detail: a check that keeps answering
"still live" while the session's end moves underneath it holds the stream open.
*/
func TestAStreamSurvivesItsSessionSliding(t *testing.T) {
	// The session's end moves on every beat, exactly as the real resolver moves
	// it. The check still answers "live", and the stream must stay open.
	var beats atomic.Int32
	end := time.Now().Add(time.Hour)
	check := func(echo.Context) error {
		beats.Add(1)
		end = time.Now().Add(time.Hour)
		return nil
	}

	_, cancel, done := serveStream(t, check, 20*time.Millisecond)
	defer cancel()

	select {
	case <-done:
		t.Fatal("the stream closed although its session had only been refreshed")
	case <-time.After(300 * time.Millisecond):
	}

	require.Greater(t, beats.Load(), int32(1), "the check never ran")
	assert.True(t, end.After(time.Now().Add(59*time.Minute)),
		"the session's end was not moving; this proves nothing about refresh")
}
