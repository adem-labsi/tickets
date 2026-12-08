#pragma once
// Small list models for QML. Rows are QVariantMaps; each key of the first row
// becomes a role. The lists are short (≤ 20 rows), so a reset per change is fine.
#include <QAbstractListModel>
#include <QVariantList>

class StateStore;

class VariantListModel : public QAbstractListModel
{
    Q_OBJECT
    Q_PROPERTY(int count READ rowCount NOTIFY countChanged)
public:
    explicit VariantListModel(const QStringList &roles, QObject *parent = nullptr);
    int rowCount(const QModelIndex &parent = {}) const override;
    QVariant data(const QModelIndex &index, int role) const override;
    QHash<int, QByteArray> roleNames() const override;

    void setRows(const QVariantList &rows);
    QVariantList rows() const { return m_rows; }
    Q_INVOKABLE QVariantMap get(int row) const { return m_rows.value(row).toMap(); }

signals:
    void countChanged();

private:
    QStringList m_roles;
    QVariantList m_rows;
};

namespace Rows {
// Calls panel rows, per display.recentCallsMode: one per active service
// (perService, the service's lastCall) or the last N calls (global).
QVariantList calls(const StateStore &store);
// One row per active service: waiting count, estimated wait, name, colour.
QVariantList queues(const StateStore &store);
}
