package watcher

import (
	"path/filepath"
	"testing"

	"kolej-pwa/internal/bilkom"
	"kolej-pwa/internal/lines"
)

func TestAnalyzeStationTrainsDetectsDriftAndPromotes(t *testing.T) {
	tmpDB := filepath.Join(t.TempDir(), "test_watcher.db")
	if err := lines.InitOverlayDB(tmpDB); err != nil {
		t.Fatalf("InitOverlayDB failed: %v", err)
	}
	t.Cleanup(lines.CloseOverlayDB)

	link := "https://bilkom.pl/podroz/szczegoly?id=123"
	mockStops := func(u string) ([]bilkom.TrainStop, error) {
		return []bilkom.TrainStop{
			{StationName: "Warszawa Zachodnia"},
			{StationName: "Pruszków"},
			{StationName: "Brwinów Testowy"},
		}, nil
	}

	// Simulate 3 trains on S1 going to an unknown direction
	trains := []bilkom.DepartureTrain{
		{Operator: "SKM", Line: "S1", Direction: "Brwinów Testowy", ScheduledTime: "08:05", DetailsLink: &link},
		{Operator: "SKM", Line: "S1", Direction: "Brwinów Testowy", ScheduledTime: "08:35", DetailsLink: &link},
		{Operator: "SKM", Line: "S1", Direction: "Brwinów Testowy", ScheduledTime: "09:05", DetailsLink: &link},
	}

	AnalyzeStationTrains(trains, "Warszawa Zachodnia", "D+7", true, mockStops)

	if !lines.HasKnownDirection("S1", "Brwinów Testowy") {
		t.Fatalf("expected Brwinów Testowy to be promoted for S1 after 3 observations")
	}

	drifts := lines.GetRecentDrifts(10)
	if len(drifts) == 0 {
		t.Fatalf("expected recorded drift in SQLite")
	}
	if drifts[0].LineID != "S1" || drifts[0].Horizon != "D+7" || !drifts[0].Promoted {
		t.Fatalf("unexpected drift record: %+v", drifts[0])
	}
}
