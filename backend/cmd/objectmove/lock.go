package main

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5/pgxpool"
)

// errMoveRunning refuses a second concurrent run. Two runs would copy the same
// rows and race each other's rekeys; the rekey's guard keeps that from losing
// anything, but the losing run would then remove copies the other one made.
var errMoveRunning = errors.New("another move is running")

// lockMove takes the session-level advisory lock on a DEDICATED connection and
// holds it until the returned release is called. A pooled statement would take
// the lock on whichever connection ran it, and release it with that connection.
func lockMove(ctx context.Context, pool *pgxpool.Pool) (func(), error) {
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return nil, fmt.Errorf("acquire the lock connection: %w", err)
	}
	var granted bool
	if err := conn.QueryRow(ctx, `SELECT pg_try_advisory_lock(hashtext('objectmove'))`).Scan(&granted); err != nil {
		conn.Release()
		return nil, fmt.Errorf("take the move lock: %w", err)
	}
	if !granted {
		conn.Release()
		return nil, errMoveRunning
	}
	return func() {
		// A fresh context: the run's may already be cancelled, and the unlock
		// must still happen on this connection before it returns to the pool.
		_, _ = conn.Exec(context.Background(), `SELECT pg_advisory_unlock(hashtext('objectmove'))`)
		conn.Release()
	}, nil
}
