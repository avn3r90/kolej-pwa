package stations

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
	"unicode"

	"golang.org/x/text/runes"
	"golang.org/x/text/transform"
	"golang.org/x/text/unicode/norm"
	"regexp"
)

var reExtID = regexp.MustCompile(`L=([0-9]+)`)

func ExtractExtID(stID string) string {
	stID = strings.TrimSpace(stID)
	if stID == "" {
		return ""
	}
	m := reExtID.FindStringSubmatch(stID)
	if len(m) > 1 {
		return m[1]
	}
	isDigits := true
	for _, c := range stID {
		if c < '0' || c > '9' {
			isDigits = false
			break
		}
	}
	if isDigits {
		return stID
	}
	return ""
}

type Station struct {
	ID    string   `json:"id"`
	Name  string   `json:"name"`
	ExtID *string  `json:"extId,omitempty"`
	Lat   *float64 `json:"lat,omitempty"`
	Lon   *float64 `json:"lon,omitempty"`
}

type StationCoord struct {
	Name string  `json:"name"`
	Lat  float64 `json:"lat"`
	Lon  float64 `json:"lon"`
}

var (
	stationCoordsMu sync.RWMutex
	stationCoords   = make(map[string]StationCoord)

	normalizedMap   = make(map[string]string)
	preNormalized   [][2]string
	extIDCacheMu    sync.RWMutex
	extIDCache      = make(map[string]string)
	httpClient      = &http.Client{Timeout: 6 * time.Second}
)

func CacheStationExtID(name, extID string) {
	norm := NormalizeStationName(name)
	clean := ExtractExtID(extID)
	if norm == "" || clean == "" {
		return
	}
	extIDCacheMu.Lock()
	extIDCache[norm] = clean
	extIDCacheMu.Unlock()
}

func GetCachedStationExtID(name string) string {
	norm := NormalizeStationName(name)
	if norm == "" {
		return ""
	}
	extIDCacheMu.RLock()
	id := extIDCache[norm]
	extIDCacheMu.RUnlock()
	return id
}

var PopularStations = []Station{
	{Name: "Warszawa Centralna", ID: "005100011"},
	{Name: "Warszawa Śródmieście", ID: "005100065"},
	{Name: "Warszawa Zachodnia", ID: "005100014"},
	{Name: "Warszawa Wschodnia", ID: "005100013"},
	{Name: "Warszawa Gdańska", ID: "005100012"},
	{Name: "Warszawa Wileńska", ID: "005100067"},
	{Name: "Warszawa Służewiec", ID: "005100108"},
	{Name: "Pruszków", ID: "005100037"},
	{Name: "Otwock", ID: "005100034"},
	{Name: "Legionowo", ID: "005100025"},
	{Name: "Piaseczno", ID: "005100035"},
}

var KMSKMStationsList = []string{
	// Węzeł Warszawski & linie SKM
	"Warszawa Centralna", "Warszawa Śródmieście", "Warszawa Zachodnia", "Warszawa Wschodnia",
	"Warszawa Gdańska", "Warszawa Włochy", "Warszawa Ochota", "Warszawa Powiśle", "Warszawa Stadion",
	"Warszawa Toruńska", "Warszawa Praga", "Warszawa Żerań", "Warszawa Płudy", "Warszawa Choszczówka",
	"Warszawa Zoo", "Warszawa Targówek", "Warszawa Wileńska", "Warszawa Rembertów", "Warszawa Wesoła",
	"Warszawa Wola Grzybowska", "Warszawa Wawer", "Warszawa Anin", "Warszawa Międzylesie", "Warszawa Radość",
	"Warszawa Miedzeszyn", "Warszawa Falenica", "Warszawa Michalin", "Warszawa Józefów", "Warszawa Świder",
	"Warszawa Aleje Jerozolimskie", "Warszawa Rakowiec", "Warszawa Żwirki i Wigury", "Warszawa Służewiec",
	"Warszawa Okęcie", "Warszawa Dawidy", "Warszawa Jeziorki", "Warszawa Powązki", "Warszawa Koło",
	"Warszawa Młynów", "Warszawa Wola", "Warszawa Główna", "Warszawa Ursus", "Warszawa Ursus Niedźwiadek",
	"Warszawa Gołąbki", "Warszawa Lotnisko Chopina", "Warszawa Zacisze-Wilno", "Warszawa Mokry Ług", "Warszawa Grochów",

	// Linia S1 & KM R1 (kierunek Pruszków / Grodzisk / Żyrardów / Skierniewice)
	"Piastów", "Pruszków", "Parzniew", "Brwinów", "Milanówek", "Grodzisk Mazowiecki", "Jaktorów",
	"Międzyborów", "Żyrardów", "Sucha Żyrardowska", "Jesionka", "Radziwiłłów Mazowiecki",
	"Skierniewice Rawka", "Skierniewice",

	// Linia S1 & KM R7 (kierunek Otwock / Celestynów / Pilawa / Dęblin)
	"Otwock", "Świdry Wielkie", "Pogorzel Warszawska", "Stara Wieś", "Celestynów", "Kołbiel", "Chrosna",
	"Zabieżki", "Augustówka", "Pilawa", "Garwolin", "Ruda Talubska", "Wola Rowska", "Łaskarzew Majdan",
	"Leokadia", "Sobolew", "Grabów Szlachecki", "Mika", "Życzyn", "Rokitnia Stara", "Dęblin",

	// Linia S2 & KM R2 / R21 (kierunek Sulejówek / Mińsk Maz. / Siedlce / Łuków / Czeremcha)
	"Sulejówek", "Sulejówek Miłosna", "Halinów", "Cisie", "Dębe Wielkie", "Nowy Konik", "Wrzosów",
	"Mińsk Mazowiecki Anielina", "Mińsk Mazowiecki", "Barcząca", "Mrozy", "Grodziszcze Mazowieckie",
	"Sosnowe", "Koszewnica", "Kotuń", "Sabinka", "Siedlce Zachodnie", "Siedlce", "Siedlce Wschodnie",
	"Białki Siedleckie", "Kosiorki", "Borki Kosy", "Dziewule", "Radomyśl", "Krynka Łukowska",
	"Łuków Zapowiednik", "Łuków", "Mordy", "Mordy Miasto", "Cierpigórz", "Niemojki", "Patków",
	"Platerów", "Sarnaki", "Fronołów", "Siemiatycze", "Sycze", "Nurzec", "Nowosiółki", "Borowiki", "Czeremcha",

	// Linie S3, S4, KM R9 / R90 / RL (kierunek Legionowo / Modlin / Nasielsk / Ciechanów / Mława / Działdowo)
	"Michałów Reginów", "Legionowo", "Legionowo Piaski", "Wieliszew", "Zegrze Południowe", "Nieporęt",
	"Dąbkowizna", "Radzymin", "Chotomów", "Janówek", "Nowy Dwór Mazowiecki", "Modlin", "Pomiechówek",
	"Brody Warszawskie", "Studzianki Nowe", "Nasielsk", "Kątne", "Jackowo Dworskie", "Świercze", "Gąsocin",
	"Kałęczyn", "Karniszyn", "Ciechanów Przemysłowy", "Ciechanów", "Czerwonka", "Konopki", "Stupsk Mazowiecki",
	"Wyszyny", "Mława", "Mława Miasto", "Iłowo", "Narzym", "Działdowo",

	// Linie S4, S40, KM R8 / R80 / R81 / R82 (kierunek Piaseczno / Warka / Radom / Skarżysko / Drzewica)
	"Nowa Iwiczna", "Piaseczno", "Zalesie Górne", "Ustanówek", "Czachówek Górny", "Czachówek Południowy",
	"Czachówek Wschodni", "Sułkowice", "Chynów", "Krężel", "Michalczew", "Grabów nad Pilicą", "Strzyżyna",
	"Dobieszyn", "Warka", "Warka Miasto", "Boże", "Kruszyna", "Wola Bierwiecka", "Bartodzieje", "Lesiów",
	"Radom Północny", "Radom Gołębiów", "Radom Główny", "Radom Południowy", "Rożki", "Ruda Wielka",
	"Wola Lipieniecka", "Jastrząb", "Gąsawy Rządowe", "Szydłowiec", "Lipowe Pole", "Skarżysko-Kamienna",
	"Góra Kalwaria", "Radom Krychnowice", "Kończyce Radomskie", "Wolanów", "Chronów Mniszek", "Wieniawa",
	"Skrzynno", "Przysucha", "Smogorzów Przysuski", "Janiszewice", "Drzewica",

	// Linia KM R3 / R31 (kierunek Błonie / Sochaczew / Łowicz / Kutno / Płock / Sierpc)
	"Ożarów Mazowiecki", "Płochocin", "Błonie", "Błonie Rokitno", "Witanów", "Boża Wola", "Seroki",
	"Teresin Niepokalanów", "Piasecznica", "Sochaczew", "Kornelin", "Leonów", "Kęszyce", "Jasionna Łowicka",
	"Bednary", "Mysłaków", "Arkadia", "Łowicz Główny", "Łowicz Przedmieście", "Jackowice", "Zosinów",
	"Żychlin", "Złotniki Kutnowskie", "Sklęczki", "Kutno", "Gostynin", "Łąck", "Płock", "Płock Radziwie",
	"Płock Trzepowo", "Sierpc",

	// Linia KM R6 / R60 / R61 (kierunek Wołomin / Tłuszcz / Łochów / Małkinia / Ostrołęka / Czyżew / Chorzele)
	"Ząbki", "Zielonka", "Kobyłka Ossów", "Kobyłka", "Wołomin", "Wołomin Słoneczna", "Zagościniec",
	"Dobczyn", "Klembów", "Jasienica Mazowiecka", "Tłuszcz", "Chrzęsne", "Mokra Wieś", "Barchów",
	"Łochów", "Ostrówek Węgrowski", "Topór", "Sadowne Węgrowskie", "Prostyń", "Małkinia", "Zaręby Kościelne",
	"Kietlanka", "Szulborze Wielkie", "Czyżew", "Grzebowce", "Pasieki", "Goworowo", "Gierwaty", "Ostrołęka",
	"Grabowo", "Jastrząbka", "Parciaki", "Olszewka", "Raszujka", "Chorzele", "Mostówka", "Wyszków",
	"Rybienko", "Somianka",

	// Linia KM R91 / R92 (kierunek Nasielsk – Sierpc)
	"Kownaty", "Cieksyn", "Wkra", "Dalanówek", "Płońsk", "Arcelin", "Baboszewo", "Kaczorowy",
	"Raciąż", "Koziebrody", "Zawidz", "Zawidz Kościelny",
}

func NormalizeStationName(text string) string {
	if text == "" {
		return ""
	}
	t := strings.ToLower(text)
	t = strings.ReplaceAll(t, "ł", "l")
	t = strings.ReplaceAll(t, "Ł", "l")
	t = strings.TrimSpace(t)

	// Remove diacritics
	tr := transform.Chain(norm.NFD, runes.Remove(runes.In(unicode.Mn)), norm.NFC)
	res, _, _ := transform.String(tr, t)
	return res
}

func init() {
	for _, s := range KMSKMStationsList {
		normS := NormalizeStationName(s)
		normalizedMap[normS] = s
		preNormalized = append(preNormalized, [2]string{s, normS})
	}
	for _, p := range PopularStations {
		CacheStationExtID(p.Name, p.ID)
	}
	loadStationCoords()
}

func loadStationCoords() {
	paths := []string{"data/station_coords.json", "backend/station_coords.json"}
	for _, p := range paths {
		b, err := os.ReadFile(p)
		if err == nil {
			var raw map[string]StationCoord
			if json.Unmarshal(b, &raw) == nil {
				stationCoordsMu.Lock()
				stationCoords = raw
				stationCoordsMu.Unlock()
				return
			}
		}
	}
}

func GetStationCoords(stationName string) (float64, float64, bool) {
	norm := NormalizeStationName(stationName)
	stationCoordsMu.RLock()
	defer stationCoordsMu.RUnlock()

	if sc, ok := stationCoords[norm]; ok {
		return sc.Lat, sc.Lon, true
	}
	return 0, 0, false
}

func IsKMSKMStation(stationName string) bool {
	norm := NormalizeStationName(stationName)
	if _, ok := normalizedMap[norm]; ok {
		return true
	}

	for k := range normalizedMap {
		if strings.HasPrefix(norm, k) || (len(norm) >= 6 && strings.HasPrefix(k, norm)) {
			return true
		}
	}

	if strings.HasPrefix(norm, "warszawa") {
		return true
	}
	return false
}

func FindCandidateStations(query string, limit int) []string {
	normQ := NormalizeStationName(query)
	if len(normQ) < 2 {
		return nil
	}

	var matches []string
	seen := make(map[string]bool)

	// Exact prefix matches first
	for _, item := range preNormalized {
		s, normS := item[0], item[1]
		if strings.HasPrefix(normS, normQ) && !seen[s] {
			seen[s] = true
			matches = append(matches, s)
			if len(matches) >= limit {
				return matches
			}
		}
	}

	// Substring matches next
	for _, item := range preNormalized {
		s, normS := item[0], item[1]
		if strings.Contains(normS, normQ) && !seen[s] {
			seen[s] = true
			matches = append(matches, s)
			if len(matches) >= limit {
				return matches
			}
		}
	}

	return matches
}

type bilkomSearchResponse struct {
	Stations []struct {
		ID       interface{} `json:"id"`
		Name     string      `json:"name"`
		ExtID    *string     `json:"extId"`
		GeoPoint *struct {
			Lat float64 `json:"lat"`
			Lon float64 `json:"lon"`
		} `json:"geoPoint"`
	} `json:"stations"`
}

func SearchStations(query string) ([]Station, error) {
	qClean := strings.TrimSpace(query)
	if len(qClean) < 2 {
		return []Station{}, nil
	}

	u := fmt.Sprintf("https://bilkom.pl/stacje/szukaj?q=%s", url.QueryEscape(qClean))
	req, err := http.NewRequest("GET", u, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")
	req.Header.Set("Accept", "application/json, text/javascript, */*; q=0.01")
	req.Header.Set("X-Requested-With", "XMLHttpRequest")

	resp, err := httpClient.Do(req)
	var results []Station
	seenIDs := make(map[string]bool)

	if err == nil && resp.StatusCode == 200 {
		defer resp.Body.Close()
		var bResp bilkomSearchResponse
		if json.NewDecoder(resp.Body).Decode(&bResp) == nil {
			for _, s := range bResp.Stations {
				if !IsKMSKMStation(s.Name) {
					continue
				}
				idStr := fmt.Sprintf("%v", s.ID)
				if seenIDs[idStr] {
					continue
				}
				seenIDs[idStr] = true

				var lat, lon *float64
				if s.GeoPoint != nil {
					latVal := s.GeoPoint.Lat
					lonVal := s.GeoPoint.Lon
					lat = &latVal
					lon = &lonVal
				} else if cLat, cLon, ok := GetStationCoords(s.Name); ok {
					lat = &cLat
					lon = &cLon
				}

				extID := s.ExtID
				if extID == nil || *extID == "" {
					extracted := ExtractExtID(idStr)
					if extracted != "" {
						extID = &extracted
					}
				}
				if extID != nil && *extID != "" {
					CacheStationExtID(s.Name, *extID)
				}

				results = append(results, Station{
					ID:    idStr,
					Name:  s.Name,
					ExtID: extID,
					Lat:   lat,
					Lon:   lon,
				})
			}
		}
	}

	// Fallback to candidate completion if less than 3 results returned
	if len(results) < 3 {
		candidates := FindCandidateStations(qClean, 4)
		for _, cand := range candidates {
			candURL := fmt.Sprintf("https://bilkom.pl/stacje/szukaj?q=%s", url.QueryEscape(cand))
			cReq, _ := http.NewRequest("GET", candURL, nil)
			cReq.Header.Set("User-Agent", "Mozilla/5.0")
			cReq.Header.Set("X-Requested-With", "XMLHttpRequest")
			cResp, cErr := httpClient.Do(cReq)
			if cErr == nil && cResp.StatusCode == 200 {
				var cbResp bilkomSearchResponse
				json.NewDecoder(cResp.Body).Decode(&cbResp)
				cResp.Body.Close()
				for _, s := range cbResp.Stations {
					idStr := fmt.Sprintf("%v", s.ID)
					if IsKMSKMStation(s.Name) && !seenIDs[idStr] {
						seenIDs[idStr] = true
						var lat, lon *float64
						if s.GeoPoint != nil {
							latVal := s.GeoPoint.Lat
							lonVal := s.GeoPoint.Lon
							lat = &latVal
							lon = &lonVal
						} else if cLat, cLon, ok := GetStationCoords(s.Name); ok {
							lat = &cLat
							lon = &cLon
						}
						extID := s.ExtID
						if extID == nil || *extID == "" {
							extracted := ExtractExtID(idStr)
							if extracted != "" {
								extID = &extracted
							}
						}
						if extID != nil && *extID != "" {
							CacheStationExtID(s.Name, *extID)
						}
						results = append(results, Station{
							ID:    idStr,
							Name:  s.Name,
							ExtID: extID,
							Lat:   lat,
							Lon:   lon,
						})
					}
				}
			}
		}
	}

	return results, nil
}
