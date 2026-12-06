package lines

import (
	"encoding/json"
	"os"
	"regexp"
	"strings"
	"sync"
)

type Direction struct {
	ID        string   `json:"id"`
	Direction string   `json:"direction"`
	From      string   `json:"from"`
	To        string   `json:"to"`
	Summary   string   `json:"summary"`
	Stations  []string `json:"stations"`
}

type CommuterLine struct {
	ID          string      `json:"id"`
	Operator    string      `json:"operator"`
	Name        string      `json:"name"`
	Route       string      `json:"route"`
	Via         string      `json:"via"`
	Color       string      `json:"color"`
	Description string      `json:"description"`
	KeyStations []string    `json:"key_stations"`
	Directions  []Direction `json:"directions"`
}

var (
	linesMu  sync.RWMutex
	allLines []CommuterLine
	linesMap = make(map[string]CommuterLine)
)

func init() {
	loadLinesData()
}

func loadLinesData() {
	paths := []string{"static/lines_data.json", "../static/lines_data.json", "../../static/lines_data.json"}
	for _, p := range paths {
		b, err := os.ReadFile(p)
		if err == nil {
			var raw []CommuterLine
			if json.Unmarshal(b, &raw) == nil {
				linesMu.Lock()
				allLines = raw
				for _, l := range raw {
					linesMap[strings.ToUpper(l.ID)] = l
				}
				linesMu.Unlock()
				return
			}
		}
	}
}

func mergeOverlayIntoLine(l CommuterLine, overlays []OverlayDirection) CommuterLine {
	if len(overlays) == 0 {
		return l
	}
	dirs := make([]Direction, len(l.Directions))
	copy(dirs, l.Directions)

	existing := make(map[string]bool, len(dirs))
	for _, d := range dirs {
		existing[normalizeStationName(d.Direction)] = true
		existing[normalizeStationName(d.To)] = true
	}

	for _, ov := range overlays {
		norm := normalizeStationName(ov.Direction)
		if existing[norm] {
			continue
		}
		existing[norm] = true
		from := ov.SampleFrom
		if from == "" {
			from = "Warszawa"
		}
		dirs = append(dirs, Direction{
			ID:        "dyn_" + sanitizeID(l.ID+"_"+ov.Direction),
			Direction: ov.Direction,
			From:      from,
			To:        ov.Direction,
			Summary:   "Wariant wykryty automatycznie (" + ov.Source + ")",
			Stations:  ov.Stations,
		})
	}
	l.Directions = dirs
	return l
}

func synthesizeDynamicLine(lineID string, overlays []OverlayDirection) CommuterLine {
	op := "KM"
	color := "#16a34a"
	if len(overlays) > 0 && overlays[0].Operator != "" {
		op = overlays[0].Operator
	}
	if op == "SKM" {
		color = "#e11d48"
	}
	base := CommuterLine{
		ID:          lineID,
		Operator:    op,
		Name:        "Linia " + lineID,
		Route:       "Trasa wykryta automatycznie",
		Via:         "dane live Bilkom",
		Color:       color,
		Description: "Linia wykryta automatycznie przez monitor rozkładu jazdy.",
		KeyStations: []string{},
		Directions:  []Direction{},
	}
	return mergeOverlayIntoLine(base, overlays)
}

func GetAllLines(operator string) []CommuterLine {
	overlayMap := GetPromotedOverlayDirections()

	linesMu.RLock()
	defer linesMu.RUnlock()

	opClean := strings.ToLower(strings.TrimSpace(operator))
	seen := make(map[string]bool, len(allLines))
	var res []CommuterLine

	for _, l := range allLines {
		seen[strings.ToUpper(l.ID)] = true
		if opClean != "" && opClean != "all" && strings.ToLower(l.Operator) != opClean {
			continue
		}
		res = append(res, mergeOverlayIntoLine(l, overlayMap[strings.ToUpper(l.ID)]))
	}

	// Include completely new lines discovered & promoted in overlay
	for id, ovs := range overlayMap {
		if seen[id] {
			continue
		}
		synth := synthesizeDynamicLine(id, ovs)
		if opClean != "" && opClean != "all" && strings.ToLower(synth.Operator) != opClean {
			continue
		}
		res = append(res, synth)
	}

	return res
}

func GetLineByID(lineID string) (*CommuterLine, bool) {
	upperID := strings.ToUpper(strings.TrimSpace(lineID))
	overlayMap := GetPromotedOverlayDirections()

	linesMu.RLock()
	l, ok := linesMap[upperID]
	linesMu.RUnlock()

	if ok {
		merged := mergeOverlayIntoLine(l, overlayMap[upperID])
		return &merged, true
	}

	if ovs, hasOv := overlayMap[upperID]; hasOv && len(ovs) > 0 {
		synth := synthesizeDynamicLine(upperID, ovs)
		return &synth, true
	}
	return nil, false
}

// Strict alert filtering: prevents R8 alert from bleeding into R80, R81, R82
func MatchesLine(lineID string, noticeLines []string, title string, desc string) bool {
	upperLineID := strings.ToUpper(strings.TrimSpace(lineID))

	// 1. Explicit notice lines list match
	for _, nl := range noticeLines {
		if strings.ToUpper(strings.TrimSpace(nl)) == upperLineID {
			return true
		}
	}

	// 2. Strict regex word boundary check in title and description
	text := title + " " + desc
	pattern := `(?i)\b` + regexp.QuoteMeta(upperLineID) + `\b`
	matched, err := regexp.MatchString(pattern, text)
	if err == nil && matched {
		return true
	}

	// Also check Polish form like "linii R1", "linii S1", "linii RL"
	polishPattern := `(?i)\blini[iaę]\s+` + regexp.QuoteMeta(upperLineID) + `\b`
	pMatched, pErr := regexp.MatchString(polishPattern, text)
	if pErr == nil && pMatched {
		return true
	}

	return false
}
