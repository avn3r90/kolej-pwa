package bilkom

import (
	"testing"
	"time"

	"kolej-pwa/internal/stations"
)

func TestIsCustomScheduleQuery(t *testing.T) {
	now := time.Date(2026, 12, 14, 21, 28, 0, 0, time.UTC)

	if isCustomScheduleQuery("21:28", "141220262128", now) {
		t.Fatalf("expected current live query not to be marked as custom schedule")
	}
	if !isCustomScheduleQuery("06:26", "151220260626", now) {
		t.Fatalf("expected tomorrow 06:26 query to be marked as custom schedule")
	}
	if !isCustomScheduleQuery("14:00", "141220261400", now) {
		t.Fatalf("expected today earlier time query to be marked as custom schedule")
	}
}

func TestGetFallbackBoardDoesNotPoisonCache(t *testing.T) {
	norm := stations.NormalizeStationName("Legionowo Przystanek")
	boardCacheMu.Lock()
	delete(LastStationBoardCache, norm)
	boardCacheMu.Unlock()

	fallback := getFallbackBoard("Legionowo Przystanek")
	if len(fallback) == 0 {
		t.Fatalf("expected synthetic fallback trains")
	}

	boardCacheMu.RLock()
	_, exists := LastStationBoardCache[norm]
	boardCacheMu.RUnlock()
	if exists {
		t.Fatalf("getFallbackBoard must not poison LastStationBoardCache with synthetic trains")
	}
}

func TestStationExtIDCache(t *testing.T) {
	stations.CacheStationExtID("Legionowo Przystanek", "A=1@O=Legionowo Przystanek@L=5102099@")
	if got := stations.GetCachedStationExtID("Legionowo Przystanek"); got != "5102099" {
		t.Fatalf("GetCachedStationExtID = %q, want 5102099", got)
	}
}

func TestFallbackDeduceLineKM(t *testing.T) {
	cases := []struct {
		dir string
		num string
		want string
	}{
		{"Warszawa Okęcie", "99842", "RL"},
		{"Góra Kalwaria", "99806", "RL"},
		{"Warszawa Zachodnia peron 9", "91606", "R90"},
		{"Warszawa Wileńska", "61234", "R6"},
	}
	for _, tc := range cases {
		if got := FallbackDeduceLine("KM", tc.dir, tc.num); got != tc.want {
			t.Fatalf("FallbackDeduceLine(KM, %q, %q) = %q, want %q", tc.dir, tc.num, got, tc.want)
		}
	}
}

func TestLineBadgeRegexNamedTrains(t *testing.T) {
	samples := []struct {
		html string
		want string
	}{
		{`title="RE1   KROSNO&lt;hr/&gt;Dostępne od Żyrardów"`, "RE1"},
		{`title="R90 &lt;hr/&gt;Koleje Mazowieckie"`, "R90"},
		{`title="RL &lt;hr/&gt;"`, "RL"},
		{`title="S30 &lt;hr/&gt;"`, "S30"},
	}
	for _, s := range samples {
		m := reLineBadge.FindStringSubmatch(s.html)
		if len(m) < 2 || m[1] != s.want {
			t.Fatalf("reLineBadge(%q) = %v, want %q", s.html, m, s.want)
		}
	}
}

func TestNormalizeBilkomLineBadge(t *testing.T) {
	if got := normalizeBilkomLineBadge("S30", "SKM", "Warszawa Lotnisko Chopina"); got != "S3" {
		t.Fatalf("expected S30 to Lotnisko Chopina before 2027-01-17 to normalize to S3, got %q", got)
	}
	if got := normalizeBilkomLineBadge("S30", "SKM", "Warszawa Targówek"); got != "S30" {
		t.Fatalf("expected S30 to Warszawa Targówek to stay S30, got %q", got)
	}
}

func TestAddMinutesHHMMAndStopIndex(t *testing.T) {
	if got := AddMinutesHHMM("14:55", 10); got != "15:05" {
		t.Fatalf("AddMinutesHHMM(14:55, 10) = %q, want 15:05", got)
	}
	if got := AddMinutesHHMM("14:55", 0); got != "14:55" {
		t.Fatalf("AddMinutesHHMM(14:55, 0) = %q, want 14:55", got)
	}

	stops := []TrainStop{
		{StationName: "Warszawa Zachodnia", Time: "14:20"},
		{StationName: "Legionowo Przystanek", Time: "14:46"},
		{StationName: "Legionowo", Time: "14:49"},
	}
	if idx := findStopIndexForStation(stops, "Legionowo Przystanek", "14:46"); idx != 1 {
		t.Fatalf("findStopIndexForStation = %d, want 1", idx)
	}
}
