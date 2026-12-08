// Package tickets handles the ticket queue: the Ghuchet calls and finishes
// tickets, the Monitor Preview shows the called ones.
package tickets

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"time"

	"ticket/internal/db"
	"ticket/internal/handler"
	"ticket/internal/serializers"
)

func ReserveTicket(w http.ResponseWriter, req *http.Request) {

	w.Write([]byte("hello blyat"))

}

// Ticket is one issued ticket with its service's prefix and label.
type Ticket struct {
	ID         int64      `json:"id"`
	ServiceID  int        `json:"service_id"`
	Prefix     string     `json:"prefix"`
	Label      string     `json:"label"`
	Number     int        `json:"number"`
	Code       string     `json:"code"` // what's printed and shown, e.g. "A-012"
	Status     string     `json:"status"`
	Counter    *int       `json:"counter"`
	CreatedAt  time.Time  `json:"created_at"`
	CalledAt   *time.Time `json:"called_at"`
	FinishedAt *time.Time `json:"finished_at"`
}

// selectTicket must be followed by a WHERE clause; it joins the service.
const selectTicket = `
	SELECT t.id, t.service_id, s.prefix, s.label, t.number, t.status, t.counter,
	       t.created_at, t.called_at, t.finished_at
	FROM tickets t JOIN services s ON s.id = t.service_id `

type scanner interface{ Scan(dest ...any) error }

func scanTicket(row scanner) (Ticket, error) {
	var t Ticket
	err := row.Scan(&t.ID, &t.ServiceID, &t.Prefix, &t.Label, &t.Number, &t.Status,
		&t.Counter, &t.CreatedAt, &t.CalledAt, &t.FinishedAt)
	t.Code = fmt.Sprintf("%s-%03d", t.Prefix, t.Number)
	return t, err
}

func queryTickets(w http.ResponseWriter, query string, args ...any) ([]Ticket, bool) {
	rows, err := db.PG.Query(selectTicket+query, args...)
	if err != nil {
		handler.InternalError(w, err)
		return nil, false
	}
	defer rows.Close()
	list := []Ticket{}
	for rows.Next() {
		t, err := scanTicket(rows)
		if err != nil {
			handler.InternalError(w, err)
			return nil, false
		}
		list = append(list, t)
	}
	if err := rows.Err(); err != nil {
		handler.InternalError(w, err)
		return nil, false
	}
	return list, true
}

// Queue returns today's waiting tickets of a service, oldest first.
// GET /services/{id}/queue
func Queue(w http.ResponseWriter, r *http.Request) {
	id, err := handler.PathID(r)
	if err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	list, ok := queryTickets(w, `
		WHERE t.service_id = $1 AND t.issued_on = current_date AND t.status = 'waiting'
		ORDER BY t.id`, id)
	if ok {
		handler.WriteJSON(w, http.StatusOK, list)
	}
}

type callNextRequest struct {
	Counter int `json:"counter"`
}

// CallNext marks the oldest waiting ticket of the service as called at the
// given counter. Two counters calling at once never get the same ticket
// (FOR UPDATE SKIP LOCKED). Answers 404 when the queue is empty.
// POST /services/{id}/queue/next {counter}
func CallNext(w http.ResponseWriter, r *http.Request) {
	id, err := handler.PathID(r)
	if err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	var req callNextRequest
	if err := handler.ReadJSON(w, r, &req); err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := (serializers.FieldSerializerMap{
		"counter": &serializers.IntSerializer{Value: req.Counter, Serialize: func(s *serializers.IntSerializer) {
			s.Min(1).Max(999)
		}},
	}).MapSerialize(); err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}

	var ticketID int64
	err = db.PG.QueryRow(`
		UPDATE tickets SET status = 'called', counter = $2, called_at = now()
		WHERE id = (
			SELECT id FROM tickets
			WHERE service_id = $1 AND issued_on = current_date AND status = 'waiting'
			ORDER BY id
			LIMIT 1
			FOR UPDATE SKIP LOCKED
		)
		RETURNING id`, id, req.Counter).Scan(&ticketID)
	if errors.Is(err, sql.ErrNoRows) {
		handler.WriteError(w, http.StatusNotFound, "no waiting tickets")
		return
	}
	if err != nil {
		handler.InternalError(w, err)
		return
	}
	writeTicket(w, ticketID)
}

// Recall calls an already called ticket again, so the Monitor Preview shows
// it once more. Only tickets with status "called" can be recalled.
// POST /tickets/{id}/recall
func Recall(w http.ResponseWriter, r *http.Request) {
	id, err := handler.PathID(r)
	if err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := db.PG.Exec(`UPDATE tickets SET called_at = now() WHERE id = $1 AND status = 'called'`, id)
	if err != nil {
		handler.InternalError(w, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		handler.WriteError(w, http.StatusConflict, "ticket not found or not in called status")
		return
	}
	writeTicket(w, id)
}

type finishRequest struct {
	Status string `json:"status"`
}

// Finish marks a called ticket as served or skipped.
// PATCH /tickets/{id} {status: "served" | "skipped"}
func Finish(w http.ResponseWriter, r *http.Request) {
	id, err := handler.PathID(r)
	if err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	var req finishRequest
	if err := handler.ReadJSON(w, r, &req); err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := (serializers.FieldSerializerMap{
		"status": &serializers.StringSerializer{Value: req.Status, Serialize: func(s *serializers.StringSerializer) {
			s.OneOf("served", "skipped")
		}},
	}).MapSerialize(); err != nil {
		handler.WriteError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := db.PG.Exec(`
		UPDATE tickets SET status = $2, finished_at = now()
		WHERE id = $1 AND status = 'called'`, id, req.Status)
	if err != nil {
		handler.InternalError(w, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		handler.WriteError(w, http.StatusConflict, "ticket not found or not in called status")
		return
	}
	writeTicket(w, id)
}

func writeTicket(w http.ResponseWriter, id int64) {
	t, err := scanTicket(db.PG.QueryRow(selectTicket+`WHERE t.id = $1`, id))
	if err != nil {
		handler.InternalError(w, err)
		return
	}
	handler.WriteJSON(w, http.StatusOK, t)
}

// MonitorTickets returns the last 10 tickets called today, most recent call
// first. Status tells whether each is still being served ("called").
// GET /monitor/tickets
func MonitorTickets(w http.ResponseWriter, r *http.Request) {
	list, ok := queryTickets(w, `
		WHERE t.issued_on = current_date AND t.called_at IS NOT NULL
		ORDER BY t.called_at DESC
		LIMIT 10`)
	if ok {
		handler.WriteJSON(w, http.StatusOK, list)
	}
}
