package delays

import (
	"fmt"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"kolej-pwa/internal/bilkom"
	"kolej-pwa/internal/disruptions"
	"kolej-pwa/internal/stations"
	"kolej-pwa/internal/timesync"
)

type DelayedTrain struct {
	Carrier       string  `json:"carrier"`
	TrainNumber   string  `json:"train_number"`
	Operator      string  `json:"operator"`
	ScheduledTime string  `json:"scheduled_time"`
	EstimatedTime string  `json:"estimated_time"`
	DelayMinutes  int     `json:"delay_minutes"`
	DelayText     string  `json:"delay_text"`
	Direction     string  `json:"direction"`
	Platform      *string `json:"platform"`
	Track         *string `json:"track"`
	Line          string  `json:"line"`
	Station       string  `json:"station,omitempty"`
	DetailsLink   *string `json:"details_link,omitempty"`
	IsProjected   bool    `json:"is_projected,omitempty"`
	SourceStation string  `json:"source_station,omitempty"`
}

type DelayedLineSummary struct {
	Line         string         `json:"line"`
	Operator     string         `json:"operator"`
	DelayMinutes int            `json:"delay_minutes"`
	DelayText    string         `json:"delay_text"`
	Title        string         `json:"title"`
	TrainsCount  int            `json:"trains_count"`
	Trains       []DelayedTrain `json:"trains"`
}

type StationDelaySummary struct {
	StationName     string         `json:"station_name"`
	StationID       string         `json:"station_id,omitempty"`
	HasDelays       bool           `json:"has_delays"`
	TrainsCount     int            `json:"trains_count"`
	MaxDelayMinutes int            `json:"max_delay_minutes"`
	MaxDelayText    string         `json:"max_delay_text"`
	Trains          []DelayedTrain `json:"trains"`
	DelayedLines    []string       `json:"delayed_lines"`
	IsProjected     bool           `json:"is_projected,omitempty"`
}

type NetworkDelaysSummary struct {
	HasDelays          bool                           `json:"has_delays"`
	TotalDelayedLines  int                            `json:"total_delayed_lines"`
	TotalDelayedTrains int                            `json:"total_delayed_trains"`
	MaxDelayMinutes    int                            `json:"max_delay_minutes"`
	MaxDelayText       string                         `json:"max_delay_text"`
	UpdatedAt          string                         `json:"updated_at"`
	RefreshIntervalSec int                            `json:"refresh_interval_sec"`
	DelayedLines       []DelayedLineSummary           `json:"delayed_lines"`
	GeneralDisruptions []disruptions.Disruption       `json:"general_disruptions"`
	ByStation          map[string]StationDelaySummary `json:"by_station"`
	Stations           []StationDelaySummary          `json:"stations"`
	DelayedTrains      []DelayedTrain                 `json:"delayed_trains"`
}

var keyHubs = []struct {
	Name string
	ID   string
}{
	{"Warszawa Zachodnia", "5100067"},
	{"Warszawa Centralna", "5100065"},
	{"Warszawa Wschodnia", "5100066"},
	{"Warszawa Gdańska", "5100172"},
}

var (
	lastSummaryMu   sync.RWMutex
	lastSummary     *NetworkDelaysSummary
	lastSummaryTime time.Time

	stationDelaysCacheMu sync.RWMutex
	lastStationDelays    = make(map[string]StationDelaySummary)

	trainStopsCacheMu sync.RWMutex
	trainStopsCache   = make(map[string]cachedTrainRoute)
)

type cachedTrainRoute struct {
	stops     []bilkom.TrainStop
	fetchedAt time.Time
}

const (
	maxTrainStopsCacheSize = 250
	trainStopsCacheTTL     = 4 * time.Hour
)

func GetComprehensiveDelaysSummary() NetworkDelaysSummary {
	var wg sync.WaitGroup
	var mu sync.Mutex
	var successfulHubs int32

	allDelayedTrains := make([]DelayedTrain, 0)
	stationDelayMap := make(map[string]StationDelaySummary)
	seenTrainKeys := make(map[string]bool)

	for _, hub := range keyHubs {
		wg.Add(1)
		go func(hName, hID string) {
			defer wg.Done()
			trains, err := bilkom.FetchStationBoard(hID, hName, false, "", "")
			if err != nil || len(trains) == 0 || isFallbackBoard(trains) {
				return
			}
			atomic.AddInt32(&successfulHubs, 1)

			var hubDelayed []DelayedTrain
			var hubLines []string
			hubSeenLines := make(map[string]bool)
			hubMaxDelay := 0

			for _, t := range trains {
				if t.DelayMinutes > 0 || t.IsLate {
					delayMin := t.DelayMinutes
					if delayMin <= 0 {
						delayMin = 1
					}
					if delayMin > hubMaxDelay {
						hubMaxDelay = delayMin
					}
					cleanCarrier := t.Carrier
					if t.TrainNumber != "" {
						cleanCarrier = strings.TrimSpace(strings.TrimSuffix(cleanCarrier, t.TrainNumber))
					}
					if cleanCarrier == "" {
						cleanCarrier = t.Operator
					}

					dt := DelayedTrain{
						Carrier:       cleanCarrier,
						TrainNumber:   t.TrainNumber,
						Operator:      t.Operator,
						ScheduledTime: t.ScheduledTime,
						EstimatedTime: t.EstimatedTime,
						DelayMinutes:  delayMin,
						DelayText:     fmt.Sprintf("+%d min", delayMin),
						Direction:     t.Direction,
						Platform:      t.Platform,
						Track:         t.Track,
						Line:          t.Line,
						Station:       hName,
						DetailsLink:   t.DetailsLink,
					}
					hubDelayed = append(hubDelayed, dt)

					if !hubSeenLines[t.Line] && t.Line != "" {
						hubSeenLines[t.Line] = true
						hubLines = append(hubLines, t.Line)
					}
				}
			}

			hubSummary := StationDelaySummary{
				StationName:     hName,
				StationID:       hID,
				HasDelays:       len(hubDelayed) > 0,
				TrainsCount:     len(hubDelayed),
				MaxDelayMinutes: hubMaxDelay,
				MaxDelayText:    fmt.Sprintf("+%d min", hubMaxDelay),
				Trains:          hubDelayed,
				DelayedLines:    hubLines,
			}

			mu.Lock()
			stationDelayMap[hName] = hubSummary
			for _, dt := range hubDelayed {
				trainKey := fmt.Sprintf("%s_%s_%s", dt.TrainNumber, dt.ScheduledTime, dt.Direction)
				if !seenTrainKeys[trainKey] {
					seenTrainKeys[trainKey] = true
					allDelayedTrains = append(allDelayedTrains, dt)
				}
			}
			mu.Unlock()
		}(hub.Name, hub.ID)
	}

	wg.Wait()

	// Sort delayed trains by delay descending
	sort.Slice(allDelayedTrains, func(i, j int) bool {
		return allDelayedTrains[i].DelayMinutes > allDelayedTrains[j].DelayMinutes
	})

	// Aggregate by line
	lineGroup := make(map[string]*DelayedLineSummary)
	maxDelay := 0

	for _, dt := range allDelayedTrains {
		if dt.DelayMinutes > maxDelay {
			maxDelay = dt.DelayMinutes
		}
		if entry, ok := lineGroup[dt.Line]; ok {
			entry.TrainsCount++
			entry.Trains = append(entry.Trains, dt)
			if dt.DelayMinutes > entry.DelayMinutes {
				entry.DelayMinutes = dt.DelayMinutes
				entry.DelayText = fmt.Sprintf("+%d min", dt.DelayMinutes)
				entry.Title = fmt.Sprintf("Linia %s: opóźnienie do %s", dt.Line, entry.DelayText)
			}
		} else {
			op := dt.Operator
			if op == "" {
				if strings.HasPrefix(dt.Line, "S") {
					op = "SKM"
				} else {
					op = "KM"
				}
			}
			lineGroup[dt.Line] = &DelayedLineSummary{
				Line:         dt.Line,
				Operator:     op,
				DelayMinutes: dt.DelayMinutes,
				DelayText:    fmt.Sprintf("+%d min", dt.DelayMinutes),
				Title:        fmt.Sprintf("Linia %s: opóźnienie do +%d min", dt.Line, dt.DelayMinutes),
				TrainsCount:  1,
				Trains:       []DelayedTrain{dt},
			}
		}
	}

	delayedLines := make([]DelayedLineSummary, 0)
	for _, l := range lineGroup {
		delayedLines = append(delayedLines, *l)
	}
	sort.Slice(delayedLines, func(i, j int) bool {
		return delayedLines[i].DelayMinutes > delayedLines[j].DelayMinutes
	})

	projectDelaysToStations(allDelayedTrains, stationDelayMap, fetchStopsWithCache)

	stationList := make([]StationDelaySummary, 0)
	for _, s := range stationDelayMap {
		stationList = append(stationList, s)
	}
	sort.Slice(stationList, func(i, j int) bool {
		if stationList[i].IsProjected != stationList[j].IsProjected {
			return !stationList[i].IsProjected
		}
		if stationList[i].MaxDelayMinutes == stationList[j].MaxDelayMinutes {
			return stationList[i].TrainsCount > stationList[j].TrainsCount
		}
		return stationList[i].MaxDelayMinutes > stationList[j].MaxDelayMinutes
	})

	genDisruptions := disruptions.GetAllDisruptions()
	if genDisruptions == nil {
		genDisruptions = []disruptions.Disruption{}
	}

	lastSummaryMu.RLock()
	prev := lastSummary
	prevTime := lastSummaryTime
	lastSummaryMu.RUnlock()

	// If refresh returned 0 delayed trains but we had valid recent delays (within 5 minutes) and some hubs timed out/failed, retain previous summary
	if len(allDelayedTrains) == 0 && prev != nil && prev.TotalDelayedTrains > 0 && time.Since(prevTime) < 5*time.Minute && successfulHubs < 3 {
		res := *prev
		res.UpdatedAt = timesync.GetWarsawNow().Format("15:04:05")
		return res
	}

	res := NetworkDelaysSummary{
		HasDelays:          len(allDelayedTrains) > 0,
		TotalDelayedLines:  len(delayedLines),
		TotalDelayedTrains: len(allDelayedTrains),
		MaxDelayMinutes:    maxDelay,
		MaxDelayText:       fmt.Sprintf("+%d min", maxDelay),
		UpdatedAt:          timesync.GetWarsawNow().Format("15:04:05"),
		RefreshIntervalSec: 60,
		DelayedLines:       delayedLines,
		GeneralDisruptions: genDisruptions,
		ByStation:          stationDelayMap,
		Stations:           stationList,
		DelayedTrains:      allDelayedTrains,
	}

	if len(allDelayedTrains) > 0 || successfulHubs >= 3 {
		lastSummaryMu.Lock()
		lastSummary = &res
		lastSummaryTime = time.Now()
		lastSummaryMu.Unlock()
	}

	return res
}

func fetchStopsWithCache(trainNumber, detailsURL string) []bilkom.TrainStop {
	if detailsURL == "" {
		return nil
	}
	key := trainNumber
	if key == "" {
		key = detailsURL
	}

	trainStopsCacheMu.RLock()
	if entry, ok := trainStopsCache[key]; ok && time.Since(entry.fetchedAt) < trainStopsCacheTTL {
		trainStopsCacheMu.RUnlock()
		return entry.stops
	}
	trainStopsCacheMu.RUnlock()

	stops, err := bilkom.FetchTrainStops(detailsURL)
	if err != nil || len(stops) == 0 {
		return nil
	}

	trainStopsCacheMu.Lock()
	if len(trainStopsCache) >= maxTrainStopsCacheSize {
		now := time.Now()
		var oldestKey string
		var oldestTime time.Time
		for k, v := range trainStopsCache {
			if now.Sub(v.fetchedAt) >= trainStopsCacheTTL {
				delete(trainStopsCache, k)
			} else if oldestKey == "" || v.fetchedAt.Before(oldestTime) {
				oldestKey = k
				oldestTime = v.fetchedAt
			}
		}
		if len(trainStopsCache) >= maxTrainStopsCacheSize && oldestKey != "" {
			delete(trainStopsCache, oldestKey)
		}
	}
	trainStopsCache[key] = cachedTrainRoute{
		stops:     stops,
		fetchedAt: time.Now(),
	}
	trainStopsCacheMu.Unlock()

	return stops
}

func findHubStopIndex(stops []bilkom.TrainStop, hubName, schedTime string) int {
	normHub := stations.NormalizeStationName(hubName)
	firstMatch := -1
	for i, st := range stops {
		if stations.NormalizeStationName(st.StationName) == normHub {
			if firstMatch < 0 {
				firstMatch = i
			}
			if schedTime != "" && (st.Time == schedTime || (st.DepartureTime != nil && *st.DepartureTime == schedTime) || (st.ArrivalTime != nil && *st.ArrivalTime == schedTime)) {
				return i
			}
		}
	}
	return firstMatch
}

func pickStopTime(st bilkom.TrainStop) string {
	if st.DepartureTime != nil && *st.DepartureTime != "" {
		return *st.DepartureTime
	}
	if st.ArrivalTime != nil && *st.ArrivalTime != "" {
		return *st.ArrivalTime
	}
	return st.Time
}

func addMinutesHHMM(hhmm string, addMin int) string {
	if hhmm == "" || hhmm == "--:--" {
		return hhmm
	}
	t, err := time.Parse("15:04", hhmm)
	if err != nil {
		return hhmm
	}
	return t.Add(time.Duration(addMin) * time.Minute).Format("15:04")
}

func projectDelaysToStations(
	delayedTrains []DelayedTrain,
	stationMap map[string]StationDelaySummary,
	fetchFn func(trainNumber, detailsURL string) []bilkom.TrainStop,
) {
	if len(delayedTrains) == 0 || fetchFn == nil {
		return
	}

	measuredNorms := make(map[string]bool, len(stationMap))
	for name := range stationMap {
		measuredNorms[stations.NormalizeStationName(name)] = true
	}

	type trainStopsPair struct {
		train DelayedTrain
		stops []bilkom.TrainStop
	}

	// Limit per-cycle stop lookups to keep Bilkom requests and RAM bounded
	maxTrains := len(delayedTrains)
	if maxTrains > 20 {
		maxTrains = 20
	}

	results := make([]trainStopsPair, maxTrains)
	sem := make(chan struct{}, 4)
	var wg sync.WaitGroup

	for i := 0; i < maxTrains; i++ {
		dt := delayedTrains[i]
		if dt.DetailsLink == nil || *dt.DetailsLink == "" {
			continue
		}
		wg.Add(1)
		go func(idx int, tr DelayedTrain) {
			defer wg.Done()
			sem <- struct{}{}
			stops := fetchFn(tr.TrainNumber, *tr.DetailsLink)
			<-sem
			results[idx] = trainStopsPair{train: tr, stops: stops}
		}(i, dt)
	}
	wg.Wait()

	type projBucket struct {
		stationName string
		stationID   string
		trainsByNum map[string]DelayedTrain
	}
	projected := make(map[string]*projBucket)

	for _, pair := range results {
		if len(pair.stops) == 0 {
			continue
		}
		dt := pair.train
		hubIdx := findHubStopIndex(pair.stops, dt.Station, dt.ScheduledTime)
		if hubIdx < 0 || hubIdx+1 >= len(pair.stops) {
			continue
		}

		for i := hubIdx + 1; i < len(pair.stops); i++ {
			st := pair.stops[i]
			normSt := stations.NormalizeStationName(st.StationName)
			if normSt == "" || measuredNorms[normSt] {
				continue
			}

			dMin := dt.DelayMinutes
			if st.DelayMinutes > 0 {
				dMin = st.DelayMinutes
			}
			if dMin <= 0 {
				continue
			}

			sched := pickStopTime(st)
			est := addMinutesHHMM(sched, dMin)
			projTrain := DelayedTrain{
				Carrier:       dt.Carrier,
				TrainNumber:   dt.TrainNumber,
				Operator:      dt.Operator,
				ScheduledTime: sched,
				EstimatedTime: est,
				DelayMinutes:  dMin,
				DelayText:     fmt.Sprintf("+%d min", dMin),
				Direction:     dt.Direction,
				Platform:      st.Platform,
				Track:         st.Track,
				Line:          dt.Line,
				Station:       st.StationName,
				DetailsLink:   dt.DetailsLink,
				IsProjected:   true,
				SourceStation: dt.Station,
			}

			bucket, ok := projected[normSt]
			if !ok {
				bucket = &projBucket{
					stationName: st.StationName,
					stationID:   st.StationID,
					trainsByNum: make(map[string]DelayedTrain),
				}
				projected[normSt] = bucket
			}

			tKey := dt.TrainNumber
			if tKey == "" {
				tKey = fmt.Sprintf("%s_%s_%s", dt.Line, sched, dt.Direction)
			}
			if prev, exists := bucket.trainsByNum[tKey]; !exists || projTrain.DelayMinutes > prev.DelayMinutes {
				bucket.trainsByNum[tKey] = projTrain
			}
		}
	}

	for _, bucket := range projected {
		trains := make([]DelayedTrain, 0, len(bucket.trainsByNum))
		seenLines := make(map[string]bool)
		linesList := make([]string, 0)
		maxDelay := 0

		for _, tr := range bucket.trainsByNum {
			trains = append(trains, tr)
			if tr.DelayMinutes > maxDelay {
				maxDelay = tr.DelayMinutes
			}
			if tr.Line != "" && !seenLines[tr.Line] {
				seenLines[tr.Line] = true
				linesList = append(linesList, tr.Line)
			}
		}

		sort.Slice(trains, func(i, j int) bool {
			if trains[i].DelayMinutes == trains[j].DelayMinutes {
				return trains[i].ScheduledTime < trains[j].ScheduledTime
			}
			return trains[i].DelayMinutes > trains[j].DelayMinutes
		})
		sort.Strings(linesList)

		stationMap[bucket.stationName] = StationDelaySummary{
			StationName:     bucket.stationName,
			StationID:       bucket.stationID,
			HasDelays:       len(trains) > 0,
			TrainsCount:     len(trains),
			MaxDelayMinutes: maxDelay,
			MaxDelayText:    fmt.Sprintf("+%d min", maxDelay),
			Trains:          trains,
			DelayedLines:    linesList,
			IsProjected:     true,
		}
	}
}

func isFallbackBoard(trains []bilkom.DepartureTrain) bool {
	if len(trains) == 0 {
		return false
	}
	for _, t := range trains {
		if !t.IsFallback {
			return false
		}
	}
	return true
}

func lookupProjectedStationDelays(stationName string) (StationDelaySummary, bool) {
	norm := stations.NormalizeStationName(stationName)
	if norm == "" {
		return StationDelaySummary{}, false
	}
	lastSummaryMu.RLock()
	prev := lastSummary
	lastSummaryMu.RUnlock()
	if prev == nil {
		return StationDelaySummary{}, false
	}
	for _, st := range prev.Stations {
		if st.HasDelays && stations.NormalizeStationName(st.StationName) == norm {
			return st, true
		}
	}
	return StationDelaySummary{}, false
}

func FetchStationDelays(stationName, stationID string) StationDelaySummary {
	targetID := stations.ExtractExtID(stationID)
	targetName := stationName

	if targetID == "" && stationName != "" {
		stList, err := stations.SearchStations(stationName)
		if err == nil && len(stList) > 0 {
			targetID = stations.ExtractExtID(stList[0].ID)
			if targetID == "" && stList[0].ExtID != nil {
				targetID = *stList[0].ExtID
			}
			targetName = stList[0].Name
		}
	}

	trains, err := bilkom.FetchStationBoard(targetID, targetName, false, "", "")
	if err != nil || len(trains) == 0 || isFallbackBoard(trains) {
		norm := stations.NormalizeStationName(targetName)
		stationDelaysCacheMu.RLock()
		cached, ok := lastStationDelays[norm]
		stationDelaysCacheMu.RUnlock()
		if ok {
			return cached
		}

		if proj, ok := lookupProjectedStationDelays(targetName); ok {
			return proj
		}

		return StationDelaySummary{
			StationName:  targetName,
			StationID:    targetID,
			HasDelays:    false,
			Trains:       []DelayedTrain{},
			DelayedLines: []string{},
		}
	}

	delayedTrains := make([]DelayedTrain, 0)
	delayedLines := make([]string, 0)
	seenLines := make(map[string]bool)
	maxDelay := 0

	for _, t := range trains {
		if t.DelayMinutes > 0 || t.IsLate {
			dMin := t.DelayMinutes
			if dMin <= 0 {
				dMin = 1
			}
			if dMin > maxDelay {
				maxDelay = dMin
			}

			cleanCarrier := t.Carrier
			if t.TrainNumber != "" {
				cleanCarrier = strings.TrimSpace(strings.TrimSuffix(cleanCarrier, t.TrainNumber))
			}
			if cleanCarrier == "" {
				cleanCarrier = t.Operator
			}

			dt := DelayedTrain{
				Carrier:       cleanCarrier,
				TrainNumber:   t.TrainNumber,
				Operator:      t.Operator,
				ScheduledTime: t.ScheduledTime,
				EstimatedTime: t.EstimatedTime,
				DelayMinutes:  dMin,
				DelayText:     fmt.Sprintf("+%d min", dMin),
				Direction:     t.Direction,
				Platform:      t.Platform,
				Track:         t.Track,
				Line:          t.Line,
				Station:       targetName,
				DetailsLink:   t.DetailsLink,
			}
			delayedTrains = append(delayedTrains, dt)

			if !seenLines[t.Line] && t.Line != "" {
				seenLines[t.Line] = true
				delayedLines = append(delayedLines, t.Line)
			}
		}
	}

	summary := StationDelaySummary{
		StationName:     targetName,
		StationID:       targetID,
		HasDelays:       len(delayedTrains) > 0,
		TrainsCount:     len(delayedTrains),
		MaxDelayMinutes: maxDelay,
		MaxDelayText:    fmt.Sprintf("+%d min", maxDelay),
		Trains:          delayedTrains,
		DelayedLines:    delayedLines,
	}

	if !summary.HasDelays {
		if proj, ok := lookupProjectedStationDelays(targetName); ok {
			return proj
		}
	}

	norm := stations.NormalizeStationName(targetName)
	stationDelaysCacheMu.Lock()
	lastStationDelays[norm] = summary
	stationDelaysCacheMu.Unlock()

	return summary
}
