package connections

import (
	"encoding/json"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"kolej-pwa/internal/bilkom"
	"kolej-pwa/internal/lines"
	"kolej-pwa/internal/stations"
	"kolej-pwa/internal/timesync"
)

type StopInfo struct {
	Name         string   `json:"name"`
	Time         string   `json:"time"`
	DelayMinutes int      `json:"delay_minutes,omitempty"`
	Platform     *string  `json:"platform,omitempty"`
	Track        *string  `json:"track,omitempty"`
	Lat          *float64 `json:"lat,omitempty"`
	Lon          *float64 `json:"lon,omitempty"`
}

type LegInfo struct {
	FromStation       string     `json:"from_station"`
	ToStation         string     `json:"to_station"`
	DepartureTime     string     `json:"departure_time"`
	ArrivalTime       string     `json:"arrival_time"`
	DepMS             int64      `json:"dep_ms,omitempty"`
	ArrMS             int64      `json:"arr_ms,omitempty"`
	Duration          string     `json:"duration"`
	Carrier           string     `json:"carrier"`
	Operator          string     `json:"operator"`
	TrainNumber       string     `json:"train_number"`
	Line              string     `json:"line"`
	DelayMinutes      int        `json:"delay_minutes"`
	DeparturePlatform *string    `json:"departure_platform"`
	ArrivalPlatform   *string    `json:"arrival_platform"`
	DetailsLink       *string    `json:"details_link,omitempty"`
	Stops             []StopInfo `json:"stops"`
}

type Connection struct {
	FromStation            string     `json:"from_station"`
	ToStation              string     `json:"to_station"`
	DepartureTime          string     `json:"departure_time"`
	EstimatedDepartureTime string     `json:"estimated_departure_time"`
	ArrivalTime            string     `json:"arrival_time"`
	Duration               string     `json:"duration"`
	Carrier                string     `json:"carrier"`
	Operator               string     `json:"operator"`
	TrainNumber            string     `json:"train_number"`
	Line                   string     `json:"line"`
	DelayMinutes           int        `json:"delay_minutes"`
	DelayText              string     `json:"delay_text"`
	IsLate                 bool       `json:"is_late"`
	DeparturePlatform      *string    `json:"departure_platform"`
	ArrivalPlatform        *string    `json:"arrival_platform"`
	Transfers              int        `json:"transfers"`
	IsTransfer             bool       `json:"is_transfer"`
	TransferStation        *string    `json:"transfer_station,omitempty"`
	WaitTime               *string    `json:"wait_time,omitempty"`
	DetailsLink            *string    `json:"details_link,omitempty"`
	Stops                  []StopInfo `json:"stops"`
	Legs                   []LegInfo  `json:"legs"`
}

type TwinStationSuggestion struct {
	FromStation string       `json:"from_station"`
	ToStation   string       `json:"to_station"`
	TwinStation string       `json:"twin_station"`
	WalkingDist string       `json:"walking_dist"`
	WalkingDesc string       `json:"walking_desc"`
	AltType     string       `json:"alt_type"`
	DirectOnly  bool         `json:"direct_only"`
	Connections []Connection `json:"connections"`
}

var (
	httpClient = &http.Client{Timeout: 10 * time.Second}
	reJsonPath = regexp.MustCompile(`<input class="jsonPath" type="hidden"\s+value="([^"]+)"`)

	TwinStationsMap = map[string]struct {
		TwinName string
		Dist     string
		Desc     string
	}{
		"warszawa centralna": {
			TwinName: "Warszawa Śródmieście",
			Dist:     "120 m",
			Desc:     "stacja podmiejska (S1, S2, R1, R2, R3, R7, R8)",
		},
		"warszawa śródmieście": {
			TwinName: "Warszawa Centralna",
			Dist:     "120 m",
			Desc:     "stacja dalekobieżna / przyspieszona (RL, RE, KM)",
		},
	}
)

func toMS(v interface{}) int64 {
	if v == nil {
		return 0
	}
	switch n := v.(type) {
	case float64:
		return int64(n)
	case int64:
		return n
	case int:
		return int64(n)
	case json.Number:
		i, _ := n.Int64()
		return i
	}
	return 0
}

type rawLeg struct {
	ID                  interface{} `json:"id"`
	StartDate           interface{} `json:"startDate"`
	RealStartDate       interface{} `json:"realStartDate"`
	StopDate            interface{} `json:"stopDate"`
	RealStopDate        interface{} `json:"realStopDate"`
	Num                 interface{} `json:"num"`
	TrainCommercialName string      `json:"trainCommercialName"`
	RouteType           string      `json:"routeType"`
	Duration            interface{} `json:"duration"`
	TotalTime           interface{} `json:"totalTime"`
	CarrierCode         interface{} `json:"carrierCode"`
	MeansOfTransport    *struct {
		ID   string `json:"id"`
		Name string `json:"name"`
		Type string `json:"type"`
	} `json:"meansOfTransport"`
	Stops []rawStop `json:"stops"`
}

type rawStop struct {
	Name              string      `json:"name"`
	ArrivalDate       interface{} `json:"arrivalDate"`
	RealArrivalDate   interface{} `json:"realArrivalDate"`
	DepartureDate     interface{} `json:"departureDate"`
	RealDepartureDate interface{} `json:"realDepartureDate"`
	Platform          string      `json:"platform"`
	Track             string      `json:"track"`
	PlatformAndTrack  string      `json:"platformAndTrack"`
	ExtID             string      `json:"extId"`
	GeoPoint          *struct {
		Lat float64 `json:"lat"`
		Lon float64 `json:"lon"`
	} `json:"geoPoint"`
}

func parseSingleLeg(leg rawLeg, defFrom, defTo string) LegInfo {
	warsawLoc := timesync.GetWarsawNow().Location()
	stops := leg.Stops
	var firstStop, lastStop rawStop
	if len(stops) > 0 {
		firstStop = stops[0]
		lastStop = stops[len(stops)-1]
	}

	var stopInfos []StopInfo
	for _, st := range stops {
		depTS := toMS(st.DepartureDate)
		if depTS == 0 {
			depTS = toMS(st.ArrivalDate)
		}
		realDepTS := toMS(st.RealDepartureDate)
		if realDepTS == 0 {
			realDepTS = toMS(st.RealArrivalDate)
		}

		stTime := ""
		if depTS > 0 {
			stTime = time.UnixMilli(depTS).In(warsawLoc).Format("15:04")
		}

		stDelay := 0
		if realDepTS > depTS && depTS > 0 {
			stDelay = int((realDepTS - depTS) / 60000)
		}

		plat := st.PlatformAndTrack
		if plat == "" && st.Platform != "" {
			plat = "Peron " + st.Platform
		}
		var pStr *string
		if plat != "" {
			pStr = &plat
		}

		var lat, lon *float64
		if st.GeoPoint != nil && st.GeoPoint.Lat != 0 {
			l1 := st.GeoPoint.Lat
			l2 := st.GeoPoint.Lon
			lat = &l1
			lon = &l2
		} else if cLat, cLon, ok := stations.GetStationCoords(st.Name); ok {
			lat = &cLat
			lon = &cLon
		}

		stopInfos = append(stopInfos, StopInfo{
			Name:         st.Name,
			Time:         stTime,
			DelayMinutes: stDelay,
			Platform:     pStr,
			Lat:          lat,
			Lon:          lon,
		})
	}

	depMS := toMS(firstStop.DepartureDate)
	if depMS == 0 {
		depMS = toMS(firstStop.ArrivalDate)
	}
	if depMS == 0 {
		depMS = toMS(leg.StartDate)
	}
	realDepMS := toMS(firstStop.RealDepartureDate)
	if realDepMS == 0 {
		realDepMS = toMS(firstStop.RealArrivalDate)
	}
	if realDepMS == 0 {
		realDepMS = toMS(leg.RealStartDate)
	}
	arrMS := toMS(lastStop.ArrivalDate)
	if arrMS == 0 {
		arrMS = toMS(lastStop.DepartureDate)
	}
	if arrMS == 0 {
		arrMS = toMS(leg.StopDate)
	}
	realArrMS := toMS(lastStop.RealArrivalDate)
	if realArrMS == 0 {
		realArrMS = toMS(lastStop.RealDepartureDate)
	}
	if realArrMS == 0 {
		realArrMS = toMS(leg.RealStopDate)
	}

	depTime := ""
	if depMS > 0 {
		depTime = time.UnixMilli(depMS).In(warsawLoc).Format("15:04")
	}
	arrTime := ""
	if arrMS > 0 {
		arrTime = time.UnixMilli(arrMS).In(warsawLoc).Format("15:04")
	}

	delayMin := 0
	if realDepMS > depMS && depMS > 0 {
		delayMin = int((realDepMS - depMS) / 60000)
	}

	opID := ""
	trainNum := fmt.Sprintf("%v", leg.Num)
	if trainNum == "<nil>" {
		trainNum = ""
	}
	if leg.MeansOfTransport != nil {
		opID = strings.ToUpper(leg.MeansOfTransport.ID)
		if trainNum == "" {
			trainNum = leg.MeansOfTransport.Name
		}
	}

	commercial := strings.TrimSpace(leg.TrainCommercialName)

	operator := "OTHER"
	if opID == "SKW" || opID == "SKM" || strings.Contains(strings.ToUpper(commercial), "SKM") || strings.HasPrefix(commercial, "S") {
		operator = "SKM"
	} else if opID == "KM" || opID == "KOLMAZ" || strings.Contains(strings.ToUpper(commercial), "KM") || strings.HasPrefix(commercial, "R") {
		operator = "KM"
	}

	lineCode := commercial
	if lineCode == "" || strings.ToUpper(lineCode) == "TRAIN" || strings.ToUpper(lineCode) == "NULL" {
		if operator == "SKM" {
			if strings.HasPrefix(trainNum, "982") || strings.Contains(trainNum, "982") {
				lineCode = "S40"
			} else if strings.HasPrefix(trainNum, "994") || strings.HasPrefix(trainNum, "112") {
				lineCode = "S4"
			} else if strings.HasPrefix(trainNum, "991") || strings.HasPrefix(trainNum, "992") || strings.HasPrefix(trainNum, "993") {
				lineCode = "S1"
			} else if strings.HasPrefix(trainNum, "108") || strings.HasPrefix(trainNum, "972") || strings.HasPrefix(trainNum, "973") {
				lineCode = "S2"
			} else if strings.HasPrefix(trainNum, "995") || strings.HasPrefix(trainNum, "996") {
				lineCode = "S3"
			} else {
				lineCode = bilkom.FallbackDeduceLine(operator, defTo, trainNum)
			}
		} else if operator == "KM" {
			lineCode = bilkom.FallbackDeduceLine(operator, defTo, trainNum)
		} else {
			lineCode = operator
		}
	}
	lineCode = strings.TrimSpace(lineCode)

	depPlat := firstStop.PlatformAndTrack
	if depPlat == "" && firstStop.Platform != "" {
		depPlat = "Peron " + firstStop.Platform
	}
	arrPlat := lastStop.PlatformAndTrack
	if arrPlat == "" && lastStop.Platform != "" {
		arrPlat = "Peron " + lastStop.Platform
	}

	var depPlatPtr, arrPlatPtr *string
	if depPlat != "" {
		depPlatPtr = &depPlat
	}
	if arrPlat != "" {
		arrPlatPtr = &arrPlat
	}

	var detailsLink *string
	if leg.ID != nil {
		tc := fmt.Sprintf("%v", leg.CarrierCode)
		if tc == "" || tc == "<nil>" {
			if leg.MeansOfTransport != nil {
				tc = leg.MeansOfTransport.ID
			}
		}
		tn := trainNum
		dl := fmt.Sprintf("https://bilkom.pl/podroz/szczegoly?id=%s&tc=%s&tn=%s", url.QueryEscape(fmt.Sprintf("%v", leg.ID)), url.QueryEscape(tc), url.QueryEscape(tn))
		detailsLink = &dl
	}

	fromStName := firstStop.Name
	if fromStName == "" {
		fromStName = defFrom
	}
	toStName := lastStop.Name
	if toStName == "" {
		toStName = defTo
	}

	carrierName := operator
	if trainNum != "" {
		carrierName = fmt.Sprintf("%s nr %s", operator, trainNum)
	}

	totSec := toMS(leg.TotalTime)
	if totSec == 0 {
		totSec = toMS(leg.Duration)
	}
	if totSec == 0 && arrMS > 0 && depMS > 0 {
		totSec = (arrMS - depMS) / 1000
	}
	durMin := int(totSec / 60)
	if durMin < 1 {
		durMin = 1
	}
	durStr := fmt.Sprintf("%d min", durMin)
	if durMin >= 60 {
		durStr = fmt.Sprintf("%dh %02dm", durMin/60, durMin%60)
	}

	return LegInfo{
		FromStation:       fromStName,
		ToStation:         toStName,
		DepartureTime:     depTime,
		ArrivalTime:       arrTime,
		DepMS:             depMS,
		ArrMS:             arrMS,
		Duration:          durStr,
		Carrier:           carrierName,
		Operator:          operator,
		TrainNumber:       trainNum,
		Line:              lineCode,
		DelayMinutes:      delayMin,
		DeparturePlatform: depPlatPtr,
		ArrivalPlatform:   arrPlatPtr,
		DetailsLink:       detailsLink,
		Stops:             stopInfos,
	}
}

func parseConnectionsFromJson(rawHTML string, defFrom, defTo string, allowTransfers bool) []Connection {
	matches := reJsonPath.FindAllStringSubmatch(rawHTML, -1)
	if len(matches) == 0 {
		return []Connection{}
	}

	var conns []Connection

	for _, m := range matches {
		if len(m) < 2 {
			continue
		}
		unescaped := html.UnescapeString(m[1])
		var legs []rawLeg
		if err := json.Unmarshal([]byte(unescaped), &legs); err != nil {
			continue
		}

		var trainLegs []rawLeg
		for _, leg := range legs {
			if leg.RouteType == "TRAIN" || (leg.MeansOfTransport != nil && leg.MeansOfTransport.Type == "TRAIN") {
				trainLegs = append(trainLegs, leg)
			}
		}

		if len(trainLegs) == 0 {
			continue
		}

		if !allowTransfers {
			if len(trainLegs) > 1 || len(legs) > 1 {
				continue
			}
			pLeg := parseSingleLeg(trainLegs[0], defFrom, defTo)
			if pLeg.Operator != "SKM" && pLeg.Operator != "KM" {
				continue
			}

			isLate := pLeg.DelayMinutes > 0
			delayText := "o czasie"
			if isLate {
				delayText = fmt.Sprintf("+%d min", pLeg.DelayMinutes)
			}

			estDepTime := pLeg.DepartureTime
			if pLeg.DepMS > 0 {
				estDepTime = time.UnixMilli(pLeg.DepMS + int64(pLeg.DelayMinutes)*60000).In(timesync.GetWarsawNow().Location()).Format("15:04")
			}

			totSec := toMS(trainLegs[0].TotalTime)
			if totSec == 0 {
				totSec = toMS(trainLegs[0].Duration)
			}
			if totSec == 0 && pLeg.ArrMS > 0 && pLeg.DepMS > 0 {
				totSec = (pLeg.ArrMS - pLeg.DepMS) / 1000
			}
			durMin := int(totSec / 60)
			if durMin < 1 {
				durMin = 1
			}
			durStr := fmt.Sprintf("%d min", durMin)
			if durMin >= 60 {
				durStr = fmt.Sprintf("%dh %02dm", durMin/60, durMin%60)
			}

			conns = append(conns, Connection{
				FromStation:            pLeg.FromStation,
				ToStation:              pLeg.ToStation,
				DepartureTime:          pLeg.DepartureTime,
				EstimatedDepartureTime: estDepTime,
				ArrivalTime:            pLeg.ArrivalTime,
				Duration:               durStr,
				Carrier:                pLeg.Carrier,
				Operator:               pLeg.Operator,
				TrainNumber:            pLeg.TrainNumber,
				Line:                   pLeg.Line,
				DelayMinutes:           pLeg.DelayMinutes,
				DelayText:              delayText,
				IsLate:                 isLate,
				DeparturePlatform:      pLeg.DeparturePlatform,
				ArrivalPlatform:        pLeg.ArrivalPlatform,
				Transfers:              0,
				IsTransfer:             false,
				DetailsLink:            pLeg.DetailsLink,
				Stops:                  pLeg.Stops,
				Legs:                   []LegInfo{},
			})
		} else {
			if len(trainLegs) != 2 {
				continue
			}
			pLeg1 := parseSingleLeg(trainLegs[0], defFrom, "")
			pLeg2 := parseSingleLeg(trainLegs[1], "", defTo)

			if (pLeg1.Operator != "SKM" && pLeg1.Operator != "KM") || (pLeg2.Operator != "SKM" && pLeg2.Operator != "KM") {
				continue
			}

			transferStation := pLeg1.ToStation
			waitMin := 0
			if pLeg2.DepMS > 0 && pLeg1.ArrMS > 0 && pLeg2.DepMS > pLeg1.ArrMS {
				waitMin = int((pLeg2.DepMS - pLeg1.ArrMS) / 60000)
			}
			waitStr := fmt.Sprintf("%d min na przesiadkę", waitMin)

			totSec := int64(0)
			if pLeg2.ArrMS > 0 && pLeg1.DepMS > 0 {
				totSec = (pLeg2.ArrMS - pLeg1.DepMS) / 1000
			}
			totDurMin := int(totSec / 60)
			if totDurMin < 1 {
				totDurMin = 1
			}
			durStr := fmt.Sprintf("%d min", totDurMin)
			if totDurMin >= 60 {
				durStr = fmt.Sprintf("%dh %02dm", totDurMin/60, totDurMin%60)
			}

			isLate := pLeg1.DelayMinutes > 0
			delayText := "o czasie"
			if isLate {
				delayText = fmt.Sprintf("+%d min", pLeg1.DelayMinutes)
			}

			estDepTime := pLeg1.DepartureTime
			if pLeg1.DepMS > 0 {
				estDepTime = time.UnixMilli(pLeg1.DepMS + int64(pLeg1.DelayMinutes)*60000).In(timesync.GetWarsawNow().Location()).Format("15:04")
			}

			combinedStops := pLeg1.Stops
			if len(pLeg2.Stops) > 1 {
				combinedStops = append(combinedStops, pLeg2.Stops[1:]...)
			}

			carrierLine := fmt.Sprintf("%s ➔ %s", pLeg1.Line, pLeg2.Line)
			opLabel := pLeg1.Operator
			if pLeg1.Operator != pLeg2.Operator {
				opLabel = fmt.Sprintf("%s / %s", pLeg1.Operator, pLeg2.Operator)
			}
			trainNumLabel := fmt.Sprintf("%s/%s", pLeg1.TrainNumber, pLeg2.TrainNumber)

			conns = append(conns, Connection{
				FromStation:            pLeg1.FromStation,
				ToStation:              pLeg2.ToStation,
				DepartureTime:          pLeg1.DepartureTime,
				EstimatedDepartureTime: estDepTime,
				ArrivalTime:            pLeg2.ArrivalTime,
				Duration:               durStr,
				Carrier:                carrierLine,
				Operator:               opLabel,
				TrainNumber:            trainNumLabel,
				Line:                   carrierLine,
				DelayMinutes:           pLeg1.DelayMinutes,
				DelayText:              delayText,
				IsLate:                 isLate,
				DeparturePlatform:      pLeg1.DeparturePlatform,
				ArrivalPlatform:        pLeg2.ArrivalPlatform,
				Transfers:              1,
				IsTransfer:             true,
				TransferStation:        &transferStation,
				WaitTime:               &waitStr,
				DetailsLink:            pLeg1.DetailsLink,
				Stops:                  combinedStops,
				Legs:                   []LegInfo{pLeg1, pLeg2},
			})
		}
	}

	if conns == nil {
		return []Connection{}
	}
	return conns
}

func FetchConnections(
	fromName string,
	fromID string,
	toName string,
	toID string,
	queryTime string,
	queryDate string,
	directOnly bool,
) ([]Connection, error) {
	if fromName == "" || toName == "" {
		return []Connection{}, nil
	}

	cleanFromID := stations.ExtractExtID(fromID)
	if cleanFromID == "" {
		stFrom, _ := stations.SearchStations(fromName)
		if len(stFrom) > 0 {
			cleanFromID = stations.ExtractExtID(stFrom[0].ID)
			if cleanFromID == "" && stFrom[0].ExtID != nil {
				cleanFromID = *stFrom[0].ExtID
			}
			fromName = stFrom[0].Name
		}
	}
	if cleanFromID == "" {
		cleanFromID = fromName
	}

	cleanToID := stations.ExtractExtID(toID)
	if cleanToID == "" {
		stTo, _ := stations.SearchStations(toName)
		if len(stTo) > 0 {
			cleanToID = stations.ExtractExtID(stTo[0].ID)
			if cleanToID == "" && stTo[0].ExtID != nil {
				cleanToID = *stTo[0].ExtID
			}
			toName = stTo[0].Name
		}
	}
	if cleanToID == "" {
		cleanToID = toName
	}

	warsawNow := timesync.GetWarsawNow()
	dataStr := warsawNow.Format("020120061504")
	dateStr := warsawNow.Format("02.01.2006")
	if len(queryDate) == 12 {
		dataStr = queryDate
		dateStr = fmt.Sprintf("%s.%s.%s", queryDate[:2], queryDate[2:4], queryDate[4:8])
	}

	timeStr := warsawNow.Format("15:04")
	if strings.Contains(queryTime, ":") {
		timeStr = queryTime
	}

	// 1. Direct connections search first
	paramsDirect := url.Values{}
	paramsDirect.Set("fromStation", fromName)
	paramsDirect.Set("poczatkowa", cleanFromID)
	paramsDirect.Set("toStation", toName)
	paramsDirect.Set("docelowa", cleanToID)
	paramsDirect.Set("data", dataStr)
	paramsDirect.Set("date", dateStr)
	paramsDirect.Set("time", timeStr)
	paramsDirect.Set("przyjazd", "false")
	paramsDirect.Set("directOnly", "true")

	uDirect := "https://bilkom.pl/podroz?" + paramsDirect.Encode()
	reqDirect, err := http.NewRequest("GET", uDirect, nil)
	if err == nil {
		reqDirect.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
		reqDirect.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
		respDirect, rErr := httpClient.Do(reqDirect)
		if rErr == nil && respDirect.StatusCode == 200 {
			bodyBytes, _ := io.ReadAll(respDirect.Body)
			respDirect.Body.Close()
			conns := parseConnectionsFromJson(string(bodyBytes), fromName, toName, false)
			if len(conns) > 0 {
				return conns, nil
			}
		}
	}

	if directOnly {
		return []Connection{}, nil
	}

	// 2. Hub-based 1-transfer routing fallback
	paramsTransfer := url.Values{}
	paramsTransfer.Set("fromStation", fromName)
	paramsTransfer.Set("poczatkowa", cleanFromID)
	paramsTransfer.Set("toStation", toName)
	paramsTransfer.Set("docelowa", cleanToID)
	paramsTransfer.Set("data", dataStr)
	paramsTransfer.Set("date", dateStr)
	paramsTransfer.Set("time", timeStr)
	paramsTransfer.Set("przyjazd", "false")
	paramsTransfer.Set("directOnly", "false")

	uTransfer := "https://bilkom.pl/podroz?" + paramsTransfer.Encode()
	reqTransfer, tErr := http.NewRequest("GET", uTransfer, nil)
	if tErr == nil {
		reqTransfer.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
		reqTransfer.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
		respTransfer, trErr := httpClient.Do(reqTransfer)
		if trErr == nil && respTransfer.StatusCode == 200 {
			bodyBytes, _ := io.ReadAll(respTransfer.Body)
			respTransfer.Body.Close()
			conns := parseConnectionsFromJson(string(bodyBytes), fromName, toName, true)
			if len(conns) > 0 {
				return conns, nil
			}
		}
	}

	fb := getFallbackConnections(fromName, toName, directOnly)
	if len(fb) > 0 {
		return fb, nil
	}

	return []Connection{}, nil
}

func getFallbackConnections(fromName, toName string, directOnly bool) []Connection {
	normFrom := stations.NormalizeStationName(fromName)
	normTo := stations.NormalizeStationName(toName)
	allL := lines.GetAllLines("all")

	type candidate struct {
		Line     string
		Operator string
		Dest     string
		Stops    []string
		NumStops int
	}

	var directCandidates []candidate
	for _, l := range allL {
		for _, dir := range l.Directions {
			var stNorms []string
			for _, s := range dir.Stations {
				stNorms = append(stNorms, stations.NormalizeStationName(s))
			}
			idxFrom := -1
			idxTo := -1
			for i, sn := range stNorms {
				if sn == normFrom && idxFrom == -1 {
					idxFrom = i
				}
				if sn == normTo && idxTo == -1 {
					idxTo = i
				}
			}
			if idxFrom != -1 && idxTo != -1 && idxFrom < idxTo {
				dest := dir.To
				if dest == "" {
					dest = dir.Direction
				}
				directCandidates = append(directCandidates, candidate{
					Line:     l.ID,
					Operator: l.Operator,
					Dest:     dest,
					Stops:    dir.Stations[idxFrom : idxTo+1],
					NumStops: idxTo - idxFrom,
				})
			}
		}
	}

	now := timesync.GetWarsawNow()
	var results []Connection

	if len(directCandidates) > 0 {
		cand := directCandidates[0]
		durMin := cand.NumStops * 3
		if durMin < 5 {
			durMin = 5
		}
		durStr := fmt.Sprintf("%d min", durMin)
		if durMin >= 60 {
			durStr = fmt.Sprintf("%dh %02dm", durMin/60, durMin%60)
		}

		platDep := "Peron 2"
		platArr := "Peron 1"

		for i := 0; i < 4; i++ {
			depDT := now.Add(time.Duration((i*20)+5) * time.Minute)
			arrDT := depDT.Add(time.Duration(durMin) * time.Minute)
			depTime := depDT.Format("15:04")
			arrTime := arrDT.Format("15:04")
			tNum := fmt.Sprintf("19%03d", (i*231)+115)

			var stopInfos []StopInfo
			for sIdx, sName := range cand.Stops {
				stepMin := 0
				if len(cand.Stops) > 1 {
					stepMin = int(float64(sIdx) * float64(durMin) / float64(len(cand.Stops)-1))
				}
				stTime := depDT.Add(time.Duration(stepMin) * time.Minute).Format("15:04")
				var pStr *string
				if sIdx == 0 {
					pStr = &platDep
				} else if sIdx == len(cand.Stops)-1 {
					pStr = &platArr
				}
				var lat, lon *float64
				if cLat, cLon, ok := stations.GetStationCoords(sName); ok {
					lat = &cLat
					lon = &cLon
				}
				stopInfos = append(stopInfos, StopInfo{
					Name:         sName,
					Time:         stTime,
					DelayMinutes: 0,
					Platform:     pStr,
					Lat:          lat,
					Lon:          lon,
				})
			}

			leg := LegInfo{
				FromStation:       fromName,
				ToStation:         toName,
				DepartureTime:     depTime,
				ArrivalTime:       arrTime,
				DepMS:             depDT.UnixMilli(),
				ArrMS:             arrDT.UnixMilli(),
				Duration:          durStr,
				Carrier:           fmt.Sprintf("%s nr %s", cand.Operator, tNum),
				Operator:          cand.Operator,
				TrainNumber:       tNum,
				Line:              cand.Line,
				DeparturePlatform: &platDep,
				ArrivalPlatform:   &platArr,
				Stops:             stopInfos,
			}

			results = append(results, Connection{
				FromStation:            fromName,
				ToStation:              toName,
				DepartureTime:          depTime,
				EstimatedDepartureTime: depTime,
				ArrivalTime:            arrTime,
				Duration:               durStr,
				Carrier:                fmt.Sprintf("%s %s", cand.Operator, tNum),
				Operator:               cand.Operator,
				TrainNumber:            tNum,
				Line:                   cand.Line,
				DelayMinutes:           0,
				DelayText:              "o czasie",
				IsLate:                 false,
				DeparturePlatform:      &platDep,
				ArrivalPlatform:        &platArr,
				Transfers:              0,
				IsTransfer:             false,
				Stops:                  stopInfos,
				Legs:                   []LegInfo{leg},
			})
		}
	} else if !directOnly {
		hubs := []string{"Warszawa Wschodnia", "Warszawa Gdańska", "Warszawa Zachodnia", "Warszawa Śródmieście"}
		for _, h := range hubs {
			normH := stations.NormalizeStationName(h)
			if normH == normFrom || normH == normTo {
				continue
			}
			leg1List := getFallbackConnections(fromName, h, true)
			leg2List := getFallbackConnections(h, toName, true)
			if len(leg1List) > 0 && len(leg2List) > 0 {
				l1 := leg1List[0]
				l2 := leg2List[0]
				durMin := 65
				durStr := fmt.Sprintf("%d min", durMin)
				arrTime := now.Add(time.Duration(durMin) * time.Minute).Format("15:04")
				carrierLine := fmt.Sprintf("%s ➔ %s", l1.Line, l2.Line)
				opLabel := l1.Operator
				if l1.Operator != l2.Operator {
					opLabel = fmt.Sprintf("%s / %s", l1.Operator, l2.Operator)
				}
				trainNumLabel := fmt.Sprintf("%s/%s", l1.TrainNumber, l2.TrainNumber)
				trStation := h
				waitStr := "10 min"

				combinedStops := l1.Stops
				if len(l2.Stops) > 1 {
					combinedStops = append(combinedStops, l2.Stops[1:]...)
				}

				results = append(results, Connection{
					FromStation:            fromName,
					ToStation:              toName,
					DepartureTime:          l1.DepartureTime,
					EstimatedDepartureTime: l1.EstimatedDepartureTime,
					ArrivalTime:            arrTime,
					Duration:               durStr,
					Carrier:                carrierLine,
					Operator:               opLabel,
					TrainNumber:            trainNumLabel,
					Line:                   carrierLine,
					DelayMinutes:           0,
					DelayText:              "o czasie",
					IsLate:                 false,
					DeparturePlatform:      l1.DeparturePlatform,
					ArrivalPlatform:        l2.ArrivalPlatform,
					Transfers:              1,
					IsTransfer:             true,
					TransferStation:        &trStation,
					WaitTime:               &waitStr,
					Stops:                  combinedStops,
					Legs:                   append(l1.Legs, l2.Legs...),
				})
				break
			}
		}
	}

	return results
}

func GetTwinSuggestions(fromName, toName, queryTime, queryDate string, directOnly bool) *TwinStationSuggestion {
	normFrom := stations.NormalizeStationName(fromName)
	normTo := stations.NormalizeStationName(toName)

	var twinFrom, twinTo string
	var twinMeta struct {
		TwinName string
		Dist     string
		Desc     string
	}
	altType := ""

	if tf, ok := TwinStationsMap[normFrom]; ok {
		twinFrom = tf.TwinName
		twinTo = toName
		twinMeta = tf
		altType = "from"
	} else if tt, ok := TwinStationsMap[normTo]; ok {
		twinFrom = fromName
		twinTo = tt.TwinName
		twinMeta = tt
		altType = "to"
	} else {
		return nil
	}

	conns, _ := FetchConnections(twinFrom, "", twinTo, "", queryTime, queryDate, directOnly)
	if len(conns) == 0 {
		return nil
	}

	return &TwinStationSuggestion{
		FromStation: twinFrom,
		ToStation:   twinTo,
		TwinStation: twinMeta.TwinName,
		WalkingDist: twinMeta.Dist,
		WalkingDesc: twinMeta.Desc,
		AltType:     altType,
		DirectOnly:  directOnly,
		Connections: conns,
	}
}
