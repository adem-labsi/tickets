// Package events fans database changes out to the clients of GET /events.
// Postgres triggers NOTIFY with the changed table name; every subscriber
// receives it and the client re-reads what it shows. The HTTP stream is in
// handler (Event_view).
package events

import (
	"log"
	"sync"
	"time"

	"github.com/lib/pq"

	"ticket/internal/db"
)

// Names are every event a client may receive (contract
// events.schema.json#/$defs/EventName). Some name tables this API doesn't
// have yet; they are only sent after a reconnect, which costs one re-read.
var Names = []string{
	"tickets", "counters", "services", "priority_categories", "branches", "users",
	"settings", "texts", "assets", "displays", "display_commands", "ads", "playlists",
}

// Displays is sent when a display comes online or goes offline (its
// /events?monitor= stream opens or closes): no table changes then.
const Displays = "displays"

// Subscription receives events. Names that arrive while the reader is busy
// are merged (a set), so a slow client is never dropped an event: it gets
// each changed name once on its next read.
type Subscription struct {
	wake    chan struct{}
	dropped chan struct{} // closed by Drop_all
	pending map[string]struct{}
}

var (
	mu          sync.Mutex
	subscribers = map[*Subscription]struct{}{}
)

// Subscribe returns a new subscription. Call Close when done reading.
func Subscribe() *Subscription {
	s := &Subscription{wake: make(chan struct{}, 1), dropped: make(chan struct{}), pending: map[string]struct{}{}}
	mu.Lock()
	subscribers[s] = struct{}{}
	mu.Unlock()
	return s
}

// Close stops the subscription.
func (s *Subscription) Close() {
	mu.Lock()
	delete(subscribers, s)
	mu.Unlock()
}

// Dropped is closed when the subscription is dropped (Drop_all): the
// stream must end.
func (s *Subscription) Dropped() <-chan struct{} { return s.dropped }

// Drop_all ends every subscription, as a server restart would (dev tests:
// clients must reconnect and read everything again).
func Drop_all() {
	mu.Lock()
	defer mu.Unlock()
	for s := range subscribers {
		close(s.dropped)
		delete(subscribers, s)
	}
}

// Wake receives a value when Take has something to return.
func (s *Subscription) Wake() <-chan struct{} { return s.wake }

// Take returns the pending names, in Names order, and clears them.
func (s *Subscription) Take() []string {
	mu.Lock()
	defer mu.Unlock()
	var names []string
	for _, n := range Names {
		if _, ok := s.pending[n]; ok {
			names = append(names, n)
			delete(s.pending, n)
		}
	}
	for n := range s.pending { // a name outside Names
		names = append(names, n)
		delete(s.pending, n)
	}
	return names
}

// Broadcast sends name to every subscriber.
func Broadcast(name string) {
	mu.Lock()
	defer mu.Unlock()
	for s := range subscribers {
		s.pending[name] = struct{}{}
		select {
		case s.wake <- struct{}{}:
		default: // already woken
		}
	}
}

// Start listens on the Postgres notify channel in the background.
// before holds functions run on each database notification before clients
// hear of it (the settings cache reloads there, so a client that re-reads
// at once gets the new values).
var before []func(name string)

// Before registers fn to run, in the listener, before name is broadcast.
// Call it before Start.
func Before(fn func(name string)) { before = append(before, fn) }

func notify(name string) {
	for _, fn := range before {
		fn(name)
	}
	Broadcast(name)
}

func Start() {
	l := pq.NewListener(db.DSN, time.Second, time.Minute, func(ev pq.ListenerEventType, err error) {
		if err != nil {
			log.Println("events listener:", err)
		}
	})
	if err := l.Listen(db.Notify_channel); err != nil {
		log.Fatal("events listen: ", err)
	}
	go func() {
		for {
			select {
			case n := <-l.Notify:
				if n == nil {
					// Reconnected: notifications may have been missed, so
					// tell clients to re-read everything.
					for _, name := range Names {
						notify(name)
					}
					continue
				}
				notify(n.Extra)
			case <-time.After(90 * time.Second):
				go l.Ping()
			}
		}
	}()
}
