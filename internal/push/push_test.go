package push

import (
	"os"
	"testing"
	"time"

	"kolej-pwa/internal/timesync"
)

func TestMain(m *testing.M) {
	code := m.Run()
	// Sprzątanie tymczasowej bazy testowej tworzonej przez init() w katalogu pakietu
	if db != nil {
		_ = db.Close()
		db = nil
	}
	_ = os.RemoveAll("data")
	os.Exit(code)
}

func TestRouteWatchLifecycleAndAutoExpiry(t *testing.T) {
	now := timesync.GetWarsawNow()
	loc := now.Location()

	sub := PushSubscription{
		Endpoint: "https://push.test.local/unit-test-endpoint",
		Keys: Keys{
			P256dh: "test-p256dh-key",
			Auth:   "test-auth-key",
		},
	}

	// 1. Przeszłe okno czasowe powinno zostać odrzucone
	pastDate := now.Add(-48 * time.Hour).Format("2006-01-02")
	_, err := SaveRouteWatch(RouteWatchPayload{
		Subscription: sub,
		FromStation:  "Warszawa Młynów",
		ToStation:    "Legionowo",
		WatchDate:    pastDate,
		StartTime:    "15:00",
		EndTime:      "17:00",
		MinDelay:     5,
	})
	if err == nil {
		t.Fatalf("expected error for past time window, got nil")
	}

	// 2. Poprawne przyszłe okno (np. jutro) zapisuje się i zwraca na liście
	futureStart := now.Add(2 * time.Hour)
	futureEnd := now.Add(4 * time.Hour)
	created, err := SaveRouteWatch(RouteWatchPayload{
		Subscription: sub,
		FromStation:  "Warszawa Młynów",
		ToStation:    "Legionowo",
		WatchDate:    futureStart.Format("2006-01-02"),
		StartTime:    futureStart.Format("15:04"),
		EndTime:      futureEnd.Format("15:04"),
		MinDelay:     5,
	})
	if err != nil {
		t.Fatalf("expected successful SaveRouteWatch, got error: %v", err)
	}
	if created.ID <= 0 {
		t.Fatalf("expected valid created ID, got %d", created.ID)
	}
	defer DeleteRouteWatch(created.ID, sub.Endpoint)

	list := GetRouteWatchesByEndpoint(sub.Endpoint)
	found := false
	for _, item := range list {
		if item.ID == created.ID && item.FromStation == "Warszawa Młynów" && item.ToStation == "Legionowo" {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("created route watch not found in GetRouteWatchesByEndpoint")
	}

	// 3. Automatyczne zapominanie po minięciu czasu zakończenia
	afterEnd := futureEnd.In(loc).Add(10 * time.Minute)
	removed := CleanupExpiredRouteWatches(afterEnd)
	if removed < 1 {
		t.Fatalf("expected CleanupExpiredRouteWatches to remove expired watch, removed=%d", removed)
	}

	listAfter := GetRouteWatchesByEndpoint(sub.Endpoint)
	for _, item := range listAfter {
		if item.ID == created.ID {
			t.Fatalf("expected expired watch ID %d to be deleted automatically", created.ID)
		}
	}
}
