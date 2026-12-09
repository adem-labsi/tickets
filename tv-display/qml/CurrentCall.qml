import QtQuick
import "Strings.js" as S

// The call being announced: ticket number → counter, flashing in the accent
// colour for display.callHighlightSec. Afterwards the last call stays, calmer.
Rectangle {
    id: root

    property color primary: "#0B3D91"
    property color accent: "#F2A900"
    readonly property var call: tv.currentCall
    readonly property bool hasCall: call && call.number !== undefined && call.number !== ""
    readonly property bool lit: tv.highlight && hasCall

    radius: height * 0.06
    color: lit ? accent : Qt.lighter(primary, 1.25)
    Behavior on color { ColorAnimation { duration: 250 } }

    SequentialAnimation on scale {
        running: root.lit
        loops: Animation.Infinite
        alwaysRunToEnd: true
        NumberAnimation { to: 1.03; duration: 450; easing.type: Easing.InOutQuad }
        NumberAnimation { to: 1.0; duration: 450; easing.type: Easing.InOutQuad }
    }

    readonly property color ink: lit ? primary : "white"

    I18nLabel {
        id: title
        anchors { top: parent.top; left: parent.left; right: parent.right; topMargin: root.height * 0.05 }
        height: root.height * 0.14
        texts: S.labels.nowServing
        color: root.ink
        pixelSize: Math.min(root.height * 0.09, root.width * 0.045)
    }

    Row {
        anchors.centerIn: parent
        anchors.verticalCenterOffset: root.height * 0.05
        spacing: root.width * 0.03
        visible: root.hasCall

        // Ticket numbers are always shown as printed, to match the paper ticket.
        Text {
            anchors.verticalCenter: parent.verticalCenter
            text: root.hasCall ? root.call.number : ""
            color: root.ink
            font.pixelSize: Math.min(root.height * 0.42, root.width * 0.15)
            font.weight: Font.Black
        }
        Text {
            anchors.verticalCenter: parent.verticalCenter
            text: "➜"
            color: root.ink
            font.pixelSize: Math.min(root.height * 0.25, root.width * 0.07)
        }
        Column {
            anchors.verticalCenter: parent.verticalCenter
            I18nLabel {
                anchors.horizontalCenter: parent.horizontalCenter
                texts: S.labels.counter
                stacked: true
                width: root.width * 0.22
                color: root.ink
                pixelSize: Math.min(root.height * 0.08, root.width * 0.04)
            }
            Text {
                anchors.horizontalCenter: parent.horizontalCenter
                text: root.hasCall ? root.call.counterNumber : ""
                color: root.ink
                font.pixelSize: Math.min(root.height * 0.36, root.width * 0.13)
                font.weight: Font.Black
            }
        }
    }

    Text {
        anchors.centerIn: parent
        visible: !root.hasCall
        text: "—"
        color: "white"
        opacity: 0.5
        font.pixelSize: root.height * 0.3
    }
}
