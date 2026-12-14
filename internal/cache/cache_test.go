package cache

import (
	"fmt"
	"testing"
	"time"
)

func TestMemoryCacheBoundedAndReclaimed(t *testing.T) {
	c := NewMemoryCache()
	for i := 0; i < maxCacheItems+50; i++ {
		c.Set(fmt.Sprintf("k-%d", i), i, time.Minute)
	}

	c.mu.RLock()
	size := len(c.items)
	c.mu.RUnlock()
	if size >= maxCacheItems {
		t.Fatalf("expected cache to reset below %d items, got %d", maxCacheItems, size)
	}

	c.Set("expired", 1, -time.Second)
	c.cleanup()
	c.mu.RLock()
	_, exists := c.items["expired"]
	c.mu.RUnlock()
	if exists {
		t.Fatalf("expected expired key to be removed by cleanup")
	}
}
