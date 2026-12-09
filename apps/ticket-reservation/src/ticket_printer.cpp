#include "ticket_printer.h"

#include <QDateTime>
#include <QFile>
#include <QJsonArray>
#include <QtMath>

#include "texts.h"

namespace ticket_printer {

namespace {

// ESC/POS commands
const QByteArray k_init("\x1b\x40", 2);           // ESC @
const QByteArray k_codepage_1252("\x1b\x74\x10", 3); // ESC t 16: WPC1252 (Latin-1 letters)
QByteArray align(int a) { return QByteArray("\x1b\x61", 2) + char(a); } // 0 left, 1 center
QByteArray bold(bool on) { return QByteArray("\x1b\x45", 2) + char(on ? 1 : 0); }
QByteArray size(int w, int h) { return QByteArray("\x1d\x21", 2) + char(((w - 1) << 4) | (h - 1)); }
const QByteArray k_cut("\x1d\x56\x42\x03", 4);    // GS V B: feed 3 lines and cut

QByteArray latin1(const QString &s)
{
    // The printer's code page has the French letters; anything else prints as '?'.
    return s.toLatin1();
}

QByteArray line(const QString &s) { return latin1(s) + '\n'; }

QByteArray qr_code(const QByteArray &data)
{
    QByteArray out;
    auto cmd = [&out](const QByteArray &body) {
        const int n = body.size();
        out += QByteArray("\x1d\x28\x6b", 3) + char(n & 0xff) + char(n >> 8) + body;
    };
    cmd(QByteArray("\x31\x41\x32\x00", 4)); // model 2
    cmd(QByteArray("\x31\x43\x06", 3));     // module size 6
    cmd(QByteArray("\x31\x45\x31", 3));     // error correction M
    cmd(QByteArray("\x31\x50\x30", 3) + data);
    cmd(QByteArray("\x31\x51\x30", 3));     // print
    return out;
}

// The logo as a black and white raster (GS v 0), at most max_dots wide.
QByteArray raster(const QImage &logo, int max_dots)
{
    QImage img = logo.convertToFormat(QImage::Format_ARGB32);
    if (img.width() > max_dots)
        img = img.scaledToWidth(max_dots, Qt::SmoothTransformation);
    const int w = img.width(), h = img.height();
    const int row_bytes = (w + 7) / 8;
    QByteArray out("\x1d\x76\x30\x00", 4);
    out += char(row_bytes & 0xff) + QByteArray(1, char(row_bytes >> 8));
    out += char(h & 0xff) + QByteArray(1, char(h >> 8));
    for (int y = 0; y < h; ++y) {
        const QRgb *px = reinterpret_cast<const QRgb *>(img.constScanLine(y));
        for (int b = 0; b < row_bytes; ++b) {
            unsigned char byte = 0;
            for (int bit = 0; bit < 8; ++bit) {
                const int x = b * 8 + bit;
                if (x >= w)
                    continue;
                // dark and opaque = black dot
                const QRgb c = px[x];
                if (qAlpha(c) > 127 && qGray(c) < 128)
                    byte |= 0x80 >> bit;
            }
            out += char(byte);
        }
    }
    return out + '\n';
}

QStringList ticket_langs(const QJsonObject &live)
{
    QStringList langs;
    for (const QJsonValue &v : texts::setting(live, QStringLiteral("ticket.languages")).toArray())
        if (v.toString() == QLatin1String("fr") || v.toString() == QLatin1String("en")) // never Arabic
            langs << v.toString();
    if (langs.isEmpty())
        langs << QStringLiteral("fr");
    return langs;
}

QJsonObject find_by_id(const QJsonArray &list, int id)
{
    for (const QJsonValue &v : list)
        if (v.toObject().value(QLatin1String("id")).toInt() == id)
            return v.toObject();
    return {};
}

} // namespace

QStringList wrap(const QString &text, int width)
{
    QStringList lines;
    QString current;
    for (const QString &word : text.split(QLatin1Char(' '), Qt::SkipEmptyParts)) {
        QString w = word;
        while (w.size() > width) { // a word longer than a line is cut
            if (!current.isEmpty()) {
                lines << current;
                current.clear();
            }
            lines << w.left(width);
            w = w.mid(width);
        }
        if (current.isEmpty())
            current = w;
        else if (current.size() + 1 + w.size() <= width)
            current += QLatin1Char(' ') + w;
        else {
            lines << current;
            current = w;
        }
    }
    if (!current.isEmpty())
        lines << current;
    return lines;
}

QString qr_text(const QJsonObject &live, const QJsonObject &ticket)
{
    const QJsonObject branch = live.value(QLatin1String("branch")).toObject();
    const QJsonObject service = find_by_id(live.value(QLatin1String("services")).toArray(),
                                           ticket.value(QLatin1String("service_id")).toInt());
    QString tpl = texts::setting(live, QStringLiteral("ticket.qr_content")).toString();
    if (tpl.isEmpty())
        tpl = QStringLiteral("{ticketId}");
    return texts::fill(tpl, {
        {QStringLiteral("ticketId"), QString::number(ticket.value(QLatin1String("id")).toInteger())},
        {QStringLiteral("number"), ticket.value(QLatin1String("number")).toString()},
        {QStringLiteral("branchCode"), branch.value(QLatin1String("code")).toString()},
        {QStringLiteral("serviceCode"), service.value(QLatin1String("code")).toString()},
        {QStringLiteral("issuedAt"), ticket.value(QLatin1String("issued_at")).toString()},
    });
}

QByteArray build(const QJsonObject &live, const QJsonObject &ticket, const QImage &logo)
{
    const bool narrow = texts::setting(live, QStringLiteral("ticket.paper_width_mm")).toString() == QLatin1String("58");
    const int chars = narrow ? 32 : 48;
    const int dots = narrow ? 384 : 576;
    const QStringList langs = ticket_langs(live);
    const QJsonObject branch = live.value(QLatin1String("branch")).toObject();
    const QJsonObject service = find_by_id(live.value(QLatin1String("services")).toArray(),
                                           ticket.value(QLatin1String("service_id")).toInt());
    const QDateTime issued = QDateTime::fromString(ticket.value(QLatin1String("issued_at")).toString(), Qt::ISODateWithMs).toLocalTime();

    // A text in every ticket language: one line when it fits, else one per language.
    auto in_langs = [&](auto text_of) {
        QStringList parts;
        for (const QString &lang : langs) {
            const QString t = text_of(lang);
            if (!t.isEmpty() && !parts.contains(t))
                parts << t;
        }
        QByteArray out;
        const QString joined = parts.join(QStringLiteral(" / "));
        const QStringList lines = joined.size() <= chars ? QStringList{joined} : parts;
        for (const QString &l : lines)
            for (const QString &w : wrap(l, chars))
                out += line(w);
        return out;
    };
    auto label = [&](const QString &key, const QMap<QString, QString> &vars = {}) {
        return in_langs([&](const QString &lang) { return texts::text(live, key, lang, vars); });
    };
    auto setting_text = [&](const QString &key) {
        return in_langs([&](const QString &lang) { return texts::localized(texts::setting(live, key), lang); });
    };

    QByteArray out = k_init + k_codepage_1252 + align(1);
    QJsonArray fields = texts::setting(live, QStringLiteral("ticket.fields")).toArray();
    if (fields.isEmpty())
        fields = QJsonArray{QStringLiteral("number"), QStringLiteral("service"), QStringLiteral("dateTime")};
    for (const QJsonValue &f : fields) {
        const QString field = f.toString();
        if (field == QLatin1String("logo")) {
            if (!logo.isNull())
                out += raster(logo, dots * 2 / 3);
        } else if (field == QLatin1String("bankName")) {
            out += bold(true) + setting_text(QStringLiteral("brand.name")) + bold(false);
        } else if (field == QLatin1String("branchName")) {
            out += in_langs([&](const QString &lang) { return texts::localized(branch.value(QLatin1String("name")), lang); });
        } else if (field == QLatin1String("header")) {
            out += setting_text(QStringLiteral("ticket.header_text"));
        } else if (field == QLatin1String("number")) {
            out += '\n' + label(QStringLiteral("ticket.number"));
            out += size(4, 4) + bold(true) + line(ticket.value(QLatin1String("number")).toString()) + bold(false) + size(1, 1) + '\n';
        } else if (field == QLatin1String("service")) {
            out += bold(true) + in_langs([&](const QString &lang) { return texts::localized(service.value(QLatin1String("name")), lang); })
                + bold(false);
        } else if (field == QLatin1String("dateTime")) {
            out += label(QStringLiteral("ticket.issued_at"), {{QStringLiteral("date"), issued.toString(QStringLiteral("dd/MM/yyyy"))},
                                                              {QStringLiteral("time"), issued.toString(QStringLiteral("HH:mm"))}});
        } else if (field == QLatin1String("queueInfo")) {
            const QJsonValue position = ticket.value(QLatin1String("position"));
            if (texts::setting(live, QStringLiteral("ticket.show_position")).toBool(true) && position.isDouble())
                out += label(QStringLiteral("ticket.people_ahead"), {{QStringLiteral("count"), QString::number(qMax(0, position.toInt() - 1))}});
            const QJsonValue wait = ticket.value(QLatin1String("estimated_wait_sec"));
            if (texts::setting(live, QStringLiteral("ticket.show_estimated_wait")).toBool(true) && wait.isDouble())
                out += label(QStringLiteral("ticket.estimated_wait"),
                             {{QStringLiteral("minutes"), QString::number(qCeil(wait.toDouble() / 60.0))}});
        } else if (field == QLatin1String("footer")) {
            out += '\n' + setting_text(QStringLiteral("ticket.footer_text"));
        } else if (field == QLatin1String("qr")) {
            out += '\n' + qr_code(qr_text(live, ticket).toUtf8()) + '\n';
        }
    }
    return out + align(0) + k_cut;
}

bool send(const QString &device, const QByteArray &bytes)
{
    if (device.isEmpty())
        return false;
    QFile f(device);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Append | QIODevice::Unbuffered))
        return false;
    const bool ok = f.write(bytes) == bytes.size();
    f.close();
    return ok;
}

} // namespace ticket_printer
