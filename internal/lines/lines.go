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
	paths := []string{"static/lines_data.json", "../static/lines_data.json"}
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

func GetAllLines(operator string) []CommuterLine {
	linesMu.RLock()
	defer linesMu.RUnlock()

	opClean := strings.ToLower(strings.TrimSpace(operator))
	if opClean == "" || opClean == "all" {
		res := make([]CommuterLine, len(allLines))
		copy(res, allLines)
		return res
	}

	var res []CommuterLine
	for _, l := range allLines {
		if strings.ToLower(l.Operator) == opClean {
			res = append(res, l)
		}
	}
	return res
}

func GetLineByID(lineID string) (*CommuterLine, bool) {
	linesMu.RLock()
	defer linesMu.RUnlock()

	l, ok := linesMap[strings.ToUpper(lineID)]
	if !ok {
		return nil, false
	}
	return &l, true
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
