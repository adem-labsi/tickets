package main

import (
	"log"
	"net/http"
	"ticket/internal/db"
	"ticket/internal/tickets"
)

func main() {
	db.Setup()
	http.HandleFunc("GET /", tickets.Test)

	log.Println("Server is running on http://localhost:8080")
	log.Fatal(http.ListenAndServe(":8080", nil))

}
