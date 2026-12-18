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
