// Stand-in for the kiosk / TV apps in tests:  qml fake-app.qml -- <kiosk|tv> [exit-after-ms]
import QtQuick
Window {
    id: w
    readonly property var args: Qt.application.arguments
    readonly property bool tv: args.indexOf("tv") >= 0
    visible: true
    width: 400; height: 300
    color: tv ? "#0B3D91" : "#1B5E20"
    Text {
        anchors.centerIn: parent
        color: "white"; font.pixelSize: 64
        horizontalAlignment: Text.AlignHCenter
        text: (w.tv ? "TV APP" : "KIOSK APP") + "\n" + w.width + "x" + w.height
    }
    Timer {
        readonly property int ms: parseInt(w.args[w.args.length - 1])
        running: ms > 0
        interval: ms
        onTriggered: Qt.exit(3)
    }
}
