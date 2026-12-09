import QtQuick
import "Strings.js" as S

// Current call on top (or on the left when the panel is wide), then the recent
// calls: one row per service (perService) or the last N calls (global), then
// the waiting counts per service.
Item {
    id: root

    property color primary: "#0B3D91"
    property color accent: "#F2A900"
    readonly property var s: tv.settings
    readonly property bool wide: width > height * 1.8
    readonly property bool perService: s["display.recentCallsMode"] !== "global"
    readonly property bool showWaiting: s["display.showWaitingCount"] !== false
    readonly property bool showEstimate: s["display.showEstimatedWait"] === true
    // Height of the zone below (or beside) the current call, and one "unit"
    // sized so that the header, every row and the waiting line always fit.
    readonly property real listHeight: wide ? height : height * 0.58
    readonly property real listWidth: wide ? width * 0.58 : width
    readonly property int rows: Math.max(1, tv.calls.count)
    readonly property bool waitingLine: (showWaiting || showEstimate) && tv.queues.count > 0
    readonly property real unit: Math.min(listHeight / (1.2 + rows * 1.35 + (waitingLine ? 1.4 : 0)), listWidth / 12)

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
            texts: S.labels.recentCalls
            pixelSize: root.unit * 0.55
            color: root.accent
        }

        Repeater {
            model: tv.calls
            delegate: Rectangle {
                id: rowItem
                required property int index
                required property string letter
                required property var serviceName
                required property string serviceColor
                required property var number
                required property var counterNumber
                readonly property bool hasCall: number !== undefined && number !== ""
                readonly property bool isCurrent: hasCall && tv.highlight && tv.currentCall
                                                  && tv.currentCall.number === number
                width: list.width
                height: root.unit * 1.15
                radius: height * 0.15
                color: isCurrent ? root.accent : Qt.rgba(1, 1, 1, index % 2 ? 0.06 : 0.12)

                Rectangle { // service colour tab
                    width: parent.height * 0.18; height: parent.height
                    radius: parent.radius
                    color: rowItem.serviceColor || root.accent
                }
                I18nLabel {
                    visible: root.perService
                    anchors { left: parent.left; leftMargin: root.unit * 0.6; verticalCenter: parent.verticalCenter }
                    width: parent.width * 0.4
                    alignment: Text.AlignLeft
                    texts: rowItem.serviceName
                    stacked: true
                    pixelSize: root.unit * 0.36
                    color: rowItem.isCurrent ? root.primary : "white"
                }
                Text {
                    anchors { verticalCenter: parent.verticalCenter; horizontalCenter: parent.horizontalCenter
                              horizontalCenterOffset: root.perService ? parent.width * 0.08 : -parent.width * 0.15 }
                    text: rowItem.hasCall ? rowItem.number : "—"
                    color: rowItem.isCurrent ? root.primary : "white"
                    font.pixelSize: root.unit * 0.75
                    font.weight: Font.Bold
                }
                Text {
                    anchors { verticalCenter: parent.verticalCenter; right: parent.right; rightMargin: root.unit * 0.6 }
                    text: rowItem.hasCall ? "➜ " + rowItem.counterNumber : ""
                    color: rowItem.isCurrent ? root.primary : root.accent
                    font.pixelSize: root.unit * 0.75
                    font.weight: Font.Bold
                }
            }
        }
    }

    // Waiting people per service, on one line under the list.
    Row {
        id: waiting
        visible: root.waitingLine
        anchors { left: list.left; right: parent.right; bottom: parent.bottom }
        height: root.unit * 1.1
        spacing: root.unit * 0.3
        readonly property real chipWidth: (width - waitingTitle.width - spacing * tv.queues.count) / Math.max(1, tv.queues.count)

        I18nLabel {
            id: waitingTitle
            anchors.verticalCenter: parent.verticalCenter
            texts: S.labels.waiting
            stacked: true
            width: root.unit * 3
            alignment: Text.AlignLeft
            pixelSize: root.unit * 0.34
            visible: root.showWaiting
        }
        Repeater {
            model: tv.queues
            delegate: Rectangle {
                required property string letter
                required property string serviceColor
                required property int waitingCount
                required property int estimatedWaitMin
                width: waiting.chipWidth
                height: waiting.height
                radius: height / 2
                color: Qt.rgba(0, 0, 0, 0.25)
                border.color: serviceColor || root.accent
                border.width: 2
                Row {
                    anchors.centerIn: parent
                    spacing: root.unit * 0.25
                    Text { text: letter; color: serviceColor || root.accent; font.pixelSize: root.unit * 0.55; font.weight: Font.Bold }
                    Text {
                        visible: root.showWaiting
                        anchors.verticalCenter: parent.verticalCenter
                        text: waitingCount
                        color: "white"
                        font.pixelSize: root.unit * 0.55
                        font.weight: Font.Bold
                    }
                    Text {
                        visible: root.showEstimate && estimatedWaitMin > 0
                        anchors.verticalCenter: parent.verticalCenter
                        text: "~" + estimatedWaitMin + "'"
                        color: "white"; opacity: 0.8
                        font.pixelSize: root.unit * 0.4
                    }
                }
            }
        }
    }
}
