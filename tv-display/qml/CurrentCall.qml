import QtQuick
import "Strings.js" as S

// The call being announced: ticket number → counter, flashing in the accent
// colour for display.call_highlight_sec. Afterwards the last call stays, calmer.
Rectangle {
    id: root

    property color primary: "#0B3D91"
    property color accent: "#F2A900"
    readonly property var call: tv.current_call
    readonly property bool has_call: call && call.number !== undefined && call.number !== ""
    readonly property bool lit: tv.highlight && has_call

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
        texts: S.labels.now_serving
        color: root.ink
        pixel_size: Math.min(root.height * 0.09, root.width * 0.045)
    }

    Row {
        anchors.centerIn: parent
        anchors.verticalCenterOffset: root.height * 0.05
        spacing: root.width * 0.03
        visible: root.has_call

        // Ticket numbers are always shown as printed, to match the paper ticket.
        Text {
            anchors.verticalCenter: parent.verticalCenter
            text: root.has_call ? root.call.number : ""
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
                pixel_size: Math.min(root.height * 0.08, root.width * 0.04)
            }
            Text {
                anchors.horizontalCenter: parent.horizontalCenter
                text: root.has_call ? root.call.counter_number : ""
                color: root.ink
                font.pixelSize: Math.min(root.height * 0.36, root.width * 0.13)
                font.weight: Font.Black
            }
        }
    }

    Text {
        anchors.centerIn: parent
        visible: !root.has_call
        text: "—"
        color: "white"
        opacity: 0.5
        font.pixelSize: root.height * 0.3
    }
}
