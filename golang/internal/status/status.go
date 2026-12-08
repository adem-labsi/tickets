// Package status reports, in real time, whether the local apps are up and
// which Monitor Preview screens are connected.
//
// GET /status         snapshot as JSON
// GET /status/stream  SSE: a "status" event with the full snapshot right
//
//	away, then again whenever an app goes up/down or a
//	monitor connects/disconnects
package status

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"slices"
	"sync"
	"time"

	"ticket/internal/db"
	"ticket/internal/handler"
)

// checkInterval matches the setup wizard's refresh (kRefreshIntervalMs).
const checkInterval = 2 * time.Second

// App is the state of one local app.
type App struct {
	Name   string `json:"name"`
	Status string `json:"status"` // "up" or "down"
	Error  string `json:"error,omitempty"`
}

// Monitor is one connected Monitor Preview (one open /events?monitor=... stream).
type Monitor struct {
	ID          int64     `json:"id"`
	Name        string    `json:"name"`
	Address     string    `json:"address"`
	ConnectedAt time.Time `json:"connected_at"`
}

// Snapshot is what /status returns and /status/stream sends.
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

	nginxAddr = func() string {
		if v := os.Getenv("NGINX_ADDR"); v != "" {
			return v
		}
		return "127.0.0.1:80"
	}()
)

// changed wakes every stream so it sends a fresh snapshot. Must hold mu.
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

// Start checks the apps every checkInterval in the background and notifies
// streams only when something changed.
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

// MonitorConnected registers a monitor and returns the function to call
// when it disconnects.
func MonitorConnected(name, address string) (disconnect func()) {
	mu.Lock()
	defer mu.Unlock()
	nextID++
	id := nextID
	monitors[id] = Monitor{ID: id, Name: name, Address: address, ConnectedAt: time.Now()}
	changed()
	return func() {
		mu.Lock()
		defer mu.Unlock()
		delete(monitors, id)
		changed()
	}
}

func snapshot() Snapshot {
	mu.Lock()
	defer mu.Unlock()
	s := Snapshot{Apps: slices.Clone(apps), Monitors: []Monitor{}, StartedAt: startedAt, CheckedAt: checkedAt}
	for _, m := range monitors {
		s.Monitors = append(s.Monitors, m)
	}
	slices.SortFunc(s.Monitors, func(a, b Monitor) int { return int(a.ID - b.ID) })
	return s
}

// Get returns the current snapshot.
// GET /status
func Get(w http.ResponseWriter, r *http.Request) {
	handler.WriteJSON(w, http.StatusOK, snapshot())
}

// Stream sends the snapshot now and on every change.
// GET /status/stream
func Stream(w http.ResponseWriter, r *http.Request) {
	rc := http.NewResponseController(w)
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	wake := make(chan struct{}, 1)
	wake <- struct{}{} // send the first snapshot immediately
	mu.Lock()
	subscribers[wake] = struct{}{}
	mu.Unlock()
	defer func() {
		mu.Lock()
		delete(subscribers, wake)
		mu.Unlock()
	}()

	keepAlive := time.NewTicker(25 * time.Second)
	defer keepAlive.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-wake:
			data, err := json.Marshal(snapshot())
			if err != nil {
				return
			}
			fmt.Fprintf(w, "event: status\ndata: %s\n\n", data)
		case <-keepAlive.C:
			fmt.Fprint(w, ": keep-alive\n\n")
		}
		if err := rc.Flush(); err != nil {
			return
		}
	}
}
