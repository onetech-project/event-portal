// Command objectmove moves every existing object-store file from the folders
// spec 032 replaced (proofs/, stories/, brand/) into the new layout (tenant/,
// visitor/, event/), once, and repoints each uploads row at its copy.
//
// Usage:
//
//	go run ./cmd/objectmove                 # dry run: reports what it would do
//	go run ./cmd/objectmove -apply          # moves
//	docker compose run --rm --entrypoint /app/objectmove api -apply
//
// Run it with the API's own environment. The contract — output, exit codes and
// what each skip means — is specs/032-private-object-store/contracts/objectmove-cli.md.
//
// This file is wiring. The decisions live in objectmove.go and lock.go, and the
// move itself in internal/points/move.go.
package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/google/uuid"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/pkg/cache"
	"github.com/manjo/ticketing/backend/pkg/config"
	"github.com/manjo/ticketing/backend/pkg/db"
	"github.com/manjo/ticketing/backend/pkg/logger"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

func main() {
	opts, err := parseFlags(os.Args[1:], os.Stderr)
	if err != nil {
		fmt.Fprintln(os.Stderr, "objectmove:", err)
		os.Exit(exitFatal)
	}

	// The first interrupt stops the run after the row in flight, and the summary
	// still prints (exit 2: run it again). A second one kills the process the
	// default way, for an operator who cannot wait for that row.
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	go func() {
		<-ctx.Done()
		stop()
	}()
	report, started, err := run(ctx, opts)
	stop()
	if started {
		// Printed even when the run then failed: the operator needs to know what
		// was done before it.
		printReport(os.Stdout, report, opts.apply)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "objectmove:", err)
		os.Exit(exitFatal)
	}
	os.Exit(exitCode(report))
}

// run sets up and moves. Its bool says whether the move started: before that
// there is nothing to print, and after it the report holds what was done even
// when an error ended the run.
func run(ctx context.Context, opts options) (points.MoveReport, bool, error) {
	var none points.MoveReport
	if err := config.LoadDotEnv(); err != nil {
		return none, false, err
	}
	cfg, err := config.Load()
	if err != nil {
		return none, false, err
	}
	log := logger.New(logger.ParseLevel(os.Getenv("LOG_LEVEL")))

	if !cfg.ObjectStoreActive() {
		return none, false, errors.New("the object store is disabled (OBJECTSTORE_ENDPOINT unset or OBJECTSTORE_ENABLED=false)")
	}
	if !cfg.CacheActive() {
		fmt.Fprintln(os.Stderr, cacheOffWarning)
		if err := cacheRefusal(opts); err != nil {
			return none, false, err
		}
	}

	connectCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	pool, err := db.NewPool(connectCtx, cfg.DatabaseURL)
	if err != nil {
		return none, false, err
	}
	defer pool.Close()

	release, err := lockMove(connectCtx, pool)
	if err != nil {
		return none, false, err
	}
	defer release()

	store, err := objectstore.New(objectstore.Options{
		Endpoint:   cfg.ObjectStoreEndpoint,
		AccessKey:  cfg.ObjectStoreAccessKey,
		SecretKey:  cfg.ObjectStoreSecretKey,
		Bucket:     cfg.ObjectStoreBucket,
		Region:     cfg.ObjectStoreRegion,
		UseTLS:     cfg.ObjectStoreUseTLS,
		PublicBase: cfg.ObjectStorePublicBaseURL,
	})
	if err != nil {
		return none, false, fmt.Errorf("configure the object store: %w", err)
	}
	if err := store.Ping(connectCtx); err != nil {
		return none, false, fmt.Errorf("the object store is not reachable: %w", err)
	}

	var onBrandMoved func(context.Context, ...uuid.UUID) error
	if cfg.CacheActive() {
		// Unlike the API, an unparseable REDIS_URL is fatal here: a move that
		// cannot clear the event lists would keep every banner original.
		rc, err := cache.NewRedis(cfg.RedisURL, cfg.CacheTTL, log, nil)
		if err != nil {
			return none, false, fmt.Errorf("REDIS_URL could not be parsed: %w", err)
		}
		defer func() { _ = rc.Close() }()
		onBrandMoved = clearEventLists(rc)
	}

	mover := points.NewMover(points.NewRepository(pool), log)
	report, err := mover.MoveLegacyUploads(ctx, store, moveOptions(opts, onBrandMoved))
	return report, true, err
}
