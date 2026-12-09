import QtQuick
import "Strings.js" as S

// Server-corrected clock (there is no NTP), in the machine's time zone.
Column {
    id: root

    property real pixel_size: 40
    property color color: "white"
    readonly property bool eastern: tv.settings["display.digits"] === "eastern"
    property date now: tv.server_now()

    Timer {
        interval: 1000
        running: true
        repeat: true
        onTriggered: root.now = tv.server_now()
    }

    Text {
        anchors.right: parent.right
        text: Qt.formatTime(root.now, "HH:mm")
        color: root.color
        font.pixelSize: root.pixel_size
        font.weight: Font.Bold
    }
    Text {
        anchors.right: parent.right
        text: Qt.formatDate(root.now, "dd/MM/yyyy")
        color: root.color
        opacity: 0.8
        font.pixelSize: root.pixel_size * 0.4
    }
}
