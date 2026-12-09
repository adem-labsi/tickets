import QtQuick
import "Strings.js" as S

// A label shown in the screen languages (display.languages):
// side by side, stacked, or alternating (display.languageMode).
// Arabic is right-to-left; digits follow display.digits inside Arabic text.
Item {
    id: root

    property var texts: ({})              // { ar, fr, en } or a plain string
    property string suffix: ""            // appended in every language (e.g. " 3")
    property color color: "white"
    property real pixelSize: 32
    property int weight: Font.Normal
    property bool stacked: false          // one language per line instead of one row
    property int alignment: Text.AlignHCenter

    readonly property var settings: tv.settings
    readonly property var languages: settings["display.languages"] && settings["display.languages"].length
                                     ? settings["display.languages"] : ["ar", "fr"]
    readonly property bool alternate: settings["display.languageMode"] === "alternate"
    readonly property bool eastern: settings["display.digits"] === "eastern"
    // The window owns one counter so that every label switches at the same time.
    readonly property int altIndex: (Window.window && Window.window.altIndex !== undefined) ? Window.window.altIndex : 0
    readonly property var shown: alternate ? [languages[altIndex % languages.length]] : languages

    function textFor(lang) {
        return S.digits(S.pick(texts, lang) + suffix, lang, eastern);
    }

    implicitWidth: stacked ? col.implicitWidth : row.implicitWidth
    implicitHeight: stacked ? col.implicitHeight : row.implicitHeight

    Row {
        id: row
        visible: !root.stacked
        spacing: root.pixelSize * 0.8
        anchors.horizontalCenter: root.alignment === Text.AlignHCenter ? parent.horizontalCenter : undefined
        anchors.right: root.alignment === Text.AlignRight ? parent.right : undefined
        anchors.verticalCenter: parent.verticalCenter
        Repeater {
            model: root.stacked ? [] : root.shown
            Text {
                required property string modelData
                text: root.textFor(modelData)
                color: root.color
                font.pixelSize: root.pixelSize
                font.weight: root.weight
                LayoutMirroring.enabled: S.isRtl(modelData)
            }
        }
    }

    Column {
        id: col
        visible: root.stacked
        width: root.width
        anchors.verticalCenter: parent.verticalCenter
        Repeater {
            model: root.stacked ? root.shown : []
            Text {
                required property string modelData
                width: col.width
                text: root.textFor(modelData)
                color: root.color
                font.pixelSize: root.pixelSize
                font.weight: root.weight
                horizontalAlignment: root.alignment
                elide: Text.ElideRight
            }
        }
    }
}
