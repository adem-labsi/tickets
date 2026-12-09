// Package status tracks, in real time, whether the local apps are up and
// which displays (Monitor Preview) are connected. The HTTP side is in
// handler (StatusView).
package status

import (
	"context"
	"net"
	"slices"
	"sync"
	"time"

	"ticket/internal/db"
	"ticket/internal/shared"
)

// checkInterval matches the setup wizard's refresh (kRefreshIntervalMs).
const checkInterval = 2 * time.Second

// App is the state of one local app.
type App struct {
	Name   string `json:"name"`
	Status string `json:"status"` // "up" or "down"
	Error  string `json:"error,omitempty"`
}

// Monitor is one connected display (one open /events?monitor=<key> stream).
type Monitor struct {
	ID          int64     `json:"id"`
	Name        string    `json:"name"` // the display key
	Address     string    `json:"address"`
	ConnectedAt time.Time `json:"connected_at"`
}

// Snapshot is what GET /status returns and /status/stream sends.
type Snapshot struct {
	Apps      []App     `json:"apps"`
	Monitors  []Monitor `json:"monitors"`
	StartedAt time.Time `json:"started_at"` // when the Go API started
	CheckedAt time.Time `json:"checked_at"` // last app check
}

var (
	mu          sync.Mutex
	apps        []App
	checkedAt   time.Time
	monitors    = map[int64]Monitor{}
	nextID      int64
	subscribers = map[chan struct{}]struct{}{}
	startedAt   = time.Now()

	nginxAddr = shared.Env("NGINX_ADDR", "127.0.0.1:80")
)

// changed wakes every subscriber. Must hold mu.
func changed() {
	for ch := range subscribers {
		select {
		case ch <- struct{}{}:
		default: // already has a pending wake-up
		}
	}
}

func check() []App {
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()

	result := []App{{Name: "Go API", Status: "up"}}

	pg := App{Name: "PostgreSQL", Status: "up"}
	if err := db.PG.PingContext(ctx); err != nil {
		pg.Status, pg.Error = "down", err.Error()
	}
	result = append(result, pg)

	ng := App{Name: "nginx", Status: "up"}
	var d net.Dialer
	if conn, err := d.DialContext(ctx, "tcp", nginxAddr); err != nil {
		ng.Status, ng.Error = "down", err.Error()
	} else {
		conn.Close()
	}
	result = append(result, ng)
	return result
}

// Start checks the apps every checkInterval in the background and wakes
// subscribers only when something changed.
func Start() {
	update := func() {
		result := check()
		mu.Lock()
		defer mu.Unlock()
		checkedAt = time.Now()
		if !slices.Equal(apps, result) {
			apps = result
			changed()
		}
	}
	update()
	go func() {
		for range time.Tick(checkInterval) {
			update()
		}
	}()
}

// MonitorConnected registers a display stream and returns the function to
// call when it disconnects.
func MonitorConnected(key, address string) (disconnect func()) {
	mu.Lock()
	defer mu.Unlock()
	nextID++
	id := nextID
	monitors[id] = Monitor{ID: id, Name: key, Address: address, ConnectedAt: time.Now()}
	changed()
	return func() {
		mu.Lock()
		defer mu.Unlock()
		delete(monitors, id)
		changed()
	}
}

// IsOnline reports whether a display with this key has a stream open.
func IsOnline(key string) bool {
	mu.Lock()
	defer mu.Unlock()
	for _, m := range monitors {
		if m.Name == key {
			return true
		}
	}
	return false
}

// Current returns the current snapshot.
func Current() Snapshot {
	mu.Lock()
	defer mu.Unlock()
	s := Snapshot{Apps: slices.Clone(apps), Monitors: []Monitor{}, StartedAt: startedAt, CheckedAt: checkedAt}
	for _, m := range monitors {
		s.Monitors = append(s.Monitors, m)
	}
	slices.SortFunc(s.Monitors, func(a, b Monitor) int { return int(a.ID - b.ID) })
	return s
}

// Subscribe returns a channel that receives a value right away and then
// after every change, and the function to call when done.
func Subscribe() (<-chan struct{}, func()) {
	wake := make(chan struct{}, 1)
	wake <- struct{}{}
	mu.Lock()
	subscribers[wake] = struct{}{}
	mu.Unlock()
	return wake, func() {
		mu.Lock()
		delete(subscribers, wake)
		mu.Unlock()
	}
}
