import QtQuick
import "Strings.js" as S

// Current call on top (or on the left when the panel is wide), then the recent
// calls: one row per service (per_service) or the last N calls (global), then
// the waiting counts per service.
Item {
    id: root

    property color primary: "#0B3D91"
    property color accent: "#F2A900"
    readonly property var s: tv.settings
    readonly property bool wide: width > height * 1.8
    readonly property bool per_service: s["display.recent_calls_mode"] !== "global"
    readonly property bool show_waiting: s["display.show_waiting_count"] !== false
    readonly property bool show_estimate: s["display.show_estimated_wait"] === true
    // Height of the zone below (or beside) the current call, and one "unit"
    // sized so that the header, every row and the waiting line always fit.
    readonly property real list_height: wide ? height : height * 0.58
    readonly property real list_width: wide ? width * 0.58 : width
    readonly property int rows: Math.max(1, tv.calls.count)
    readonly property bool waiting_line: (show_waiting || show_estimate) && tv.queues.count > 0
    readonly property real unit: Math.min(list_height / (1.2 + rows * 1.35 + (waiting_line ? 1.4 : 0)), list_width / 12)

    CurrentCall {
        id: current
        primary: root.primary
        accent: root.accent
        x: 0
        y: 0
        width: root.wide ? root.width * 0.42 : root.width
        height: root.wide ? root.height : root.height * 0.42
    }

    Column {
        id: list
        x: root.wide ? current.width + root.unit * 0.5 : 0
        y: root.wide ? 0 : current.height + root.unit * 0.5
        width: root.width - x
        spacing: root.unit * 0.2

        I18nLabel {
            width: list.width
            height: root.unit * 0.9
            texts: S.labels.recent_calls
            pixel_size: root.unit * 0.55
            color: root.accent
        }

        Repeater {
            model: tv.calls
            delegate: Rectangle {
                id: row_item
                required property int index
                required property string letter
                required property var service_name
                required property string service_color
                required property var number
                required property var counter_number
                readonly property bool has_call: number !== undefined && number !== ""
                readonly property bool is_current: has_call && tv.highlight && tv.current_call
                                                  && tv.current_call.number === number
                width: list.width
                height: root.unit * 1.15
                radius: height * 0.15
                color: is_current ? root.accent : Qt.rgba(1, 1, 1, index % 2 ? 0.06 : 0.12)

                Rectangle { // service colour tab
                    width: parent.height * 0.18; height: parent.height
                    radius: parent.radius
                    color: row_item.service_color || root.accent
                }
                I18nLabel {
                    visible: root.per_service
                    anchors { left: parent.left; leftMargin: root.unit * 0.6; verticalCenter: parent.verticalCenter }
                    width: parent.width * 0.4
                    alignment: Text.AlignLeft
                    texts: row_item.service_name
                    stacked: true
                    pixel_size: root.unit * 0.36
                    color: row_item.is_current ? root.primary : "white"
                }
                Text {
                    anchors { verticalCenter: parent.verticalCenter; horizontalCenter: parent.horizontalCenter
                              horizontalCenterOffset: root.per_service ? parent.width * 0.08 : -parent.width * 0.15 }
                    text: row_item.has_call ? row_item.number : "—"
                    color: row_item.is_current ? root.primary : "white"
                    font.pixelSize: root.unit * 0.75
                    font.weight: Font.Bold
                }
                Text {
                    anchors { verticalCenter: parent.verticalCenter; right: parent.right; rightMargin: root.unit * 0.6 }
                    text: row_item.has_call ? "➜ " + row_item.counter_number : ""
                    color: row_item.is_current ? root.primary : root.accent
                    font.pixelSize: root.unit * 0.75
                    font.weight: Font.Bold
                }
            }
        }
    }

    // Waiting people per service, on one line under the list.
    Row {
        id: waiting
        visible: root.waiting_line
        anchors { left: list.left; right: parent.right; bottom: parent.bottom }
        height: root.unit * 1.1
        spacing: root.unit * 0.3
        readonly property real chip_width: (width - waiting_title.width - spacing * tv.queues.count) / Math.max(1, tv.queues.count)

        I18nLabel {
            id: waiting_title
            anchors.verticalCenter: parent.verticalCenter
            texts: S.labels.waiting
            stacked: true
            width: root.unit * 3
            alignment: Text.AlignLeft
            pixel_size: root.unit * 0.34
            visible: root.show_waiting
        }
        Repeater {
            model: tv.queues
            delegate: Rectangle {
                required property string letter
                required property string service_color
                required property int waiting_count
                required property int estimated_wait_min
                width: waiting.chip_width
                height: waiting.height
                radius: height / 2
                color: Qt.rgba(0, 0, 0, 0.25)
                border.color: service_color || root.accent
                border.width: 2
                Row {
                    anchors.centerIn: parent
                    spacing: root.unit * 0.25
                    Text { text: letter; color: service_color || root.accent; font.pixelSize: root.unit * 0.55; font.weight: Font.Bold }
                    Text {
                        visible: root.show_waiting
                        anchors.verticalCenter: parent.verticalCenter
                        text: waiting_count
                        color: "white"
                        font.pixelSize: root.unit * 0.55
                        font.weight: Font.Bold
                    }
                    Text {
                        visible: root.show_estimate && estimated_wait_min > 0
                        anchors.verticalCenter: parent.verticalCenter
                        text: "~" + estimated_wait_min + "'"
                        color: "white"; opacity: 0.8
                        font.pixelSize: root.unit * 0.4
                    }
                }
            }
        }
    }
}
