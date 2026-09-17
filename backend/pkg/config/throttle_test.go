package config_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/config"
)

// setRequired lives in config_test.go — same package, same purpose.

// FR-006: a deployment that configures nothing behaves exactly as the system did
// before any of these settings existed. Each expectation below is the literal
// constant this feature deleted from cmd/api/main.go and internal/payment.
func TestDefaultsReproduceThePreviousConstants(t *testing.T) {
	setRequired(t)

	cfg, err := config.Load()
	require.NoError(t, err)
	th := cfg.Throttle

	assert.True(t, th.Enabled, "throttling must default to on")
	assert.Equal(t, 3*time.Minute, th.IdleTTL, "was rateLimitWindow")

	// 0.33 is NOT one third. Reproducing today's behaviour means carrying the
	// literal across, so this asserts equality rather than a delta.
	assert.Equal(t, 0.33, th.Book.Rate, "was bookRate")
	assert.Equal(t, 5, th.Book.Burst, "was bookBurst")
	assert.Equal(t, 1.0, th.Availability.Rate, "was availabilityRate")
	assert.Equal(t, 10, th.Availability.Burst, "was availabilityBurst")
	assert.Equal(t, 0.2, th.Checkout.Rate, "was gatewayCallRate")
	assert.Equal(t, 3, th.Checkout.Burst, "was gatewayCallBurst")

	// Spec 022: a NEW surface, so it reproduces no prior constant. It carries
	// checkout's sustained RATE because it is at least as expensive —
	// unauthenticated, deducts quota, and sends real mail — but NOT checkout's
	// burst. FR-023 removed the one-address-per-event rule, so submitting this
	// form repeatedly from one device became the intended way to register a
	// group; at a burst of 3 the fourth guest is refused.
	assert.True(t, th.Register.Enabled, "registration throttle must default to on")
	assert.Equal(t, 0.2, th.Register.Rate)
	assert.Equal(t, 10, th.Register.Burst)
	assert.Equal(t, 10, th.StatusStream.MaxConns, "was defaultStreamCap")

	// guestResendRate was 1.0/60.0. The window idiom must reproduce it exactly.
	assert.Equal(t, time.Minute, th.Resend.Window)
	assert.Equal(t, 1, th.Resend.Burst)
	assert.InDelta(t, 1.0/60.0, th.Resend.Rate(), 1e-12, "was guestResendRate")

	assert.Empty(t, cfg.TrustedProxyCIDRs,
		"the client address must come from the connection unless a proxy is declared")
}

// FR-009: the precedence between the two switches, stated once in Active().
func TestSwitchPrecedence(t *testing.T) {
	cases := []struct {
		name           string
		master, self   bool
		expectThrottle bool
	}{
		{"both on", true, true, true},
		{"master off wins over surface on", false, true, false},
		{"surface off with master on", true, false, false},
		{"both off", false, false, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p := config.ThrottlePolicy{Enabled: c.self, Rate: 1, Burst: 1}
			assert.Equal(t, c.expectThrottle, p.Active(c.master))
		})
	}
}

func TestUnsetSwitchesMeanEnabled(t *testing.T) {
	setRequired(t)
	cfg, err := config.Load()
	require.NoError(t, err)

	// The state of every existing deployment on the day this ships.
	assert.True(t, cfg.Throttle.Enabled)
	assert.True(t, cfg.Throttle.Book.Active(cfg.Throttle.Enabled))
	assert.True(t, cfg.Throttle.StatusStream.Active(cfg.Throttle.Enabled))
}

// FR-013, FR-014, FR-015: every documented failure shape is refused at startup,
// naming the setting.
func TestInvalidConfigurationRefusesStartup(t *testing.T) {
	cases := []struct {
		name    string
		env     map[string]string
		wantErr string
	}{
		{"unparseable rate", map[string]string{"RATE_LIMIT_BOOK_RATE": "fast"}, "RATE_LIMIT_BOOK_RATE"},
		{"negative rate", map[string]string{"RATE_LIMIT_BOOK_RATE": "-1"}, "must be positive"},
		{"zero rate never refills", map[string]string{"RATE_LIMIT_BOOK_RATE": "0"}, "must be positive"},
		{"zero burst refuses forever", map[string]string{"RATE_LIMIT_BOOK_BURST": "0"}, "at least 1"},
		{"zero stream ceiling", map[string]string{"RATE_LIMIT_STATUS_STREAM_MAX_CONNS": "0"}, "at least 1"},
		{"zero resend window", map[string]string{"RATE_LIMIT_RESEND_WINDOW": "0s"}, "must be positive"},
		{"retention below the longest window", map[string]string{"RATE_LIMIT_IDLE_TTL": "10s"}, "must exceed the longest window"},
		{"bad proxy cidr", map[string]string{"TRUSTED_PROXY_CIDRS": "not-a-cidr"}, "is not a CIDR"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			setRequired(t)
			for k, v := range c.env {
				t.Setenv(k, v)
			}
			_, err := config.Load()
			require.Error(t, err, "this configuration must not reach a serving system")
			assert.Contains(t, err.Error(), c.wantErr)
		})
	}
}

// FR-015a: the operator hitting the retention rule is usually raising a burst on
// purpose. Telling them only that they are wrong would block the exact tuning
// User Story 1 exists for, so the rejection names the value that would work.
func TestRetentionRejectionNamesTheFix(t *testing.T) {
	setRequired(t)
	t.Setenv("RATE_LIMIT_BOOK_BURST", "100") // 100/0.33 ≈ 303s, above the 3m default

	_, err := config.Load()
	require.Error(t, err)
	assert.Contains(t, err.Error(), "set RATE_LIMIT_IDLE_TTL above",
		"the message must say what to set, not merely that the value is wrong")
}

// A disabled surface's numbers are never read, so refusing to start over them
// would make turning a throttle off harder than leaving it on.
func TestDisabledSurfaceSkipsValidation(t *testing.T) {
	setRequired(t)
	t.Setenv("RATE_LIMIT_BOOK_ENABLED", "false")
	t.Setenv("RATE_LIMIT_BOOK_RATE", "0")
	t.Setenv("RATE_LIMIT_BOOK_BURST", "0")

	_, err := config.Load()
	assert.NoError(t, err)
}

func TestMasterSwitchOffSkipsAllValidation(t *testing.T) {
	setRequired(t)
	t.Setenv("RATE_LIMIT_ENABLED", "false")
	t.Setenv("RATE_LIMIT_BOOK_RATE", "0")
	t.Setenv("RATE_LIMIT_IDLE_TTL", "1ns")

	_, err := config.Load()
	assert.NoError(t, err)
}

// Every problem in one pass. One restart must tell an operator everything that
// is wrong, not the first thing.
func TestAllProblemsReportedTogether(t *testing.T) {
	setRequired(t)
	t.Setenv("RATE_LIMIT_BOOK_RATE", "0")
	t.Setenv("RATE_LIMIT_CHECKOUT_BURST", "0")
	t.Setenv("RATE_LIMIT_STATUS_STREAM_MAX_CONNS", "0")

	_, err := config.Load()
	require.Error(t, err)
	assert.Contains(t, err.Error(), "RATE_LIMIT_BOOK_RATE")
	assert.Contains(t, err.Error(), "RATE_LIMIT_CHECKOUT_BURST")
	assert.Contains(t, err.Error(), "RATE_LIMIT_STATUS_STREAM_MAX_CONNS")
}

// An empty value means the documented default — consistent with every other
// setting this service reads — and must never be read as zero, which is the
// lockout shape.
func TestEmptyValueMeansDefaultNotZero(t *testing.T) {
	setRequired(t)
	t.Setenv("RATE_LIMIT_BOOK_RATE", "")
	t.Setenv("RATE_LIMIT_BOOK_BURST", "")

	cfg, err := config.Load()
	require.NoError(t, err)
	assert.Equal(t, 0.33, cfg.Throttle.Book.Rate)
	assert.Equal(t, 5, cfg.Throttle.Book.Burst)
}

// R9: the invariant generalises — retention must clear the longest window among
// every enabled surface, not just the resend's.
func TestRefillWindowMatchesTheShippedValues(t *testing.T) {
	setRequired(t)
	cfg, err := config.Load()
	require.NoError(t, err)

	for _, c := range []struct {
		name string
		p    config.ThrottlePolicy
	}{
		{"book", cfg.Throttle.Book},
		{"availability", cfg.Throttle.Availability},
		{"checkout", cfg.Throttle.Checkout},
		{"register", cfg.Throttle.Register},
	} {
		assert.Less(t, c.p.RefillWindow(), cfg.Throttle.IdleTTL,
			"%s refills in %s, which must stay under the %s retention",
			c.name, c.p.RefillWindow(), cfg.Throttle.IdleTTL)
	}
	assert.Less(t, cfg.Throttle.Resend.Window, cfg.Throttle.IdleTTL)
}

// Spec 022: the registration surface must be reachable by its OWN switch and by
// the master switch, and it must join the startup report. A policy that is not in
// ratePolicies() is silently unvalidated and silently unreported — which is how a
// new throttle escapes both Principle IX guarantees while looking configured.
func TestRegistrationThrottleHonoursBothSwitches(t *testing.T) {
	setRequired(t)

	t.Run("its own switch", func(t *testing.T) {
		setRequired(t)
		t.Setenv("RATE_LIMIT_REGISTER_ENABLED", "false")
		cfg, err := config.Load()
		require.NoError(t, err)
		assert.False(t, cfg.Throttle.Register.Active(cfg.Throttle.Enabled),
			"its own switch must disable it")
		assert.True(t, cfg.Throttle.Checkout.Active(cfg.Throttle.Enabled),
			"and must leave every other surface alone")
	})

	t.Run("the master switch", func(t *testing.T) {
		setRequired(t)
		t.Setenv("RATE_LIMIT_ENABLED", "false")
		cfg, err := config.Load()
		require.NoError(t, err)
		assert.False(t, cfg.Throttle.Register.Active(cfg.Throttle.Enabled),
			"master off must disable it regardless of its own switch")
	})
}

// Principle IX: invalid configuration refuses startup, naming the offending
// setting. The registration surface must be covered by that sweep like the rest.
func TestRegistrationThrottleRejectsInvalidValues(t *testing.T) {
	setRequired(t)
	t.Setenv("RATE_LIMIT_REGISTER_RATE", "-1")

	_, err := config.Load()
	require.Error(t, err)
	assert.Contains(t, err.Error(), "RATE_LIMIT_REGISTER_RATE",
		"the rejection must name the setting an operator has to fix")
}

// Spec 022 FR-034: the registration burst is a REQUIREMENT, not a tuning choice.
//
// FR-023 removed the one-address-per-event rule, which made repeated submission
// from one source the intended way to register a group. The burst is what decides
// how large a group can be registered without the product refusing its own use
// case, so a value that drifts back toward checkout's 3 is a regression against
// the spec rather than a config preference.
//
// The sustained rate is asserted separately and deliberately: FR-034 requires the
// burst to rise WITHOUT the rate rising with it. Raising both would loosen the
// bulk-abuse ceiling, and with no per-address rule left this throttle is the only
// thing bounding abuse through the unlisted link at all.
func TestRegistrationBurstAdmitsAWholeGroup(t *testing.T) {
	setRequired(t)
	cfg, err := config.Load()
	require.NoError(t, err)

	assert.GreaterOrEqual(t, cfg.Throttle.Register.Burst, 10,
		"a guest registering a group of ten from one device must not be refused partway")
	assert.InDelta(t, 0.2, cfg.Throttle.Register.Rate, 0.0001,
		"the sustained ceiling stays at 12/min — only the burst was raised")
}

// FR-009 again, for the cooldown. The resend cooldown is rate-shaped
// underneath but configured as the wait itself, and it carries its own Active —
// so the master-switch precedence has to be proved on this type too, not
// inferred from the rate policies sharing the rule.
func TestCooldownSwitchPrecedence(t *testing.T) {
	cases := []struct {
		name         string
		master, self bool
		expect       bool
	}{
		{"both on", true, true, true},
		{"master off wins over surface on", false, true, false},
		{"surface off with master on", true, false, false},
		{"both off", false, false, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p := config.CooldownPolicy{Enabled: c.self, Window: time.Minute, Burst: 1}
			assert.Equal(t, c.expect, p.Active(c.master))
		})
	}
}

// And for the stream cap, which is a ceiling on concurrent connections rather
// than a rate — a separate type precisely so it can never be handed an
// allowance, and therefore a separate Active to hold to the same precedence.
func TestStreamSwitchPrecedence(t *testing.T) {
	assert.True(t, config.StreamPolicy{Enabled: true, MaxConns: 4}.Active(true))
	assert.False(t, config.StreamPolicy{Enabled: true, MaxConns: 4}.Active(false),
		"the master switch disables the stream cap like everything else")
	assert.False(t, config.StreamPolicy{Enabled: false, MaxConns: 4}.Active(true))
}

// The window is what an operator configures and what a refusal reports; the rate
// is derived from it. A zero or negative window has no rate to derive, and
// reporting 0 rather than dividing is what keeps a misconfiguration from
// becoming an infinity.
func TestCooldownRateIsDerivedFromTheWindow(t *testing.T) {
	assert.InDelta(t, 1.0/60.0, config.CooldownPolicy{Window: time.Minute, Burst: 1}.Rate(), 1e-9,
		"Window=60s, Burst=1 reproduces the previous constant exactly")
	assert.InDelta(t, 0.1, config.CooldownPolicy{Window: 10 * time.Second}.Rate(), 1e-9)
	assert.Equal(t, 0.0, config.CooldownPolicy{Window: 0}.Rate())
	assert.Equal(t, 0.0, config.CooldownPolicy{Window: -time.Second}.Rate())
}

// RefillWindow is how long an emptied bucket takes to refill completely, and it
// is the quantity the shared idle retention must exceed — evicting a key before
// it refills silently forgives a caller who is still meant to be waiting. A
// policy with no rate refills in no time, and answering 0 keeps that comparison
// from dividing by zero.
func TestRefillWindowIsBurstOverRate(t *testing.T) {
	assert.Equal(t, 10*time.Second,
		config.ThrottlePolicy{Rate: 1, Burst: 10}.RefillWindow())
	assert.Equal(t, 4*time.Second,
		config.ThrottlePolicy{Rate: 0.5, Burst: 2}.RefillWindow())
	assert.Equal(t, time.Duration(0), config.ThrottlePolicy{Rate: 0, Burst: 10}.RefillWindow())
	assert.Equal(t, time.Duration(0), config.ThrottlePolicy{Rate: -1, Burst: 10}.RefillWindow())
}

// Spec 029 research R17: four new surfaces, each with its own switch and shipped
// thresholds, all refilling well inside the shared retention.
func TestVisitorSurfaceThrottleDefaults(t *testing.T) {
	setRequired(t)
	cfg, err := config.Load()
	require.NoError(t, err)
	th := cfg.Throttle

	assert.True(t, th.VisitorIdentify.Active(th.Enabled))
	assert.Equal(t, 0.2, th.VisitorIdentify.Rate)
	assert.Equal(t, 5, th.VisitorIdentify.Burst)
	assert.True(t, th.VisitorUsername.Active(th.Enabled))
	assert.Equal(t, 0.2, th.VisitorUsername.Rate)
	assert.Equal(t, 5, th.VisitorUsername.Burst)
	assert.True(t, th.VisitorSubmit.Active(th.Enabled))
	assert.Equal(t, 0.5, th.VisitorSubmit.Rate)
	assert.Equal(t, 10, th.VisitorSubmit.Burst)
	assert.True(t, th.LeaderboardStream.Active(th.Enabled))
	assert.Equal(t, 4, th.LeaderboardStream.MaxConns)

	for _, p := range []config.ThrottlePolicy{th.VisitorIdentify, th.VisitorUsername, th.VisitorSubmit} {
		assert.Less(t, p.RefillWindow(), th.IdleTTL)
	}
}

func TestVisitorSurfaceThrottlesRefuseInvalidValues(t *testing.T) {
	cases := []struct {
		name    string
		env     map[string]string
		wantErr string
	}{
		{"identify zero rate", map[string]string{"RATE_LIMIT_VISITOR_IDENTIFY_RATE": "0"}, "RATE_LIMIT_VISITOR_IDENTIFY_RATE must be positive"},
		{"username zero burst", map[string]string{"RATE_LIMIT_VISITOR_USERNAME_BURST": "0"}, "RATE_LIMIT_VISITOR_USERNAME_BURST must be at least 1"},
		{"submit negative rate", map[string]string{"RATE_LIMIT_VISITOR_SUBMIT_RATE": "-1"}, "RATE_LIMIT_VISITOR_SUBMIT_RATE must be positive"},
		{"stream zero ceiling", map[string]string{"RATE_LIMIT_LEADERBOARD_STREAM_MAX_CONNS": "0"}, "RATE_LIMIT_LEADERBOARD_STREAM_MAX_CONNS must be at least 1"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			setRequired(t)
			for k, v := range c.env {
				t.Setenv(k, v)
			}
			_, err := config.Load()
			require.Error(t, err)
			assert.Contains(t, err.Error(), c.wantErr)
		})
	}
}

func TestDisabledVisitorSurfaceSkipsValidation(t *testing.T) {
	setRequired(t)
	t.Setenv("RATE_LIMIT_VISITOR_SUBMIT_ENABLED", "false")
	t.Setenv("RATE_LIMIT_VISITOR_SUBMIT_RATE", "0")

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.False(t, cfg.Throttle.VisitorSubmit.Active(cfg.Throttle.Enabled))
}
