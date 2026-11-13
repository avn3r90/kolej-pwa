package timesync

import (
	"math"
	"sync"
	"time"

	"github.com/beevik/ntp"
)

var (
	mu            sync.RWMutex
	lastNtpSync   time.Time
	offsetSeconds float64
	ntpSynced     bool
)

// Computes exact Poland CET/CEST timezone offset without external tzdata dependencies
func getPolandLocation(utc time.Time) *time.Location {
	year := utc.Year()

	// Last Sunday of March at 02:00 UTC (start of CEST / UTC+2)
	var lastMarDay int
	for d := 31; d >= 25; d-- {
		t := time.Date(year, time.March, d, 2, 0, 0, 0, time.UTC)
		if t.Weekday() == time.Sunday {
			lastMarDay = d
			break
		}
	}
	lastMarSun := time.Date(year, time.March, lastMarDay, 2, 0, 0, 0, time.UTC)

	// Last Sunday of October at 03:00 UTC (end of CEST / return to CET / UTC+1)
	var lastOctDay int
	for d := 31; d >= 25; d-- {
		t := time.Date(year, time.October, d, 3, 0, 0, 0, time.UTC)
		if t.Weekday() == time.Sunday {
			lastOctDay = d
			break
		}
	}
	lastOctSun := time.Date(year, time.October, lastOctDay, 3, 0, 0, 0, time.UTC)

	if (utc.Equal(lastMarSun) || utc.After(lastMarSun)) && utc.Before(lastOctSun) {
		return time.FixedZone("CEST", 2*3600)
	}
	return time.FixedZone("CET", 1*3600)
}

func syncNtpOffsetIfNeeded() float64 {
	mu.Lock()
	defer mu.Unlock()

	now := time.Now()
	if !lastNtpSync.IsZero() && now.Sub(lastNtpSync) < 10*time.Minute {
		return offsetSeconds
	}

	options := ntp.QueryOptions{Timeout: 600 * time.Millisecond}
	resp, err := ntp.QueryWithOptions("tempus1.gum.gov.pl", options)
	if err != nil {
		resp, err = ntp.QueryWithOptions("pool.ntp.org", options)
	}

	if err == nil && resp != nil {
		offsetSeconds = resp.ClockOffset.Seconds()
		ntpSynced = true
	} else if lastNtpSync.IsZero() {
		offsetSeconds = 0.0
		ntpSynced = false
	}
	lastNtpSync = now
	return offsetSeconds
}

func GetWarsawNow() time.Time {
	offset := syncNtpOffsetIfNeeded()
	corrected := time.Now().Add(time.Duration(offset * float64(time.Second)))
	utc := corrected.UTC()
	loc := getPolandLocation(utc)
	return utc.In(loc)
}

type TimePayload struct {
	Timestamp     float64 `json:"timestamp"`
	TimeStr       string  `json:"time_str"`
	DateStr       string  `json:"date_str"`
	FullISO       string  `json:"full_iso"`
	Timezone      string  `json:"timezone"`
	TzName        string  `json:"tz_name"`
	NtpSynced     bool    `json:"ntp_synced"`
	OffsetSeconds float64 `json:"offset_seconds"`
}

func GetTimePayload() TimePayload {
	warsawNow := GetWarsawNow()
	mu.RLock()
	offset := offsetSeconds
	synced := ntpSynced
	mu.RUnlock()

	roundedOffset := math.Round(offset*10000) / 10000
	zoneName, _ := warsawNow.Zone()

	return TimePayload{
		Timestamp:     float64(warsawNow.Unix()) + float64(warsawNow.Nanosecond())/1e9,
		TimeStr:       warsawNow.Format("15:04"),
		DateStr:       warsawNow.Format("2006-01-02"),
		FullISO:       warsawNow.Format(time.RFC3339),
		Timezone:      "Europe/Warsaw",
		TzName:        zoneName,
		NtpSynced:     synced,
		OffsetSeconds: roundedOffset,
	}
}
