package disruptions

import (
	"encoding/xml"
	"fmt"
	"net/http"
	"net/mail"
	"regexp"
	"strings"
	"sync"
	"time"

	"kolej-pwa/internal/timesync"
)

type Disruption struct {
	Source             string   `json:"source"`
	Title              string   `json:"title"`
	Description        string   `json:"description"`
	URL                string   `json:"url"`
	Published          string   `json:"published"`
	PublishedFormatted string   `json:"published_formatted,omitempty"`
	TimeAgo            string   `json:"time_ago,omitempty"`
	IsYesterday        bool     `json:"is_yesterday,omitempty"`
	DayLabel           string   `json:"day_label,omitempty"`
	Lines              []string `json:"lines"`
	HasDelay           bool     `json:"has_delay"`
	DelayMinutes       int      `json:"delay_minutes"`
	DelayText          *string  `json:"delay_text"`
	Category           string   `json:"category"`
}

type rssFeed struct {
	Channel struct {
		Items []struct {
			Title       string `xml:"title"`
			Link        string `xml:"link"`
			Description string `xml:"description"`
			PubDate     string `xml:"pubDate"`
		} `xml:"item"`
	} `xml:"channel"`
}

var (
	httpClient = &http.Client{Timeout: 7 * time.Second}
	reHTMLTag  = regexp.MustCompile(`<[^>]+>`)
	reSpaces   = regexp.MustCompile(`\s+`)

	// Twarde sygnały jednoznacznie wskazujące na kolej aglomeracyjną / SKM / KM
	strictRailPatterns = []*regexp.Regexp{
		regexp.MustCompile(`(?i)\bskm\b`),
		regexp.MustCompile(`(?i)\bs[1-4]0?\b`),
		regexp.MustCompile(`(?i)kolej(e|i|ach|om)?\s+mazowieck`),
		regexp.MustCompile(`\bKM\b`),
		regexp.MustCompile(`(?i)\b(pkp|plk|wkd)\b`),
		regexp.MustCompile(`(?i)\b(linia|linii|linią|linie|ruch|ruchu|przewoz(y|ów)|stacj(a|i|ę|e)|przystank(u|ów)|szlak(u|ów))\s+kolejow`),
		regexp.MustCompile(`(?i)\bpociąg(i|ów|ami|u)?\s+(skm|km|kolej|mazowieck|podmiejsk)`),
		regexp.MustCompile(`(?i)średnicow(a|ej|ym|y)\b`),
	}

	// Wykluczenia transportu miejskiego (metro, tramwaje, autobusy) bez twardych sygnałów kolejowych
	nonRailTransportPattern = regexp.MustCompile(`(?i)\b(metro|metra|metrze|metrem|m1|m2|tramwaj\p{L}*|autobus\p{L}*|mza)\b`)

	resolvedPatterns = []*regexp.Regexp{
		regexp.MustCompile(`(?i)\bzakończon[oay]\b`),
		regexp.MustCompile(`(?i)\bprzywrócon[oay]\b`),
		regexp.MustCompile(`(?i)\bodwołan[oay]\b`),
		regexp.MustCompile(`(?i)\bnormalny\s+ruch\b`),
		regexp.MustCompile(`(?i)\bkoniec\s+utrudnień\b`),
		regexp.MustCompile(`(?i)\bkomunikat\s+odwołany\b`),
	}

	allLineIDs = []string{
		"S1", "S2", "S3", "S30", "S4", "S40",
		"R1", "RE1", "R2", "RE2", "R3", "RE3", "R6", "R60", "RE6",
		"R7", "RE7", "R8", "RE8", "R80", "RE80", "R81", "R82",
		"R9", "RE9", "R90", "RE90", "R91", "RE91", "R21", "RE21",
		"R31", "RE31", "R61", "RE61", "R62", "RL",
	}
)

func cleanHTML(text string) string {
	res := reHTMLTag.ReplaceAllString(text, " ")
	res = reSpaces.ReplaceAllString(res, " ")
	return strings.TrimSpace(res)
}

func detectAffectedLines(title string, desc string, fallback []string) []string {
	combined := title + " " + desc
	var found []string
	seen := make(map[string]bool)

	for _, lid := range allLineIDs {
		pat := `(?i)\b` + regexp.QuoteMeta(lid) + `\b`
		if matched, _ := regexp.MatchString(pat, combined); matched {
			if !seen[lid] {
				seen[lid] = true
				found = append(found, lid)
			}
		}
	}

	if len(found) == 0 {
		return fallback
	}
	return found
}

func isResolvedOrOutdated(item Disruption, now time.Time) bool {
	combined := item.Title + " " + item.Description

	for _, p := range resolvedPatterns {
		if p.MatchString(combined) {
			return true
		}
	}

	titleLower := strings.ToLower(item.Title)
	for _, ign := range []string{"korekta rozkładu", "nowy rozkład", "więcej połączeń", "zmiana rozkładu jazdy"} {
		if strings.Contains(titleLower, ign) {
			return true
		}
	}

	if item.Published != "" {
		t, err := parsePubTime(item.Published)
		if err == nil {
			hoursAgo := now.Sub(t).Hours()
			if hoursAgo > 12 {
				return true
			}
			if t.Day() != now.Day() && hoursAgo > 6 {
				return true
			}
		}
	}

	return false
}

func parsePubTime(pub string) (time.Time, error) {
	pub = strings.TrimSpace(pub)
	// Try RFC1123 / RFC822 (standard RSS)
	t, err := mail.ParseDate(pub)
	if err == nil {
		return t, nil
	}
	// Try YYYY-MM-DD HH:MM
	formats := []string{
		"2006-01-02 15:04",
		"2006-01-02 15:04:05",
		"2006-01-02T15:04:05",
		"02.01.2006 15:04",
	}
	for _, f := range formats {
		if pt, pErr := time.Parse(f, pub); pErr == nil {
			return pt, nil
		}
	}
	return time.Time{}, fmt.Errorf("unknown date format")
}

func formatTimeAgo(pubTime time.Time, now time.Time) (string, string, bool, string) {
	diff := now.Sub(pubTime)
	var timeAgo string
	if diff < time.Minute {
		timeAgo = "przed chwilą"
	} else if diff < time.Hour {
		min := int(diff.Minutes())
		timeAgo = fmt.Sprintf("%d min temu", min)
	} else {
		h := int(diff.Hours())
		timeAgo = fmt.Sprintf("%d godz. temu", h)
	}

	formatted := pubTime.Format("15:04")
	isYesterday := pubTime.Day() != now.Day()
	dayLabel := "Dzisiaj"
	if isYesterday {
		dayLabel = "Wczoraj"
	}

	return formatted, timeAgo, isYesterday, dayLabel
}

func isRailDisruption(title, desc string) bool {
	combined := title + " " + desc
	hasStrictRail := false
	for _, pat := range strictRailPatterns {
		if pat.MatchString(combined) {
			hasStrictRail = true
			break
		}
	}
	if hasStrictRail {
		return true
	}
	if nonRailTransportPattern.MatchString(combined) {
		return false
	}
	// Ogólne słowo "kolej..." (np. kolej podmiejska) dopuszczamy tylko,
	// gdy komunikat nie dotyczy metra/tramwajów/autobusów.
	return regexp.MustCompile(`(?i)\bkolej\p{L}*\b`).MatchString(combined)
}

func fetchWTPDisruptions() []Disruption {
	url := "https://www.wtp.waw.pl/feed/?post_type=impediment"
	req, err := http.NewRequest("GET", url, nil)
	if err != nil {
		return nil
	}
	req.Header.Set("User-Agent", "Mozilla/5.0")

	resp, err := httpClient.Do(req)
	if err != nil || resp.StatusCode != 200 {
		return nil
	}
	defer resp.Body.Close()

	var feed rssFeed
	if err := xml.NewDecoder(resp.Body).Decode(&feed); err != nil {
		return nil
	}

	var list []Disruption
	for _, item := range feed.Channel.Items {
		cleanDesc := cleanHTML(item.Description)
		combined := strings.ToLower(item.Title + " " + cleanDesc)

		if isRailDisruption(item.Title, cleanDesc) {
			fallback := []string{"SKM"}
			if strings.Contains(combined, "koleje mazowieckie") || regexp.MustCompile(`\bKM\b`).MatchString(item.Title+" "+cleanDesc) {
				fallback = []string{"KM"}
			}
			lines := detectAffectedLines(item.Title, cleanDesc, fallback)

			list = append(list, Disruption{
				Source:       "WTP (SKM)",
				Title:        item.Title,
				Description:  cleanDesc,
				URL:          item.Link,
				Published:    item.PubDate,
				Lines:        lines,
				Category:     "notice",
				HasDelay:     false,
				DelayMinutes: 0,
			})
		}
	}
	return list
}

func fetchKMDisruptions() []Disruption {
	headers := map[string]string{
		"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
	}

	linesToCheck := [][2]string{
		{"/pl/utrudnienia/warszawski-wezel-kolejowy", "Warszawski Węzeł Kolejowy"},
		{"/pl/utrudnienia/warszawa-skierniewice", "R1: Warszawa - Skierniewice"},
		{"/pl/utrudnienia/warszawa-lukow-siedlce-czeremcha", "R2: Warszawa - Siedlce/Łuków"},
		{"/pl/utrudnienia/warszawa-kutno-plock", "R3: Warszawa - Kutno/Płock"},
		{"/pl/utrudnienia/warszawa-dzialdowo", "R9: Warszawa - Działdowo/Modlin"},
		{"/pl/utrudnienia/warszawa-deblin", "R7: Warszawa - Dęblin"},
		{"/pl/utrudnienia/warszawa-skarzysko-kamienna", "R8: Warszawa - Skarżysko-Kamienna/Radom"},
		{"/pl/utrudnienia/pociagi-lotniskowe", "RL: Pociągi lotniskowe"},
	}

	var wg sync.WaitGroup
	var mu sync.Mutex
	var list []Disruption

	reMain := regexp.MustCompile(`(?s)<main[^>]*>(.*?)</main>`)
	reDate := regexp.MustCompile(`([0-9]{4}-[0-9]{2}-[0-9]{2}\s+[0-9]{2}:[0-9]{2})`)

	for _, item := range linesToCheck {
		path, lineName := item[0], item[1]
		wg.Add(1)
		go func(p, name string) {
			defer wg.Done()
			u := "https://www.mazowieckie.com.pl" + p
			req, err := http.NewRequest("GET", u, nil)
			if err != nil {
				return
			}
			for k, v := range headers {
				req.Header.Set(k, v)
			}
			resp, err := httpClient.Do(req)
			if err != nil || resp.StatusCode != 200 {
				return
			}
			defer resp.Body.Close()

			buf := new(strings.Builder)
			var b [4096]byte
			for {
				n, rErr := resp.Body.Read(b[:])
				if n > 0 {
					buf.Write(b[:n])
				}
				if rErr != nil {
					break
				}
			}
			htmlContent := buf.String()
			mainM := reMain.FindStringSubmatch(htmlContent)
			if len(mainM) > 1 {
				clean := cleanHTML(mainM[1])
				if len(clean) > len(name)+30 {
					dateM := reDate.FindStringSubmatch(clean)
					pubDate := ""
					if len(dateM) > 1 {
						pubDate = dateM[1]
					}
					var fallbackLine []string
					if strings.Contains(name, ":") {
						fallbackLine = []string{strings.TrimSpace(strings.Split(name, ":")[0])}
					}
					linesFound := detectAffectedLines(name+" – utrudnienia w ruchu", clean, fallbackLine)

					descTrunc := clean
					if len(descTrunc) > 350 {
						descTrunc = descTrunc[:350] + "..."
					}

					mu.Lock()
					list = append(list, Disruption{
						Source:       "Koleje Mazowieckie",
						Title:        name + " – utrudnienia w ruchu",
						Description:  descTrunc,
						URL:          u,
						Published:    pubDate,
						Lines:        linesFound,
						Category:     "notice",
						HasDelay:     false,
						DelayMinutes: 0,
					})
					mu.Unlock()
				}
			}
		}(path, lineName)
	}

	wg.Wait()
	return list
}

func GetAllDisruptions() []Disruption {
	now := timesync.GetWarsawNow()

	var wg sync.WaitGroup
	var wtpList, kmList []Disruption

	wg.Add(2)
	go func() {
		defer wg.Done()
		wtpList = fetchWTPDisruptions()
	}()
	go func() {
		defer wg.Done()
		kmList = fetchKMDisruptions()
	}()
	wg.Wait()

	combined := append(wtpList, kmList...)
	filtered := make([]Disruption, 0)
	seenTitles := make(map[string]bool)

	for _, d := range combined {
		normTitle := strings.ToLower(strings.TrimSpace(d.Title))
		if seenTitles[normTitle] {
			continue
		}
		if isResolvedOrOutdated(d, now) {
			continue
		}
		seenTitles[normTitle] = true

		if d.Lines == nil {
			d.Lines = []string{}
		}

		if d.Published != "" {
			pt, err := parsePubTime(d.Published)
			if err == nil {
				formatted, timeAgo, isYesterday, dayLabel := formatTimeAgo(pt, now)
				d.PublishedFormatted = formatted
				d.TimeAgo = timeAgo
				d.IsYesterday = isYesterday
				d.DayLabel = dayLabel
			}
		}

		filtered = append(filtered, d)
	}

	return filtered
}
