package disruptions

import "testing"

func TestIsRailDisruption(t *testing.T) {
	tests := []struct {
		name  string
		title string
		desc  string
		want  bool
	}{
		{
			name:  "metro M1 trains should be excluded",
			title: "Utrudnienia w kursowaniu pociągów linii metra M1",
			desc:  "Z przyczyn technicznych pociągi metra linii M1 kursują z pominięciem stacji Centrum.",
			want:  false,
		},
		{
			name:  "metro M2 track issue should be excluded",
			title: "Utrudnienia na linii metra M2",
			desc:  "Zamknięty tor w kierunku stacji Bemowo.",
			want:  false,
		},
		{
			name:  "tram near Warszawa Centralna should be excluded",
			title: "Utrudnienia w kursowaniu tramwajów",
			desc:  "Zablokowane tory i uszkodzona sieć trakcyjna w rejonie Warszawa Centralna.",
			want:  false,
		},
		{
			name:  "MZA bus mentioning km distance should be excluded",
			title: "Zmiany tras autobusów MZA",
			desc:  "Objazd na odcinku 2 km w pobliżu Warszawa Zachodnia.",
			want:  false,
		},
		{
			name:  "SKM S1 and S2 disruption should be included",
			title: "Utrudnienia w kursowaniu pociągów SKM linii S1 i S2",
			desc:  "Możliwe opóźnienia pociągów na odcinku Warszawa Zachodnia – Warszawa Wschodnia.",
			want:  true,
		},
		{
			name:  "Koleje Mazowieckie disruption should be included",
			title: "Utrudnienia na sieci Kolei Mazowieckich",
			desc:  "Pociągi KM linii R1 kursują z opóźnieniem.",
			want:  true,
		},
		{
			name:  "Srednicowa line rail disruption should be included",
			title: "Utrudnienia na linii średnicowej",
			desc:  "Z powodu usterki rozjazdu występują opóźnienia pociągów.",
			want:  true,
		},
		{
			name:  "Rail disruption with metro M1 ticket honoring should be included",
			title: "Utrudnienia w kursowaniu pociągów SKM S1 oraz Kolei Mazowieckich",
			desc:  "Wprowadzono wzajemne honorowanie biletów ZTM/KM w metrze M1 i M2 oraz autobusach.",
			want:  true,
		},
		{
			name:  "SKM S30 disruption should be included",
			title: "Utrudnienia w kursowaniu pociągów SKM linii S30",
			desc:  "Pociągi linii S30 na odcinku Legionowo – Warszawa Targówek mogą być opóźnione.",
			want:  true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := isRailDisruption(tc.title, tc.desc); got != tc.want {
				t.Fatalf("isRailDisruption(%q, %q) = %v, want %v", tc.title, tc.desc, got, tc.want)
			}
		})
	}
}

func TestDetectAffectedLinesS30(t *testing.T) {
	lines := detectAffectedLines(
		"Utrudnienia na linii S30",
		"Pociągi SKM S30 do stacji Warszawa Targówek kursują z opóźnieniem.",
		[]string{"SKM"},
	)
	if len(lines) != 1 || lines[0] != "S30" {
		t.Fatalf("detectAffectedLines(...) = %v, want [S30]", lines)
	}
}
