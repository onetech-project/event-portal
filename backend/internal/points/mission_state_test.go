package points

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// The mission's state, first match wins (data-model §3.5, research R25).
//
// The ORDER is the requirement and is what these pin: each case below satisfies
// SEVERAL conditions at once, and asserts which one the visitor is told about.

func missionSettings(limit int32, from, to *time.Time) Settings {
	return Settings{SocialUploadLimit: limit, LeaderboardFrom: from, LeaderboardTo: to}
}

func day(n int) time.Time {
	return time.Date(2026, time.September, n, 12, 0, 0, 0, time.UTC)
}

func TestMissionOffBeatsEveryOtherReason(t *testing.T) {
	// Limit zero, window long closed, never admitted, allowance spent: the
	// visitor is told the mission does not exist here, which is the only one of
	// those they could not change by doing something.
	closed := day(1)
	state := missionState(missionSettings(0, nil, &closed), day(9), false, 99)

	assert.Equal(t, MissionOff, state)
}

func TestAWindowNotYetOpenBeatsAdmissionAndAllowance(t *testing.T) {
	opens := day(9)
	state := missionState(missionSettings(5, &opens, nil), day(1), false, 5)

	assert.Equal(t, MissionNotStarted, state)
}

func TestAClosedWindowBeatsAdmissionAndAllowance(t *testing.T) {
	opened, closed := day(1), day(5)
	state := missionState(missionSettings(5, &opened, &closed), day(9), false, 5)

	assert.Equal(t, MissionEnded, state)
}

func TestTheWindowsEndIsClosedAtTheInstantItself(t *testing.T) {
	// Half-open [from, to): the upper bound belongs to what comes after.
	opened, closed := day(1), day(5)
	state := missionState(missionSettings(5, &opened, &closed), closed, true, 0)

	assert.Equal(t, MissionEnded, state)
}

func TestNotAdmittedBeatsASpentAllowance(t *testing.T) {
	state := missionState(missionSettings(5, nil, nil), day(3), false, 5)

	assert.Equal(t, MissionNotAdmitted, state)
}

func TestASpentAllowanceIsReportedToAnAdmittedVisitor(t *testing.T) {
	state := missionState(missionSettings(5, nil, nil), day(3), true, 5)

	assert.Equal(t, MissionLimitReached, state)
}

func TestAnAdmittedVisitorWithAllowanceLeftMayClaim(t *testing.T) {
	state := missionState(missionSettings(5, nil, nil), day(3), true, 4)

	assert.Equal(t, MissionOpen, state)
}

func TestAnUnboundedWindowNeverStopsTheMission(t *testing.T) {
	state := missionState(missionSettings(1, nil, nil), day(9), true, 0)

	assert.Equal(t, MissionOpen, state)
}
