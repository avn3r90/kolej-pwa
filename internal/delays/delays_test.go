package delays

import (
	"testing"

	"kolej-pwa/internal/bilkom"
)

func TestIsFallbackBoard(t *testing.T) {
	if isFallbackBoard(nil) {
		t.Fatalf("empty slice must not be treated as fallback board")
	}

	fallbackOnly := []bilkom.DepartureTrain{
		{Line: "S1", IsFallback: true},
		{Line: "R1", IsFallback: true},
	}
	if !isFallbackBoard(fallbackOnly) {
		t.Fatalf("expected synthetic fallback trains to be detected")
	}

	mixed := []bilkom.DepartureTrain{
		{Line: "S1", IsFallback: true},
		{Line: "R1", IsFallback: false},
	}
	if isFallbackBoard(mixed) {
		t.Fatalf("board with live train must not be treated as fallback")
	}
}

func TestProjectDelaysToStations(t *testing.T) {
	link := "https://bilkom.pl/podroz/szczegoly?123"
	delayed := []DelayedTrain{
		{
			Carrier:       "KM 91602",
			TrainNumber:   "91602",
			Operator:      "KM",
			ScheduledTime: "09:10",
			EstimatedTime: "09:22",
			DelayMinutes:  12,
			DelayText:     "+12 min",
			Direction:     "Działdowo",
			Line:          "R9",
			Station:       "Warszawa Gdańska",
			DetailsLink:   &link,
		},
	}

	stationMap := map[string]StationDelaySummary{
		"Warszawa Gdańska": {
			StationName:     "Warszawa Gdańska",
			HasDelays:       true,
			TrainsCount:     1,
			MaxDelayMinutes: 12,
			MaxDelayText:    "+12 min",
			Trains:          delayed,
			DelayedLines:    []string{"R9"},
		},
		"Warszawa Zachodnia": {
			StationName: "Warszawa Zachodnia",
			HasDelays:   false,
		},
	}

	mockFetch := func(trainNum, detailsURL string) []bilkom.TrainStop {
		return []bilkom.TrainStop{
			{StationID: "1", StationName: "Warszawa Zachodnia", Time: "09:00"},
			{StationID: "2", StationName: "Warszawa Gdańska", Time: "09:10"},
			{StationID: "3", StationName: "Legionowo", Time: "09:28"},
			{StationID: "4", StationName: "Modlin", Time: "09:44", DelayMinutes: 10},
		}
	}

	projectDelaysToStations(delayed, stationMap, mockFetch)

	// Measured hub before Gdańska must not be overwritten
	if zach := stationMap["Warszawa Zachodnia"]; zach.IsProjected || zach.TrainsCount != 0 {
		t.Fatalf("measured hub Warszawa Zachodnia should not be overwritten by projection: %+v", zach)
	}

	// Upcoming stop Legionowo should receive projected +12 min delay
	leg, ok := stationMap["Legionowo"]
	if !ok || !leg.IsProjected || leg.TrainsCount != 1 || leg.MaxDelayMinutes != 12 {
		t.Fatalf("expected projected delay on Legionowo, got %+v (ok=%v)", leg, ok)
	}
	if leg.Trains[0].EstimatedTime != "09:40" || leg.Trains[0].SourceStation != "Warszawa Gdańska" {
		t.Fatalf("unexpected projected train details on Legionowo: %+v", leg.Trains[0])
	}

	// Upcoming stop Modlin has explicit DelayMinutes=10 from stop details
	modlin, ok := stationMap["Modlin"]
	if !ok || !modlin.IsProjected || modlin.MaxDelayMinutes != 10 || modlin.Trains[0].EstimatedTime != "09:54" {
		t.Fatalf("expected explicit stop delay 10 on Modlin, got %+v (ok=%v)", modlin, ok)
	}
}
