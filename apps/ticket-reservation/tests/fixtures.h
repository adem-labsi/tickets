#pragma once

#include <QJsonDocument>
#include <QJsonObject>

// A /live answer for the kiosk and a POST /tickets answer, as the Go API
// sends them (snake_case keys, integer ids).
inline QJsonObject live_fixture()
{
    return QJsonDocument::fromJson(R"({
      "server_time": "2026-12-09T09:00:00+01:00",
      "branch": {"id": 1, "code": "main", "name": {"fr": "Agence principale", "en": "Main branch", "ar": "الوكالة الرئيسية"}, "timezone": "Africa/Algiers", "active": true},
      "services": [{"id": 3, "code": "A", "name": {"fr": "Caisse", "ar": "الصندوق"}, "active": true, "sort_order": 0, "color": "#0B3D91", "icon": null}],
      "priority_categories": [],
      "counters": [],
      "queues": [{"branch_id": 1, "service_id": 3, "waiting_count": 4, "estimated_wait_sec": 1250, "next_tickets": [], "last_call": null}],
      "recent_calls": [],
      "settings": {
        "kiosk.default_language": "fr",
        "brand.name": {"fr": "Banque Test", "en": "Test Bank", "ar": ""},
        "ticket.languages": ["fr", "en"],
        "ticket.fields": ["bankName", "branchName", "header", "number", "service", "dateTime", "queueInfo", "footer", "qr"],
        "ticket.header_text": {"fr": "Bienvenue", "en": "Welcome"},
        "ticket.footer_text": {"fr": "Merci de votre patience", "en": "Thank you for waiting"},
        "ticket.paper_width_mm": "80",
        "ticket.show_position": true,
        "ticket.show_estimated_wait": true,
        "ticket.qr_content": "{branchCode}-{serviceCode}-{number}-{ticketId}"
      },
      "texts": {
        "kiosk.people_waiting": {"fr": "{count} en attente", "en": "{count} waiting", "ar": "{count} في الانتظار"},
        "ticket.number": {"fr": "Votre numéro", "en": "Your number"},
        "ticket.service": {"fr": "Service", "en": "Service"},
        "ticket.people_ahead": {"fr": "Personnes avant vous : {count}", "en": "People ahead of you: {count}"},
        "ticket.estimated_wait": {"fr": "Attente estimée : {minutes} min", "en": "Estimated wait: {minutes} min"},
        "ticket.issued_at": {"fr": "Émis le {date} à {time}", "en": "Issued {date} at {time}"}
      },
      "assets": []
    })").object();
}

inline QJsonObject ticket_fixture()
{
    return QJsonDocument::fromJson(R"({
      "id": 42, "branch_id": 1, "number": "A007", "service_id": 3, "seq": 7, "priority_category_id": null,
      "status": "waiting", "issued_at": "2026-12-09T08:15:00Z", "called_at": null, "serving_at": null,
      "finished_at": null, "counter_id": null, "agent_user_id": null, "recall_count": 0, "miss_count": 0,
      "grace_until": null, "transferred_from_service_id": null, "position": 5, "estimated_wait_sec": 1250
    })").object();
}
