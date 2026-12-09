#pragma once

#include <QByteArray>
#include <QImage>
#include <QJsonObject>
#include <QString>

// Builds the printed ticket as ESC/POS bytes (the common thermal printer
// language) and sends it to the printer device.
//
// The blocks and their order come from ticket.fields; texts from /live
// (ticket.* texts in ticket.languages: French and/or English, never
// Arabic); paper width from ticket.paper_width_mm (58 mm: 32 characters,
// 384 dots; 80 mm: 48 characters, 576 dots).
namespace ticket_printer {

// The ticket's bytes. ticket is the POST /tickets answer; logo is the
// ticket.logo asset (null image: no logo block).
QByteArray build(const QJsonObject &live, const QJsonObject &ticket, const QImage &logo = {});

// Writes bytes to the printer device (or file). Returns false when it
// can't be opened or written.
bool send(const QString &device, const QByteArray &bytes);

// The QR content: ticket.qr_content with {ticketId}, {number},
// {branchCode}, {serviceCode} and {issuedAt} filled.
QString qr_text(const QJsonObject &live, const QJsonObject &ticket);

// Text wrapped to width characters, words kept whole when they fit.
QStringList wrap(const QString &text, int width);

} // namespace ticket_printer
