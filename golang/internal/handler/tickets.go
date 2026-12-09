package handler

import (
	"net/http"

	"ticket/internal/db"
	"ticket/internal/serializers"
)

// List answers the active services (public: the kiosk uses it too).
// GET /services
func (v *ServiceView) List(w http.ResponseWriter, req *http.Request) {
	services, err := db.Service.ListActive()
	if err != nil {
		internalError(w, err)
		return
	}
	writeList(w, services)
}

// Queue answers today's waiting tickets of a service, oldest first.
// GET /services/{id}/queue
func (v *ServiceView) Queue(w http.ResponseWriter, req *http.Request) {
	id, ok := pathID(w, req)
	if !ok {
		return
	}
	tickets, err := db.Ticket.Waiting(id, 0)
	if err != nil {
		internalError(w, err)
		return
	}
	writeList(w, tickets)
}

// CallNext calls the oldest waiting ticket of the service to the given
// counter. 409 queue_empty when nobody is waiting.
// POST /services/{id}/queue/next {counter}
func (v *ServiceView) CallNext(w http.ResponseWriter, req *http.Request) {
	id, ok := pathID(w, req)
	if !ok {
		return
	}
	var body struct {
		Counter int `json:"counter"`
	}
	if err := readJSON(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if err := (serializers.FieldSerializerMap{
		"counter": &serializers.IntSerializer{Value: body.Counter, Serialize: func(s *serializers.IntSerializer) {
			s.Min(1).Max(999)
		}},
	}).MapSerialize(); err != nil {
		invalid(w, err)
		return
	}

	t, err := db.Ticket.CallNext(id, body.Counter)
	if err != nil {
		internalError(w, err)
		return
	}
	if t == nil {
		conflict(w, codeQueueEmpty, "no waiting tickets")
		return
	}
	writeJSON(w, http.StatusOK, t)
}

// Reserve will issue a ticket for the kiosk (not done yet).
// GET /ticket/reserve/{id}
func (v *TicketView) Reserve(w http.ResponseWriter, req *http.Request) {
	w.Write([]byte("hello blyat"))
}

// writeCalled answers t, or the reason it is nil: 404 when the ticket
// doesn't exist, 409 ticket_not_callable when it isn't in called status.
func writeCalled(w http.ResponseWriter, id int64, t *db.TicketTable) {
	if t != nil {
		writeJSON(w, http.StatusOK, t)
		return
	}
	existing, err := db.Ticket.ByID(id)
	if err != nil {
		internalError(w, err)
		return
	}
	if existing == nil {
		notFound(w, "ticket not found")
		return
	}
	conflict(w, codeTicketNotCallable, "ticket is "+existing.Status+", not called")
}

// Recall calls an already called ticket again, so displays show and
// announce it once more.
// POST /tickets/{id}/recall
func (v *TicketView) Recall(w http.ResponseWriter, req *http.Request) {
	id, ok := pathID(w, req)
	if !ok {
		return
	}
	t, err := db.Ticket.Recall(id)
	if err != nil {
		internalError(w, err)
		return
	}
	writeCalled(w, id, t)
}

// Finish marks a called ticket as served or skipped.
// PATCH /tickets/{id} {status: "served" | "skipped"}
func (v *TicketView) Finish(w http.ResponseWriter, req *http.Request) {
	id, ok := pathID(w, req)
	if !ok {
		return
	}
	var body struct {
		Status string `json:"status"`
	}
	if err := readJSON(w, req, &body); err != nil {
		invalid(w, err)
		return
	}
	if err := (serializers.FieldSerializerMap{
		"status": &serializers.StringSerializer{Value: body.Status, Serialize: func(s *serializers.StringSerializer) {
			s.OneOf(db.TicketServed, db.TicketSkipped)
		}},
	}).MapSerialize(); err != nil {
		invalid(w, err)
		return
	}
	t, err := db.Ticket.Finish(id, body.Status)
	if err != nil {
		internalError(w, err)
		return
	}
	writeCalled(w, id, t)
}

// Tickets answers the last 10 tickets called today, most recent call first.
// GET /monitor/tickets
func (v *MonitorView) Tickets(w http.ResponseWriter, req *http.Request) {
	tickets, err := db.Ticket.RecentCalls(10)
	if err != nil {
		internalError(w, err)
		return
	}
	writeList(w, tickets)
}

// Ads answers the ads to play now.
// GET /monitor/ads
func (v *MonitorView) Ads(w http.ResponseWriter, req *http.Request) {
	ads, err := db.Ad.Playing()
	if err != nil {
		internalError(w, err)
		return
	}
	writeList(w, ads)
}
