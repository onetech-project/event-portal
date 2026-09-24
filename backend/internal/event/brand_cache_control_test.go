package event_test

import (
	"bytes"
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/pkg/logger"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

/*
A saved brand file carries its long Cache-Control (spec 031 FR-008b; spec 032
research R21).

It used to be set only when a file was VERIFIED, and verification starts only
from a store notification — which brand files deliberately never get. So no
banner or logo ever received the header, and a browser had nothing telling it
to keep one. SaveBrandAsset now sets it, once the file is attached: saving
happens only after the browser's upload succeeded, so the file exists.
*/

// orderedAssets records the order of the uploads-table calls into a shared log.
type orderedAssets struct {
	recordingAssets
	log *[]string
}

func (o *orderedAssets) Replace(ctx context.Context, kind objectstore.Type, eventID, uploadID uuid.UUID, size *int64) (string, error) {
	*o.log = append(*o.log, "replace")
	return o.recordingAssets.Replace(ctx, kind, eventID, uploadID, size)
}

// headerStore is a store that can set Cache-Control, recording each call.
type headerStore struct {
	recordingProofs
	log  *[]string
	keys []string
	vals []string
	err  error
}

func (h *headerStore) SetCacheControl(_ context.Context, key, value string) error {
	*h.log = append(*h.log, "cache-control")
	h.keys = append(h.keys, key)
	h.vals = append(h.vals, value)
	return h.err
}

func quietService() *event.Service {
	return event.NewService(nil, nil, nil, logger.NewWithWriter(&bytes.Buffer{}, logger.LevelError))
}

func TestSavingABrandAssetSetsItsCacheHeaderAfterAttachingIt(t *testing.T) {
	var calls []string
	assets := &orderedAssets{log: &calls}
	store := &headerStore{log: &calls}
	svc := quietService().WithBrandAssets(assets, store, fakeLinks{})
	eventID := uuid.New()

	_, err := svc.SaveBrandAsset(context.Background(), eventID, uuid.New(), objectstore.TypeEventLogo, nil)
	require.NoError(t, err)

	assert.Equal(t, []string{"replace", "cache-control"}, calls,
		"the header goes on the file only once it is the event's asset")
	require.Len(t, store.keys, 1)
	assert.Equal(t, assets.current, store.keys[0], "the header must go on the file just attached")
	assert.Equal(t, objectstore.BrandCacheControl, store.vals[0])
	assert.Zero(t, assets.currentCalls, "Replace said which file it attached; reading it back is a wasted round trip")
}

// The header is an optimisation. A store that refuses it costs the browser a
// cached copy, never the organiser their save.
func TestAFailedCacheHeaderDoesNotFailTheSave(t *testing.T) {
	var calls []string
	store := &headerStore{log: &calls, err: errors.New("store refused")}
	svc := quietService().WithBrandAssets(&orderedAssets{log: &calls}, store, fakeLinks{})

	_, err := svc.SaveBrandAsset(context.Background(), uuid.New(), uuid.New(), objectstore.TypeEventBanner, nil)

	assert.NoError(t, err)
	assert.Len(t, store.keys, 1)
}

// A store that cannot set metadata at all simply sets none.
func TestAStoreWithoutHeadersStillSaves(t *testing.T) {
	var calls []string
	svc := quietService().WithBrandAssets(&orderedAssets{log: &calls}, &recordingProofs{}, fakeLinks{})

	_, err := svc.SaveBrandAsset(context.Background(), uuid.New(), uuid.New(), objectstore.TypeEventLogo, nil)

	assert.NoError(t, err)
	assert.Equal(t, []string{"replace"}, calls)
}
