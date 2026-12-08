package main

import (
	"log"
	"net/http"

	"ticket/internal/ads"
	"ticket/internal/auth"
	"ticket/internal/db"
	"ticket/internal/events"
	"ticket/internal/services"
	"ticket/internal/status"
	"ticket/internal/tickets"
)

func main() {
	db.Setup()
	auth.EnsureAdmin()
	ads.Setup()
	events.Start()
	status.Start()

	admin := func(h http.HandlerFunc) http.HandlerFunc { return auth.Require(h, auth.RoleAdmin) }
	staff := func(h http.HandlerFunc) http.HandlerFunc {
		return auth.Require(h, auth.RoleAdmin, auth.RoleGuichet)
	}

	// Kiosk (public)
	http.HandleFunc("GET /ticket/reserve/{id}", tickets.ReserveTicket)
	http.HandleFunc("GET /services", services.List)

	// Auth
	http.HandleFunc("POST /auth/login", auth.Login)
	http.HandleFunc("POST /auth/logout", staff(auth.Logout))
	http.HandleFunc("GET /auth/me", staff(auth.Me))

	// User management
	http.HandleFunc("GET /users", admin(auth.ListUsers))
	http.HandleFunc("POST /users", admin(auth.CreateUser))
	http.HandleFunc("PUT /users/{id}", admin(auth.UpdateUser))
	http.HandleFunc("DELETE /users/{id}", admin(auth.DeleteUser))

	// Ghuchet
	http.HandleFunc("GET /services/{id}/queue", staff(tickets.Queue))
	http.HandleFunc("POST /services/{id}/queue/next", staff(tickets.CallNext))
	http.HandleFunc("POST /tickets/{id}/recall", staff(tickets.Recall))
	http.HandleFunc("PATCH /tickets/{id}", staff(tickets.Finish))

	// Ads management
	http.HandleFunc("GET /ads", admin(ads.List))
	http.HandleFunc("POST /ads", admin(ads.Create))
	http.HandleFunc("PUT /ads/{id}", admin(ads.Update))
	http.HandleFunc("DELETE /ads/{id}", admin(ads.Delete))

	// Monitor Preview (public, read only)
	http.HandleFunc("GET /monitor/tickets", tickets.MonitorTickets)
	http.HandleFunc("GET /monitor/ads", ads.MonitorList)

	// Live updates (public). Monitors add ?monitor=<name> to show in /status.
	http.HandleFunc("GET /events", events.Stream)

	// Apps status + connected monitors
	http.HandleFunc("GET /status", admin(status.Get))
	http.HandleFunc("GET /status/stream", admin(status.Stream))

	log.Println("Server is running on http://localhost:8080")
	log.Fatal(http.ListenAndServe(":8080", nil))
}
