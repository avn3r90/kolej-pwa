package watcher

import (
	"fmt"
	"log"
	"runtime"
	"runtime/debug"
	"strings"
	"sync"
	"time"

	"kolej-pwa/internal/bilkom"
	"kolej-pwa/internal/disruptions"
	"kolej-pwa/internal/lines"
	"kolej-pwa/internal/timesync"
)

type DiscoveredLine struct {
	ID              string `json:"id"`
	Operator        string `json:"operator"`
	Name            string `json:"name"`
	FirstSeen       string `json:"first_seen"`
	SampleDirection string `json:"sample_direction"`
}

type ScheduleStatus struct {
	LastChecked           string                   `json:"last_checked"`
	LastLookaheadChecked  string                   `json:"last_lookahead_checked"`
	CatalogVersion        lines.CatalogVersion     `json:"catalog_version"`
	ActiveDiscoveredLines []string                 `json:"active_discovered_lines"`
	TotalLinesMonitored   int                      `json:"total_lines_monitored"`
	ScheduleAlertsCount   int                      `json:"schedule_alerts_count"`
	ScheduleAlerts        []disruptions.Disruption `json:"schedule_alerts"`
	DetectedDrifts        []lines.ScheduleDrift    `json:"detected_drifts"`
}

type StopsFetcher func(detailsURL string) ([]bilkom.TrainStop, error)

var (
	watcherMu            sync.RWMutex
	discoveredLines      = make(map[string]DiscoveredLine)
	lastDiscoveryTime    = "Jeszcze nie uruchomiono"
	lastLookaheadTime    = "Jeszcze nie uruchomiono"
	lastSpotCheckAt      time.Time
	timetableAlerts      []disruptions.Disruption

	hubStations = []struct {
		ID   string
		Name string
	}{
		{"5100067", "Warszawa Zachodnia"},
		{"5100172", "Warszawa Gdańska"},
		{"5100066", "Warszawa Wschodnia"},
		{"5100065", "Warszawa Centralna"},
	}
)

// AnalyzeStationTrains inspects a station departure list for unknown lines, new directions,
// and optional stop-level route deviations.
func AnalyzeStationTrains(trains []bilkom.DepartureTrain, hubName string, horizon string, checkStops bool, fetchStops StopsFetcher) {
	checkedLineStops := make(map[string]bool)

	for _, t := range trains {
		line := strings.ToUpper(strings.TrimSpace(t.Line))
		op := strings.ToUpper(strings.TrimSpace(t.Operator))
		dir := strings.TrimSpace(t.Direction)

		if line == "" || (op != "SKM" && op != "KM") || line == "OTHER" || line == "POCIĄG" {
			continue
		}

		watcherMu.Lock()
		if _, exists := discoveredLines[line]; !exists {
			discoveredLines[line] = DiscoveredLine{
				ID:              line,
				Operator:        op,
				Name:            "Linia " + line,
				FirstSeen:       timesync.GetWarsawNow().Format("2006-01-02 15:04"),
				SampleDirection: dir,
			}
		}
		watcherMu.Unlock()

		_, lineKnown := lines.GetLineByID(line)
		dirKnown := lineKnown && lines.HasKnownDirection(line, dir)

		var stopNames []string
		if (!lineKnown || !dirKnown || (checkStops && !checkedLineStops[line])) && fetchStops != nil && t.DetailsLink != nil && *t.DetailsLink != "" {
			checkedLineStops[line] = true
			if stops, err := fetchStops(*t.DetailsLink); err == nil && len(stops) > 0 {
				for _, st := range stops {
					if st.StationName != "" {
						stopNames = append(stopNames, st.StationName)
					}
				}
			}
		}

		if !lineKnown {
			promoted, occ := lines.RecordObservedDirection(line, op, dir, hubName, stopNames, horizon)
			details := fmt.Sprintf("Nowa linia %s (%s) na %s ➔ %s (wystąpień: %d)", line, op, hubName, dir, occ)
			lines.RecordScheduleDrift(line, op, "new_line", dir, details, horizon, promoted)
			if promoted {
				log.Printf("[watcher] PROMOTED new line %s (%s) -> %s [%s]", line, op, dir, horizon)
			}
			continue
		}

		if !dirKnown && dir != "" {
			promoted, occ := lines.RecordObservedDirection(line, op, dir, hubName, stopNames, horizon)
			details := fmt.Sprintf("Nowy kierunek z %s o %s (wystąpień: %d/%d)", hubName, t.ScheduledTime, occ, lines.PromotionThreshold)
			lines.RecordScheduleDrift(line, op, "new_direction", dir, details, horizon, promoted)
			if promoted {
				log.Printf("[watcher] PROMOTED new direction for %s: %s [%s]", line, dir, horizon)
			}
			continue
		}

		// Spot-check intermediate stops for known lines to catch detours
		if len(stopNames) > 0 {
			var missing []string
			for _, stName := range stopNames {
				if !lines.HasKnownStationOnLine(line, stName) {
					missing = append(missing, stName)
				}
			}
			if len(missing) > 0 {
				details := fmt.Sprintf("Nowe postoje na trasie (%s): %s", hubName, strings.Join(missing, ", "))
				lines.RecordScheduleDrift(line, op, "route_deviation", dir, details, horizon, false)
			}
		}
	}
}

func ScanAndDiscoverLines() {
	now := timesync.GetWarsawNow()
	watcherMu.RLock()
	doSpotStops := lastSpotCheckAt.IsZero() || now.Sub(lastSpotCheckAt) >= 6*time.Hour
	watcherMu.RUnlock()

	for _, hub := range hubStations {
		trains, err := bilkom.FetchStationBoard(hub.ID, hub.Name, false, "", "")
		if err == nil {
			AnalyzeStationTrains(trains, hub.Name, "live", doSpotStops, bilkom.FetchTrainStops)
		}
	}

	if doSpotStops {
		watcherMu.Lock()
		lastSpotCheckAt = now
		watcherMu.Unlock()
	}

	allDisruptions := disruptions.GetAllDisruptions()
	var scheduleRelated []disruptions.Disruption
	for _, d := range allDisruptions {
		comb := strings.ToLower(d.Title + " " + d.Description)
		for _, kw := range []string{"rozkład", "rozklad", "zmiana organizacji", "linia okazjonalna", "specjaln", "zastępcz"} {
			if strings.Contains(comb, kw) {
				scheduleRelated = append(scheduleRelated, d)
				break
			}
		}
	}

	watcherMu.Lock()
	if len(scheduleRelated) > 10 {
		timetableAlerts = scheduleRelated[:10]
	} else {
		timetableAlerts = scheduleRelated
	}
	lastDiscoveryTime = now.Format("2006-01-02 15:04:05")
	watcherMu.Unlock()
	runtime.GC()
	debug.FreeOSMemory()
}

// RunLookaheadScan queries Bilkom for D+3 and D+7 future timetables at 08:00 morning peak
// to detect upcoming route or line changes before they take effect.
func RunLookaheadScan() {
	now := timesync.GetWarsawNow()
	horizons := []struct {
		Label string
		Days  int
	}{
		{"D+3", 3},
		{"D+7", 7},
	}

	for _, h := range horizons {
		targetDate := now.AddDate(0, 0, h.Days)
		qDate := targetDate.Format("02012006") + "0800"
		for _, hub := range hubStations {
			trains, err := bilkom.FetchStationBoard(hub.ID, hub.Name, false, "08:00", qDate)
			if err == nil {
				AnalyzeStationTrains(trains, hub.Name, h.Label, true, bilkom.FetchTrainStops)
			}
			time.Sleep(500 * time.Millisecond)
		}
	}

	watcherMu.Lock()
	lastLookaheadTime = now.Format("2006-01-02 15:04:05")
	watcherMu.Unlock()
	log.Printf("[watcher] Completed look-ahead scan (D+3, D+7) at %s", lastLookaheadTime)
	runtime.GC()
	debug.FreeOSMemory()
}

func GetScheduleStatus() ScheduleStatus {
	watcherMu.RLock()
	lastDisc := lastDiscoveryTime
	lastLook := lastLookaheadTime
	alerts := make([]disruptions.Disruption, len(timetableAlerts))
	copy(alerts, timetableAlerts)
	active := make([]string, 0, len(discoveredLines))
	for k := range discoveredLines {
		active = append(active, k)
	}
	watcherMu.RUnlock()

	return ScheduleStatus{
		LastChecked:           lastDisc,
		LastLookaheadChecked:  lastLook,
		CatalogVersion:        lines.GetCatalogVersion(),
		ActiveDiscoveredLines: active,
		TotalLinesMonitored:   len(active),
		ScheduleAlertsCount:   len(alerts),
		ScheduleAlerts:        alerts,
		DetectedDrifts:        lines.GetRecentDrifts(25),
	}
}

func StartLineWatcherWorker() {
	// Live scan every 30 minutes
	go func() {
		time.Sleep(30 * time.Second)
		ScanAndDiscoverLines()
		ticker := time.NewTicker(30 * time.Minute)
		for range ticker.C {
			ScanAndDiscoverLines()
		}
	}()

	// Nightly look-ahead scan (D+3 and D+7) around 03:00 Warsaw time + initial run 2m after startup
	go func() {
		time.Sleep(2 * time.Minute)
		RunLookaheadScan()

		for {
			now := timesync.GetWarsawNow()
			nextRun := time.Date(now.Year(), now.Month(), now.Day(), 3, 0, 0, 0, now.Location())
			if !nextRun.After(now) {
				nextRun = nextRun.Add(24 * time.Hour)
			}
			time.Sleep(time.Until(nextRun))
			RunLookaheadScan()
		}
	}()
}
