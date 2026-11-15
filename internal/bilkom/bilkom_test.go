package bilkom

import (
	"testing"
)

func TestFetchTrainStops(t *testing.T) {
	// Test empty URL
	emptyStops, err := FetchTrainStops("")
	if err != nil {
		t.Fatalf("unexpected error for empty url: %v", err)
	}
	if len(emptyStops) != 0 {
		t.Fatalf("expected 0 stops, got %d", len(emptyStops))
	}
}

func TestParseRomanPlatform(t *testing.T) {
	cases := []struct {
		input     string
		wantPlat  string
		wantTrack string
	}{
		{"I / 2", "Peron 1", "Tor 2"},
		{"II / 1", "Peron 2", "Tor 1"},
		{"3", "Peron 3", ""},
		{"", "", ""},
	}

	for _, c := range cases {
		p, tr := parseRomanPlatform(c.input)
		pGot := ""
		if p != nil {
			pGot = *p
		}
		trGot := ""
		if tr != nil {
			trGot = *tr
		}
		if pGot != c.wantPlat || trGot != c.wantTrack {
			t.Errorf("parseRomanPlatform(%q) = (%q, %q), want (%q, %q)", c.input, pGot, trGot, c.wantPlat, c.wantTrack)
		}
	}
}
