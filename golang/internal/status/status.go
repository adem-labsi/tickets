// Package status tracks, in real time, whether the local apps are up and
// which displays (Monitor Preview) are connected. The HTTP side is in
// handler (Status_view).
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

// check_interval matches the setup wizard's refresh (kRefreshIntervalMs).
const check_interval = 2 * time.Second

// App is the state of one local app.
type App struct {
	Name   string `json:"name"`
	Status string `json:"status"` // "up" or "down"
	Error  string `json:"error,omitempty"`
}

// Monitor is one connected display (one open /events?monitor=<key> stream).
type Monitor struct {
	ID           int64     `json:"id"`
	Name         string    `json:"name"` // the display key
	Address      string    `json:"address"`
	Connected_at time.Time `json:"connected_at"`
}

// Snapshot is what GET /status returns and /status/stream sends.
type Snapshot struct {
	Apps       []App     `json:"apps"`
	Monitors   []Monitor `json:"monitors"`
	Started_at time.Time `json:"started_at"` // when the Go API started
	Checked_at time.Time `json:"checked_at"` // last app check
}

var (
	mu          sync.Mutex
	apps        []App
	checked_at  time.Time
	monitors    = map[int64]Monitor{}
	next_id     int64
	subscribers = map[chan struct{}]struct{}{}
	started_at  = time.Now()

	nginx_addr = shared.Env("NGINX_ADDR", "127.0.0.1:80")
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
	if conn, err := d.DialContext(ctx, "tcp", nginx_addr); err != nil {
		ng.Status, ng.Error = "down", err.Error()
	} else {
		conn.Close()
	}
	result = append(result, ng)
	return result
}

// Start checks the apps every check_interval in the background and wakes
// subscribers only when something changed.
func Start() {
	update := func() {
		result := check()
		mu.Lock()
		defer mu.Unlock()
		checked_at = time.Now()
		if !slices.Equal(apps, result) {
			apps = result
			changed()
		}
	}
	update()
	go func() {
		for range time.Tick(check_interval) {
			update()
		}
	}()
}

// Monitor_connected registers a display stream and returns the function to
// call when it disconnects.
func Monitor_connected(key, address string) (disconnect func()) {
	mu.Lock()
	defer mu.Unlock()
	next_id++
	id := next_id
	monitors[id] = Monitor{ID: id, Name: key, Address: address, Connected_at: time.Now()}
	changed()
	return func() {
		mu.Lock()
		defer mu.Unlock()
		delete(monitors, id)
		changed()
	}
}

// Is_online reports whether a display with this key has a stream open.
func Is_online(key string) bool {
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
	s := Snapshot{Apps: slices.Clone(apps), Monitors: []Monitor{}, Started_at: started_at, Checked_at: checked_at}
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
