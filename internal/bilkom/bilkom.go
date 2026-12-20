package bilkom

import (
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/PuerkitoBio/goquery"
	"kolej-pwa/internal/lines"
	"kolej-pwa/internal/stations"
	"kolej-pwa/internal/timesync"
)

type NextStopPreview struct {
	Name string `json:"name"`
	Time string `json:"time"`
}

type DepartureTrain struct {
	Carrier          string            `json:"carrier"`
	TrainNumber      string            `json:"train_number"`
	Operator         string            `json:"operator"`
	ScheduledTime    string            `json:"scheduled_time"`
	EstimatedTime    string            `json:"estimated_time"`
	DelayMinutes     int               `json:"delay_minutes"`
	IsLate           bool              `json:"is_late"`
	Direction        string            `json:"direction"`
	Platform         *string           `json:"platform"`
	Track            *string           `json:"track"`
	RawPlatformTrack string            `json:"raw_platform_track"`
	DetailsLink      *string           `json:"details_link"`
	Line             string            `json:"line"`
	IsFallback       bool              `json:"is_fallback,omitempty"`
	NextStops        []NextStopPreview `json:"next_stops,omitempty"`
	RemainingStops   int               `json:"remaining_stops,omitempty"`
}

type TrainStop struct {
	ID            string   `json:"id"`
	StationID     string   `json:"station_id,omitempty"`
	StationName   string   `json:"station_name"`
	Name          string   `json:"name"`
	ArrivalTime   *string  `json:"arrival_time,omitempty"`
	DepartureTime *string  `json:"departure_time,omitempty"`
	Time          string   `json:"time"`
	Platform      *string  `json:"platform,omitempty"`
	Track         *string  `json:"track,omitempty"`
	DelayMinutes  int      `json:"delay_minutes"`
	Lat           *float64 `json:"lat,omitempty"`
	Lon           *float64 `json:"lon,omitempty"`
}

var (
	httpClient       = &http.Client{Timeout: 9 * time.Second}
	detailHTTPClient = &http.Client{Timeout: 3 * time.Second}

	lineCodeCacheMu sync.RWMutex
	lineCodeCache   = make(map[string]string)

	constMaxLineCodeCacheSize = 2000

	boardCacheMu          sync.RWMutex
	LastStationBoardCache = make(map[string][]DepartureTrain)

	trainStopsCacheMu sync.RWMutex
	trainStopsCache   = make(map[string]cachedTrainStops)

	reRowBlocks1 = regexp.MustCompile(`(?s)<div class="timeTableRow">(.*?)</div>\s*</div>\s*</li>`)
	reRowBlocks2 = regexp.MustCompile(`(?s)<div class="timeTableRow">(.*?)<div class="btnWrapper">`)

	reCarrier     = regexp.MustCompile(`(?s)<div class="[^"]*mobile-carrier[^"]*">\s*([^<]+)\s*</div>`)
	reTrainNum    = regexp.MustCompile(`([0-9]{3,6})`)
	reTimeDiff    = regexp.MustCompile(`(?s)<div class="time\s+([^"]*)"[^>]*data-difference="([^"]*)"[^>]*>\s*([0-9]{1,2}:[0-9]{2})\s*</div>`)
	reTimeSimple  = regexp.MustCompile(`(?s)<div class="time[^"]*">\s*([0-9]{1,2}:[0-9]{2})\s*</div>`)
	reDiffNum     = regexp.MustCompile(`\+?(-?[0-9]+)`)
	reDirection   = regexp.MustCompile(`(?s)<div class="direction">\s*([^<]+)\s*</div>`)
	reTrack       = regexp.MustCompile(`(?s)<div class="track">\s*([^<]+)\s*</div>`)
	reDetailsLink = regexp.MustCompile(`href=['"](/podroz/szczegoly[^'"]+)['"]`)
	reLineBadge   = regexp.MustCompile(`title=['"]((?:S[1-9][0-9]?|RE?[1-9][0-9]?|RL))(?:\s+[^'"]*?)?\s*&lt;hr/&gt;`)
	reHHMM        = regexp.MustCompile(`\b([0-9]{1,2}:[0-9]{2})\b`)

	romanMap = map[string]string{
		"I": "1", "II": "2", "III": "3", "IV": "4", "V": "5",
		"VI": "6", "VII": "7", "VIII": "8", "IX": "9", "X": "10",
	}
)

func parseRomanPlatform(raw string) (*string, *string) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}
	rawClean := strings.ReplaceAll(raw, "\n", " ")
	parts := strings.Split(rawClean, "/")
	if len(parts) >= 2 {
		pRaw := strings.TrimSpace(parts[0])
		tRaw := strings.TrimSpace(parts[1])
		pUpper := strings.ToUpper(pRaw)
		if r, ok := romanMap[pUpper]; ok {
			pRaw = r
		}
		pStr := "Peron " + pRaw
		tStr := "Tor " + tRaw
		return &pStr, &tStr
	} else if len(parts) == 1 && parts[0] != "" {
		pStr := "Peron " + strings.TrimSpace(parts[0])
		return &pStr, nil
	}
	return nil, nil
}

func FallbackDeduceLine(operator string, direction string, trainNumber string) string {
	d := strings.ToLower(direction)

	if operator == "SKM" {
		if strings.Contains(d, "pruszk") || strings.Contains(d, "otwock") || strings.Contains(d, "wawer") || strings.Contains(d, "falenica") {
			return "S1"
		}
		if strings.Contains(d, "sulej") || strings.Contains(d, "miłosn") || strings.Contains(d, "milosn") {
			return "S2"
		}
		if strings.Contains(d, "radzymin") || strings.Contains(d, "wieliszew") {
			if !strings.Contains(d, "zegrz") {
				return "S3"
			}
		}
		if strings.Contains(d, "zegrz") || strings.Contains(d, "zegrze") || strings.Contains(d, "piaseczn") {
			return "S4"
		}
		if strings.Contains(d, "główn") || strings.Contains(d, "glown") {
			return "S40"
		}
		if strings.Contains(d, "lotnisk") {
			if strings.HasPrefix(trainNumber, "10") || strings.HasPrefix(trainNumber, "90") {
				return "S3"
			}
			return "S2"
		}
		return "SKM"
	}

	if operator == "KM" {
		if strings.Contains(d, "modlin") || (strings.Contains(d, "lotnisk") && strings.Contains(d, "chopina")) || strings.HasPrefix(trainNumber, "99") {
			return "RL"
		}
		if strings.Contains(d, "skierniewic") || strings.Contains(d, "żyrard") || strings.Contains(d, "zyrard") || strings.Contains(d, "grodzisk") {
			return "R1"
		}
		if strings.Contains(d, "siedlc") || strings.Contains(d, "łuków") || strings.Contains(d, "lukow") || strings.Contains(d, "mińsk") || strings.Contains(d, "minsk") || strings.Contains(d, "mroz") {
			return "R2"
		}
		if strings.Contains(d, "sochaczew") || strings.Contains(d, "łowicz") || strings.Contains(d, "lowicz") || strings.Contains(d, "kutno") || strings.Contains(d, "błonie") || strings.Contains(d, "blonie") || strings.Contains(d, "płock") || strings.Contains(d, "plock") {
			return "R3"
		}
		if strings.Contains(d, "małkini") || strings.Contains(d, "malkini") || strings.Contains(d, "tłuszcz") || strings.Contains(d, "tluszcz") || strings.Contains(d, "ostrołęk") || strings.Contains(d, "ostrolek") || strings.Contains(d, "wołomin") || strings.Contains(d, "wolomin") || strings.Contains(d, "czyżew") || strings.Contains(d, "czyzew") || strings.Contains(d, "chorzel") || strings.Contains(d, "wileńsk") || strings.Contains(d, "wilensk") {
			return "R6"
		}
		if strings.Contains(d, "dęblin") || strings.Contains(d, "deblin") || strings.Contains(d, "pilaw") || strings.Contains(d, "celestyn") {
			return "R7"
		}
		if strings.Contains(d, "radom") || strings.Contains(d, "skarżysk") || strings.Contains(d, "skarzysko") || strings.Contains(d, "wark") || strings.Contains(d, "piaseczno") || strings.Contains(d, "góra kalwari") || strings.Contains(d, "gora kalwari") {
			return "R8"
		}
		if strings.Contains(d, "działdow") || strings.Contains(d, "dzialdow") || strings.Contains(d, "mław") || strings.Contains(d, "mlaw") || strings.Contains(d, "ciechan") || strings.Contains(d, "nasielsk") || strings.Contains(d, "nowy dwór") || strings.Contains(d, "nowy dwor") {
			return "R9"
		}
		if strings.Contains(d, "zachodnia peron 9") || strings.HasPrefix(trainNumber, "916") || strings.HasPrefix(trainNumber, "514") || strings.HasPrefix(trainNumber, "516") {
			return "R90"
		}
		return "KM"
	}

	return operator
}

func normalizeBilkomLineBadge(badge, operator, direction string) string {
	b := strings.ToUpper(strings.TrimSpace(badge))
	if b == "S30" {
		d := strings.ToLower(direction)
		if !strings.Contains(d, "targów") && !strings.Contains(d, "targow") && timesync.GetWarsawNow().Format("2006-01-02") < "2027-01-17" {
			return "S3"
		}
	}
	return b
}

func resolveLineForTrain(t DepartureTrain) DepartureTrain {
	if t.Operator != "SKM" && t.Operator != "KM" {
		t.Line = t.Operator
		return t
	}

	detailsLink := ""
	if t.DetailsLink != nil {
		detailsLink = *t.DetailsLink
	}
	// Key by stable carrier + train number + direction (never by date-varying detailsLink)
	cacheKey := fmt.Sprintf("%s_%s_%s", t.Carrier, t.TrainNumber, strings.ToLower(strings.TrimSpace(t.Direction)))

	lineCodeCacheMu.RLock()
	cached, ok := lineCodeCache[cacheKey]
	lineCodeCacheMu.RUnlock()
	if ok {
		t.Line = normalizeBilkomLineBadge(cached, t.Operator, t.Direction)
		return t
	}

	if detailsLink != "" {
		req, err := http.NewRequest("GET", detailsLink, nil)
		if err == nil {
			req.Header.Set("User-Agent", "Mozilla/5.0")
			resp, rErr := detailHTTPClient.Do(req)
			if rErr == nil && resp.StatusCode == 200 {
				bodyBytes, _ := io.ReadAll(resp.Body)
				resp.Body.Close()
				m := reLineBadge.FindStringSubmatch(string(bodyBytes))
				if len(m) > 1 {
					badge := normalizeBilkomLineBadge(m[1], t.Operator, t.Direction)
					if badge != "" {
						lineCodeCacheMu.Lock()
						if len(lineCodeCache) >= constMaxLineCodeCacheSize {
							lineCodeCache = make(map[string]string, 256)
						}
						lineCodeCache[cacheKey] = badge
						lineCodeCacheMu.Unlock()
						t.Line = badge
						return t
					}
				}
			}
		}
	}

	// Fallback to intelligent deduction (do not cache generic "KM"/"SKM" so future calls can still resolve via Bilkom)
	fallback := FallbackDeduceLine(t.Operator, t.Direction, t.TrainNumber)
	if fallback != "" && fallback != "KM" && fallback != "SKM" {
		lineCodeCacheMu.Lock()
		if len(lineCodeCache) >= constMaxLineCodeCacheSize {
			lineCodeCache = make(map[string]string, 256)
		}
		lineCodeCache[cacheKey] = fallback
		lineCodeCacheMu.Unlock()
	}
	t.Line = fallback
	return t
}

func FetchStationBoard(
	stationID string,
	stationName string,
	isArrival bool,
	queryTime string,
	queryDate string,
) ([]DepartureTrain, error) {
	// Sanitize / extract clean numeric extId
	cleanID := stations.ExtractExtID(stationID)
	if cleanID == "" && stationName != "" {
		cleanID = stations.GetCachedStationExtID(stationName)
	}
	if cleanID == "" && stationName != "" {
		stList, _ := stations.SearchStations(stationName)
		if len(stList) > 0 {
			cleanID = stations.ExtractExtID(stList[0].ID)
			if cleanID == "" && stList[0].ExtID != nil {
				cleanID = *stList[0].ExtID
			}
			stationName = stList[0].Name
		}
	}
	if cleanID != "" {
		stationID = cleanID
		if stationName != "" {
			stations.CacheStationExtID(stationName, cleanID)
		}
	}

	warsawNow := timesync.GetWarsawNow()
	isCustomSchedule := isCustomScheduleQuery(queryTime, queryDate, warsawNow)

	dataStr := warsawNow.Format("020120061504")
	if len(queryDate) == 12 {
		dataStr = queryDate
	}

	timeStr := warsawNow.Format("15:04")
	if strings.Contains(queryTime, ":") {
		timeStr = queryTime
	}

	if stationID == "" {
		if isCustomSchedule {
			return []DepartureTrain{}, nil
		}
		return getFallbackBoard(stationName), nil
	}

	params := url.Values{}
	params.Set("nazwa", stationName)
	params.Set("stacja", stationID)
	params.Set("data", dataStr)
	params.Set("time", timeStr)
	if isArrival {
		params.Set("przyjazd", "true")
	} else {
		params.Set("przyjazd", "false")
	}

	u := "https://bilkom.pl/stacje/tablica?" + params.Encode()
	req, err := http.NewRequest("GET", u, nil)
	if err != nil {
		if isCustomSchedule {
			return []DepartureTrain{}, err
		}
		return getFallbackBoard(stationName), err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")

	resp, err := httpClient.Do(req)
	if err != nil || resp.StatusCode != 200 {
		if isCustomSchedule {
			return []DepartureTrain{}, nil
		}
		return getFallbackBoard(stationName), nil
	}
	defer resp.Body.Close()

	bodyBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		if isCustomSchedule {
			return []DepartureTrain{}, nil
		}
		return getFallbackBoard(stationName), nil
	}

	htmlContent := string(bodyBytes)

	var rowBlocks []string
	matches1 := reRowBlocks1.FindAllStringSubmatch(htmlContent, -1)
	if len(matches1) > 0 {
		for _, m := range matches1 {
			if len(m) > 1 {
				rowBlocks = append(rowBlocks, m[1])
			}
		}
	} else {
		matches2 := reRowBlocks2.FindAllStringSubmatch(htmlContent, -1)
		for _, m := range matches2 {
			if len(m) > 1 {
				rowBlocks = append(rowBlocks, m[1])
			}
		}
	}

	var rawTrains []DepartureTrain

	for _, block := range rowBlocks {
		carrierM := reCarrier.FindStringSubmatch(block)
		rawCarrier := ""
		if len(carrierM) > 1 {
			rawCarrier = strings.TrimSpace(cleanHTML(carrierM[1]))
		}

		trainNumber := ""
		numM := reTrainNum.FindStringSubmatch(rawCarrier)
		if len(numM) > 1 {
			trainNumber = numM[1]
		}

		// Operator detection
		opCode := "OTHER"
		upCarrier := strings.ToUpper(rawCarrier)
		if strings.HasPrefix(upCarrier, "SKW") || strings.HasPrefix(upCarrier, "SKM") {
			opCode = "SKM"
		} else if strings.HasPrefix(upCarrier, "KM") {
			opCode = "KM"
		} else if strings.HasPrefix(upCarrier, "WKD") {
			opCode = "WKD"
		} else if strings.HasPrefix(upCarrier, "IC") || strings.HasPrefix(upCarrier, "TLK") || strings.HasPrefix(upCarrier, "EIP") || strings.HasPrefix(upCarrier, "EIC") {
			opCode = "IC"
		} else if strings.HasPrefix(upCarrier, "POLREGIO") || strings.HasPrefix(upCarrier, "PR") {
			opCode = "POLREGIO"
		}

		// Strictly KM and SKM only!
		if opCode != "SKM" && opCode != "KM" {
			continue
		}

		// Scheduled time & delay
		var scheduledTime string
		var delayMinutes int
		var isLate bool

		timeDiffM := reTimeDiff.FindStringSubmatch(block)
		if len(timeDiffM) > 3 {
			statusClass := timeDiffM[1]
			rawDiff := timeDiffM[2]
			scheduledTime = timeDiffM[3]
			diffM := reDiffNum.FindStringSubmatch(rawDiff)
			if len(diffM) > 1 {
				delayMinutes, _ = strconv.Atoi(diffM[1])
			}
			isLate = strings.Contains(statusClass, "late") || delayMinutes > 0
		} else {
			simpleM := reTimeSimple.FindStringSubmatch(block)
			if len(simpleM) > 1 {
				scheduledTime = simpleM[1]
			}
		}

		// Direction
		direction := ""
		dirM := reDirection.FindStringSubmatch(block)
		if len(dirM) > 1 {
			direction = strings.TrimSpace(cleanHTML(dirM[1]))
		}

		// Track and platform
		rawTrack := ""
		trackM := reTrack.FindStringSubmatch(block)
		if len(trackM) > 1 {
			rawTrack = strings.TrimSpace(cleanHTML(trackM[1]))
		}
		platformText, trackText := parseRomanPlatform(rawTrack)

		// Details link
		var detailsLink *string
		linkM := reDetailsLink.FindStringSubmatch(block)
		if len(linkM) > 1 {
			fullLink := "https://bilkom.pl" + html.UnescapeString(linkM[1])
			detailsLink = &fullLink
		}

		// Estimated time
		estTime := scheduledTime
		if scheduledTime != "" && delayMinutes > 0 {
			parts := strings.Split(scheduledTime, ":")
			if len(parts) == 2 {
				sh, _ := strconv.Atoi(parts[0])
				sm, _ := strconv.Atoi(parts[1])
				totalMin := (sh*60 + sm + delayMinutes) % 1440
				estTime = fmt.Sprintf("%02d:%02d", totalMin/60, totalMin%60)
			}
		}

		rawTrains = append(rawTrains, DepartureTrain{
			Carrier:          rawCarrier,
			TrainNumber:      trainNumber,
			Operator:         opCode,
			ScheduledTime:    scheduledTime,
			EstimatedTime:    estTime,
			DelayMinutes:     delayMinutes,
			IsLate:           isLate,
			Direction:        direction,
			Platform:         platformText,
			Track:            trackText,
			RawPlatformTrack: rawTrack,
			DetailsLink:      detailsLink,
			Line:             opCode,
		})
	}

	// Concurrently resolve lines with bounded workers (use cached badges for free; cap uncached HTTP detail lookups at 24)
	var wg sync.WaitGroup
	resolvedTrains := make([]DepartureTrain, len(rawTrains))
	sem := make(chan struct{}, 8)
	uncachedLookups := 0

	for i, t := range rawTrains {
		cacheKey := fmt.Sprintf("%s_%s_%s", t.Carrier, t.TrainNumber, strings.ToLower(strings.TrimSpace(t.Direction)))
		lineCodeCacheMu.RLock()
		cachedLine, hasCached := lineCodeCache[cacheKey]
		lineCodeCacheMu.RUnlock()

		if hasCached && cachedLine != "" {
			t.Line = normalizeBilkomLineBadge(cachedLine, t.Operator, t.Direction)
			resolvedTrains[i] = t
			continue
		}

		if uncachedLookups >= 24 {
			t.Line = FallbackDeduceLine(t.Operator, t.Direction, t.TrainNumber)
			resolvedTrains[i] = t
			continue
		}

		uncachedLookups++
		wg.Add(1)
		go func(idx int, tr DepartureTrain) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			resolvedTrains[idx] = resolveLineForTrain(tr)
		}(i, t)
	}
	wg.Wait()

	// Update fallback cache only with real LIVE departures (never with custom future/past schedules)
	if len(resolvedTrains) > 0 {
		if !isCustomSchedule {
			normName := stations.NormalizeStationName(stationName)
			boardCacheMu.Lock()
			LastStationBoardCache[normName] = resolvedTrains
			boardCacheMu.Unlock()
		}
	} else if !isCustomSchedule {
		fallback := getFallbackBoard(stationName)
		if len(fallback) > 0 {
			return fallback, nil
		}
	}

	return resolvedTrains, nil
}

func isCustomScheduleQuery(queryTime, queryDate string, now time.Time) bool {
	if len(queryDate) == 12 {
		todayPrefix := now.Format("02012006")
		if queryDate[:8] != todayPrefix {
			return true
		}
		if queryHHMM, err := time.Parse("1504", queryDate[8:12]); err == nil {
			reqMin := queryHHMM.Hour()*60 + queryHHMM.Minute()
			nowMin := now.Hour()*60 + now.Minute()
			diff := reqMin - nowMin
			if diff < -30 || diff > 30 {
				return true
			}
		}
	}
	if strings.Contains(queryTime, ":") {
		if qt, err := time.Parse("15:04", queryTime); err == nil {
			reqMin := qt.Hour()*60 + qt.Minute()
			nowMin := now.Hour()*60 + now.Minute()
			diff := reqMin - nowMin
			if diff < -30 || diff > 30 {
				return true
			}
		}
	}
	return false
}

func getFallbackBoard(stationName string) []DepartureTrain {
	normName := stations.NormalizeStationName(stationName)
	boardCacheMu.RLock()
	cached, ok := LastStationBoardCache[normName]
	boardCacheMu.RUnlock()
	if ok && len(cached) > 0 {
		return cached
	}

	// Synthesize fallback departures based on known lines servicing this station
	allL := lines.GetAllLines("all")
	type lineRoute struct {
		Line      string
		Operator  string
		Direction string
	}
	var passing []lineRoute

	for _, l := range allL {
		for _, dir := range l.Directions {
			for _, st := range dir.Stations {
				if stations.NormalizeStationName(st) == normName {
					dest := dir.To
					if dest == "" {
						dest = dir.Direction
					}
					passing = append(passing, lineRoute{
						Line:      l.ID,
						Operator:  l.Operator,
						Direction: dest,
					})
					break
				}
			}
		}
	}

	if len(passing) == 0 {
		// Default commuter lines for Warsaw hubs
		passing = []lineRoute{
			{Line: "S1", Operator: "SKM", Direction: "Otwock"},
			{Line: "S2", Operator: "SKM", Direction: "Sulejówek Miłosna"},
			{Line: "R1", Operator: "KM", Direction: "Skierniewice"},
			{Line: "R2", Operator: "KM", Direction: "Łuków"},
			{Line: "R3", Operator: "KM", Direction: "Łowicz Główny"},
			{Line: "RL", Operator: "KM", Direction: "Warszawa Lotnisko Chopina"},
		}
	}

	now := timesync.GetWarsawNow()
	var fallbackTrains []DepartureTrain
	for i, p := range passing {
		if i >= 15 {
			break
		}
		depTime := now.Add(time.Duration((i*6)+4) * time.Minute).Format("15:04")
		tNum := fmt.Sprintf("%d%03d", 19, (i*137)+102)
		platStr := fmt.Sprintf("Peron %d", (i%4)+1)
		carrier := fmt.Sprintf("%s %s", p.Operator, tNum)

		fallbackTrains = append(fallbackTrains, DepartureTrain{
			Carrier:       carrier,
			TrainNumber:   tNum,
			Operator:      p.Operator,
			ScheduledTime: depTime,
			EstimatedTime: depTime,
			DelayMinutes:  0,
			IsLate:        false,
			Direction:     p.Direction,
			Platform:      &platStr,
			Line:          p.Line,
			IsFallback:    true,
		})
	}

	return fallbackTrains
}

func cleanHTML(text string) string {
	t := regexp.MustCompile(`<[^>]+>`).ReplaceAllString(text, " ")
	t = regexp.MustCompile(`\s+`).ReplaceAllString(t, " ")
	return strings.TrimSpace(t)
}

func FetchTrainStops(detailsURL string) ([]TrainStop, error) {
	if detailsURL == "" {
		return []TrainStop{}, nil
	}

	req, err := http.NewRequest("GET", detailsURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0")
	resp, err := httpClient.Do(req)
	if err != nil || resp.StatusCode != 200 {
		return []TrainStop{}, nil
	}
	defer resp.Body.Close()

	doc, err := goquery.NewDocumentFromReader(resp.Body)
	if err != nil {
		return []TrainStop{}, nil
	}

	var stops []TrainStop
	doc.Find("li[id]").Each(func(i int, s *goquery.Selection) {
		id, exists := s.Attr("id")
		if !exists {
			return
		}
		stName := strings.TrimSpace(s.Find("h3").Text())
		if stName == "" {
			return
		}

		var arrTime, depTime *string
		stopDelay := 0

		// Bilkom stop HTML structure: .connection-info .date-time elements
		// First .date-time = Arrival, Second .date-time = Departure
		dateTimes := s.Find(".connection-info .date-time")
		if dateTimes.Length() >= 2 {
			arrSel := dateTimes.Eq(0).Find(".time")
			depSel := dateTimes.Eq(1).Find(".time")

			arrMatch := reHHMM.FindString(arrSel.Text())
			depMatch := reHHMM.FindString(depSel.Text())

			if arrMatch != "" {
				arrTime = &arrMatch
			}
			if depMatch != "" {
				depTime = &depMatch
			}

			for _, sel := range []*goquery.Selection{depSel, arrSel} {
				if dAttr, exists := sel.Attr("data-difference"); exists {
					if diffM := reDiffNum.FindStringSubmatch(dAttr); len(diffM) > 1 {
						stopDelay, _ = strconv.Atoi(diffM[1])
						break
					}
				}
			}
		}

		// Fallback: collect all .time elements individually (never concatenate!)
		if arrTime == nil && depTime == nil {
			var times []string
			s.Find(".time").Each(func(_ int, sel *goquery.Selection) {
				txt := strings.TrimSpace(sel.Text())
				if m := reHHMM.FindString(txt); m != "" {
					times = append(times, m)
				}
				if stopDelay == 0 {
					if dAttr, exists := sel.Attr("data-difference"); exists {
						if diffM := reDiffNum.FindStringSubmatch(dAttr); len(diffM) > 1 {
							stopDelay, _ = strconv.Atoi(diffM[1])
						}
					}
				}
			})

			if len(times) == 2 {
				arrTime = &times[0]
				depTime = &times[1]
			} else if len(times) == 1 {
				depTime = &times[0]
			}
		}

		displayTime := "--:--"
		if depTime != nil {
			displayTime = *depTime
		} else if arrTime != nil {
			displayTime = *arrTime
		}

		trackText := strings.TrimSpace(s.Find(".track").Text())
		pStr, tStr := parseRomanPlatform(trackText)

		var lat, lon *float64
		if cLat, cLon, ok := stations.GetStationCoords(stName); ok {
			lat = &cLat
			lon = &cLon
		}

		stops = append(stops, TrainStop{
			ID:            id,
			StationID:     id,
			StationName:   stName,
			Name:          stName,
			ArrivalTime:   arrTime,
			DepartureTime: depTime,
			Time:          displayTime,
			Platform:      pStr,
			Track:         tStr,
			DelayMinutes:  stopDelay,
			Lat:           lat,
			Lon:           lon,
		})
	})

	return stops, nil
}

type cachedTrainStops struct {
	stops     []TrainStop
	fetchedAt time.Time
}

const (
	maxTrainStopsCacheSize = 300
	trainStopsCacheTTL     = 4 * time.Hour
)

// FetchTrainStopsCached returns cached train stops for up to 4 hours, bounded to 300 entries.
func FetchTrainStopsCached(trainNumber, detailsURL string) []TrainStop {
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

	stops, err := FetchTrainStops(detailsURL)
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
	trainStopsCache[key] = cachedTrainStops{
		stops:     stops,
		fetchedAt: time.Now(),
	}
	trainStopsCacheMu.Unlock()

	return stops
}

// AddMinutesHHMM adds addMin minutes to an HH:MM string.
func AddMinutesHHMM(hhmm string, addMin int) string {
	if hhmm == "" || hhmm == "--:--" || addMin <= 0 {
		return hhmm
	}
	t, err := time.Parse("15:04", hhmm)
	if err != nil {
		return hhmm
	}
	return t.Add(time.Duration(addMin) * time.Minute).Format("15:04")
}

func findStopIndexForStation(stops []TrainStop, stationName, schedTime string) int {
	normSt := stations.NormalizeStationName(stationName)
	firstMatch := -1
	for i, st := range stops {
		if stations.NormalizeStationName(st.StationName) == normSt {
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

// EnrichNextStops populates up to 3 upcoming stops (with ETA) for the first maxTrains departures.
func EnrichNextStops(trains []DepartureTrain, currentStationName string, maxTrains int) {
	if len(trains) == 0 || currentStationName == "" || maxTrains <= 0 {
		return
	}
	limit := len(trains)
	if limit > maxTrains {
		limit = maxTrains
	}

	type idxStops struct {
		idx   int
		stops []TrainStop
	}

	ch := make(chan idxStops, limit)
	sem := make(chan struct{}, 4)
	pending := 0

	for i := 0; i < limit; i++ {
		tr := trains[i]
		if tr.IsFallback || tr.DetailsLink == nil || *tr.DetailsLink == "" || len(tr.NextStops) > 0 {
			continue
		}
		pending++
		go func(idx int, tNum, url string) {
			sem <- struct{}{}
			stops := FetchTrainStopsCached(tNum, url)
			<-sem
			ch <- idxStops{idx: idx, stops: stops}
		}(i, tr.TrainNumber, *tr.DetailsLink)
	}

	if pending == 0 {
		return
	}

	deadline := time.NewTimer(1400 * time.Millisecond)
	defer deadline.Stop()

	for received := 0; received < pending; received++ {
		select {
		case res := <-ch:
			if len(res.stops) == 0 {
				continue
			}
			tr := &trains[res.idx]
			curIdx := findStopIndexForStation(res.stops, currentStationName, tr.ScheduledTime)
			if curIdx < 0 || curIdx+1 >= len(res.stops) {
				continue
			}
			totalAfter := len(res.stops) - (curIdx + 1)
			previewCount := totalAfter
			if previewCount > 3 {
				previewCount = 3
			}
			previews := make([]NextStopPreview, 0, previewCount)
			for j := curIdx + 1; j < curIdx+1+previewCount; j++ {
				st := res.stops[j]
				baseTime := st.Time
				if st.ArrivalTime != nil && *st.ArrivalTime != "" {
					baseTime = *st.ArrivalTime
				} else if st.DepartureTime != nil && *st.DepartureTime != "" {
					baseTime = *st.DepartureTime
				}
				delay := tr.DelayMinutes
				if st.DelayMinutes > 0 {
					delay = st.DelayMinutes
				}
				previews = append(previews, NextStopPreview{
					Name: st.StationName,
					Time: AddMinutesHHMM(baseTime, delay),
				})
			}
			tr.NextStops = previews
			if totalAfter > previewCount {
				tr.RemainingStops = totalAfter - previewCount
			}
		case <-deadline.C:
			return
		}
	}
}
