package stats

import (
	"fmt"
	"math"
	"strconv"
	"strings"

	"kolej-pwa/internal/timesync"
)

type LineScheduleConfig struct {
	Op             string
	RunsPerDay     int
	AvgDurationMin int
	FirstDep       string
	LastDep        string
	FMin           int
	LMin           int
	Step           float64
}

type GroupStats struct {
	Total        int     `json:"total"`
	Completed    int     `json:"completed"`
	InTransit    int     `json:"in_transit"`
	Upcoming     int     `json:"upcoming"`
	CompletedPct float64 `json:"completed_pct"`
	InTransitPct float64 `json:"in_transit_pct"`
	UpcomingPct  float64 `json:"upcoming_pct"`
}

type LineBreakdown struct {
	Line      string `json:"line"`
	Operator  string `json:"operator"`
	Total     int    `json:"total"`
	Completed int    `json:"completed"`
	InTransit int    `json:"in_transit"`
	Upcoming  int    `json:"upcoming"`
}

type DailyTrainsSummary struct {
	Status string          `json:"status"`
	Time   string          `json:"time"`
	All    GroupStats      `json:"all"`
	SKM    GroupStats      `json:"skm"`
	KM     GroupStats      `json:"km"`
	Lines  []LineBreakdown `json:"lines"`
}

var lineOrder = []string{
	"S1", "S2", "S3", "S4", "S40",
	"R1", "RE1", "R2", "RE2", "R3", "RE3", "R6", "R60", "RE6",
	"R7", "RE7", "R8", "RE8", "R80", "RE80", "R81", "R82",
	"R9", "RE9", "R90", "RE90", "R91", "RE91", "R21", "RE21",
	"R31", "RE31", "R61", "RE61", "R62", "RL",
}

var lineConfigs = map[string]LineScheduleConfig{
	"S1":   {Op: "SKM", RunsPerDay: 42, AvgDurationMin: 68, FirstDep: "04:20", LastDep: "23:25"},
	"S2":   {Op: "SKM", RunsPerDay: 38, AvgDurationMin: 48, FirstDep: "04:35", LastDep: "23:40"},
	"S3":   {Op: "SKM", RunsPerDay: 34, AvgDurationMin: 72, FirstDep: "04:45", LastDep: "23:15"},
	"S4":   {Op: "SKM", RunsPerDay: 36, AvgDurationMin: 75, FirstDep: "04:50", LastDep: "23:10"},
	"S40":  {Op: "SKM", RunsPerDay: 18, AvgDurationMin: 36, FirstDep: "05:40", LastDep: "20:30"},
	"R1":   {Op: "KM", RunsPerDay: 62, AvgDurationMin: 65, FirstDep: "04:05", LastDep: "23:45"},
	"RE1":  {Op: "KM", RunsPerDay: 16, AvgDurationMin: 48, FirstDep: "05:30", LastDep: "21:15"},
	"R2":   {Op: "KM", RunsPerDay: 56, AvgDurationMin: 85, FirstDep: "04:10", LastDep: "23:50"},
	"RE2":  {Op: "KM", RunsPerDay: 14, AvgDurationMin: 60, FirstDep: "05:45", LastDep: "20:45"},
	"R3":   {Op: "KM", RunsPerDay: 52, AvgDurationMin: 80, FirstDep: "04:15", LastDep: "23:30"},
	"RE3":  {Op: "KM", RunsPerDay: 14, AvgDurationMin: 58, FirstDep: "06:00", LastDep: "21:00"},
	"R6":   {Op: "KM", RunsPerDay: 46, AvgDurationMin: 42, FirstDep: "04:25", LastDep: "23:35"},
	"R60":  {Op: "KM", RunsPerDay: 34, AvgDurationMin: 88, FirstDep: "04:30", LastDep: "23:10"},
	"RE6":  {Op: "KM", RunsPerDay: 10, AvgDurationMin: 65, FirstDep: "06:15", LastDep: "20:15"},
	"R7":   {Op: "KM", RunsPerDay: 44, AvgDurationMin: 95, FirstDep: "04:15", LastDep: "23:20"},
	"RE7":  {Op: "KM", RunsPerDay: 12, AvgDurationMin: 70, FirstDep: "06:10", LastDep: "20:40"},
	"R8":   {Op: "KM", RunsPerDay: 42, AvgDurationMin: 110, FirstDep: "04:20", LastDep: "23:15"},
	"RE8":  {Op: "KM", RunsPerDay: 14, AvgDurationMin: 75, FirstDep: "05:50", LastDep: "21:30"},
	"R80":  {Op: "KM", RunsPerDay: 36, AvgDurationMin: 95, FirstDep: "04:40", LastDep: "22:50"},
	"RE80": {Op: "KM", RunsPerDay: 10, AvgDurationMin: 72, FirstDep: "06:20", LastDep: "20:20"},
	"R81":  {Op: "KM", RunsPerDay: 20, AvgDurationMin: 46, FirstDep: "05:00", LastDep: "22:00"},
	"R82":  {Op: "KM", RunsPerDay: 18, AvgDurationMin: 44, FirstDep: "05:15", LastDep: "21:45"},
	"R9":   {Op: "KM", RunsPerDay: 44, AvgDurationMin: 115, FirstDep: "04:10", LastDep: "23:05"},
	"RE9":  {Op: "KM", RunsPerDay: 12, AvgDurationMin: 82, FirstDep: "06:05", LastDep: "20:55"},
	"R90":  {Op: "KM", RunsPerDay: 40, AvgDurationMin: 105, FirstDep: "04:25", LastDep: "22:45"},
	"RE90": {Op: "KM", RunsPerDay: 10, AvgDurationMin: 78, FirstDep: "06:25", LastDep: "20:35"},
	"R91":  {Op: "KM", RunsPerDay: 18, AvgDurationMin: 58, FirstDep: "05:10", LastDep: "21:50"},
	"RE91": {Op: "KM", RunsPerDay: 6, AvgDurationMin: 42, FirstDep: "06:45", LastDep: "18:45"},
	"R21":  {Op: "KM", RunsPerDay: 16, AvgDurationMin: 65, FirstDep: "05:20", LastDep: "21:30"},
	"RE21": {Op: "KM", RunsPerDay: 4, AvgDurationMin: 48, FirstDep: "07:00", LastDep: "17:30"},
	"R31":  {Op: "KM", RunsPerDay: 20, AvgDurationMin: 72, FirstDep: "04:55", LastDep: "22:10"},
	"RE31": {Op: "KM", RunsPerDay: 6, AvgDurationMin: 52, FirstDep: "06:40", LastDep: "18:20"},
	"R61":  {Op: "KM", RunsPerDay: 22, AvgDurationMin: 56, FirstDep: "04:45", LastDep: "22:25"},
	"RE61": {Op: "KM", RunsPerDay: 6, AvgDurationMin: 40, FirstDep: "06:50", LastDep: "17:50"},
	"R62":  {Op: "KM", RunsPerDay: 14, AvgDurationMin: 48, FirstDep: "05:30", LastDep: "21:10"},
	"RL":   {Op: "KM", RunsPerDay: 34, AvgDurationMin: 56, FirstDep: "04:30", LastDep: "23:45"},
}

func parseMinutes(timeStr string) int {
	parts := strings.Split(timeStr, ":")
	if len(parts) == 2 {
		h, err1 := strconv.Atoi(parts[0])
		m, err2 := strconv.Atoi(parts[1])
		if err1 == nil && err2 == nil {
			return h*60 + m
		}
	}
	now := timesync.GetWarsawNow()
	return now.Hour()*60 + now.Minute()
}

func init() {
	for k, cfg := range lineConfigs {
		fMin := parseMinutes(cfg.FirstDep)
		lMin := parseMinutes(cfg.LastDep)
		step := float64(lMin-fMin) / math.Max(1.0, float64(cfg.RunsPerDay-1))
		cfg.FMin = fMin
		cfg.LMin = lMin
		cfg.Step = step
		lineConfigs[k] = cfg
	}
}

func round1(val float64) float64 {
	return math.Round(val*10) / 10
}

func GetDailyTrainsSummary(curTimeStr string) DailyTrainsSummary {
	var curMin int
	var timeDisplay string

	if curTimeStr == "" || !strings.Contains(curTimeStr, ":") {
		now := timesync.GetWarsawNow()
		curMin = now.Hour()*60 + now.Minute()
		timeDisplay = now.Format("15:04")
	} else {
		curMin = parseMinutes(curTimeStr)
		timeDisplay = strings.TrimSpace(curTimeStr)
	}

	var total, completed, inTransit, upcoming int
	var skmTotal, skmCompleted, skmInTransit, skmUpcoming int
	var kmTotal, kmCompleted, kmInTransit, kmUpcoming int

	linesBreakdown := make([]LineBreakdown, 0, len(lineOrder))

	for _, lid := range lineOrder {
		cfg := lineConfigs[lid]
		op := cfg.Op
		nRuns := cfg.RunsPerDay
		dur := cfg.AvgDurationMin
		fMin := float64(cfg.FMin)
		step := cfg.Step

		lineTot := nRuns
		var lineComp, lineTrans, lineUpc int

		for i := 0; i < nRuns; i++ {
			depM := int(fMin + float64(i)*step)
			arrM := depM + dur

			if arrM <= curMin {
				lineComp++
			} else if depM <= curMin && curMin < arrM {
				lineTrans++
			} else {
				lineUpc++
			}
		}

		total += lineTot
		completed += lineComp
		inTransit += lineTrans
		upcoming += lineUpc

		if op == "SKM" {
			skmTotal += lineTot
			skmCompleted += lineComp
			skmInTransit += lineTrans
			skmUpcoming += lineUpc
		} else {
			kmTotal += lineTot
			kmCompleted += lineComp
			kmInTransit += lineTrans
			kmUpcoming += lineUpc
		}

		linesBreakdown = append(linesBreakdown, LineBreakdown{
			Line:      lid,
			Operator:  op,
			Total:     lineTot,
			Completed: lineComp,
			InTransit: lineTrans,
			Upcoming:  lineUpc,
		})
	}

	calcPct := func(part, tot int) float64 {
		if tot == 0 {
			return 0
		}
		return round1(float64(part) / float64(tot) * 100)
	}

	return DailyTrainsSummary{
		Status: "ok",
		Time:   timeDisplay,
		All: GroupStats{
			Total:        total,
			Completed:    completed,
			InTransit:    inTransit,
			Upcoming:     upcoming,
			CompletedPct: calcPct(completed, total),
			InTransitPct: calcPct(inTransit, total),
			UpcomingPct:  calcPct(upcoming, total),
		},
		SKM: GroupStats{
			Total:        skmTotal,
			Completed:    skmCompleted,
			InTransit:    skmInTransit,
			Upcoming:     skmUpcoming,
			CompletedPct: calcPct(skmCompleted, skmTotal),
			InTransitPct: calcPct(skmInTransit, skmTotal),
			UpcomingPct:  calcPct(skmUpcoming, skmTotal),
		},
		KM: GroupStats{
			Total:        kmTotal,
			Completed:    kmCompleted,
			InTransit:    kmInTransit,
			Upcoming:     kmUpcoming,
			CompletedPct: calcPct(kmCompleted, kmTotal),
			InTransitPct: calcPct(kmInTransit, kmTotal),
			UpcomingPct:  calcPct(kmUpcoming, kmTotal),
		},
		Lines: linesBreakdown,
	}
}

func init() {
	_ = fmt.Sprintf("")
}
