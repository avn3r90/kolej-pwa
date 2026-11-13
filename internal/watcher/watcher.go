package watcher

import (
	"strings"
	"sync"
	"time"

	"kolej-pwa/internal/bilkom"
	"kolej-pwa/internal/disruptions"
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
	LastChecked           string                  `json:"last_checked"`
	ActiveDiscoveredLines []string                `json:"active_discovered_lines"`
	TotalLinesMonitored   int                     `json:"total_lines_monitored"`
	ScheduleAlertsCount   int                     `json:"schedule_alerts_count"`
	ScheduleAlerts        []disruptions.Disruption `json:"schedule_alerts"`
}

var (
	watcherMu         sync.RWMutex
	discoveredLines   = make(map[string]DiscoveredLine)
	lastDiscoveryTime = "Jeszcze nie uruchomiono"
	timetableAlerts   []disruptions.Disruption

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

func ScanAndDiscoverLines() {
	foundLines := make(map[string]bool)

	for _, hub := range hubStations {
		trains, err := bilkom.FetchStationBoard(hub.ID, hub.Name, false, "", "")
		if err == nil {
			for _, t := range trains {
				line := t.Line
				op := t.Operator
				if line != "" && (op == "SKM" || op == "KM") && line != "OTHER" && line != "POCIĄG" {
					foundLines[line] = true
					watcherMu.Lock()
					if _, exists := discoveredLines[line]; !exists {
						discoveredLines[line] = DiscoveredLine{
							ID:              line,
							Operator:        op,
							Name:            "Linia " + line,
							FirstSeen:       timesync.GetWarsawNow().Format("2006-01-02 15:04"),
							SampleDirection: t.Direction,
						}
					}
					watcherMu.Unlock()
				}
			}
		}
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
	lastDiscoveryTime = timesync.GetWarsawNow().Format("2006-01-02 15:04:05")
	watcherMu.Unlock()
}

func GetScheduleStatus() ScheduleStatus {
	watcherMu.RLock()
	defer watcherMu.RUnlock()

	var active []string
	for k := range discoveredLines {
		active = append(active, k)
	}

	return ScheduleStatus{
		LastChecked:           lastDiscoveryTime,
		ActiveDiscoveredLines: active,
		TotalLinesMonitored:   len(discoveredLines),
		ScheduleAlertsCount:   len(timetableAlerts),
		ScheduleAlerts:        timetableAlerts,
	}
}

func StartLineWatcherWorker() {
	go func() {
		// Delayed first run to allow server to bind first
		time.Sleep(30 * time.Second)
		ScanAndDiscoverLines()
		ticker := time.NewTicker(30 * time.Minute)
		for range ticker.C {
			ScanAndDiscoverLines()
		}
	}()
}
