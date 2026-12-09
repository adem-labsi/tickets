import QtQuick
import "Strings.js" as S

// Scrolling band with display.ticker_text, in the screen languages.
// Hidden when every text is empty.
Rectangle {
    id: root

    property color accent: "#F2A900"
    property color primary: "#0B3D91"
    readonly property var s: tv.settings
    readonly property var texts: s["display.ticker_text"] || ({})
    readonly property var languages: s["display.languages"] && s["display.languages"].length ? s["display.languages"] : ["ar", "fr"]
    readonly property bool eastern: s["display.digits"] === "eastern"
    readonly property string message: {
        let parts = [];
        for (let i = 0; i < languages.length; ++i) {
            const t = texts[languages[i]];
            if (t)
                parts.push(S.digits(t, languages[i], eastern));
        }
        return parts.join("     •     ");
    }
    readonly property bool has_text: message.length > 0

    color: accent
    clip: true

    Text {
        id: label
        anchors.verticalCenter: parent.verticalCenter
        text: root.message
        color: root.primary
        font.pixelSize: root.height * 0.55
        font.weight: Font.DemiBold

        NumberAnimation on x {
            id: scroll
            running: root.has_text && root.visible && label.implicitWidth > 0
            from: root.width
            to: -label.implicitWidth
            duration: Math.max(8000, (root.width + label.implicitWidth) / 0.12) // ~120 px/s
            loops: Animation.Infinite
        }
    }
}
