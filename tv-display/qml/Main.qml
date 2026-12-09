import QtQuick
import QtQuick.Window
import "Strings.js" as S

// bq-tv main window: header (branch, clock, offline dot), content in one of
// the five layouts (display.layout), ticker band, and overlays.
Window {
    id: win

    readonly property var s: tv.settings
    readonly property color primary: s["display.primaryColor"] || "#0B3D91"
    readonly property color accent: s["display.accentColor"] || "#F2A900"
    readonly property string layout: s["display.layout"] || "adsLeft"
    readonly property real adRatio: Math.max(0, Math.min(80, s["display.adRatioPercent"] !== undefined
                                                         ? s["display.adRatioPercent"] : 60)) / 100
    // Shared by every I18nLabel so alternating languages switch together.
    property int altIndex: 0

    width: 1920
    height: 1080
    visible: true
    visibility: Qt.platform.pluginName === "offscreen" ? Window.Windowed : Window.FullScreen
    color: primary
    title: "bq-tv"

    Timer {
        interval: Math.max(3, win.s["display.alternateIntervalSec"] || 8) * 1000
        running: true
        repeat: true
        onTriggered: win.altIndex++
    }

    // ------------------------------------------------------------ header
    Rectangle {
        id: header
        anchors { top: parent.top; left: parent.left; right: parent.right }
        height: win.height * 0.1
        color: Qt.darker(win.primary, 1.25)

        I18nLabel {
            anchors { left: parent.left; leftMargin: header.height * 0.4; verticalCenter: parent.verticalCenter }
            texts: tv.branchName
            pixelSize: header.height * 0.38
            weight: Font.DemiBold
            alignment: Text.AlignLeft
        }
        OfflineDot {
            anchors { right: clock.left; rightMargin: header.height * 0.5; verticalCenter: parent.verticalCenter }
            size: header.height * 0.3
        }
        Clock {
            id: clock
            visible: win.s["display.showClock"] !== false
            anchors { right: parent.right; rightMargin: header.height * 0.4; verticalCenter: parent.verticalCenter }
            pixelSize: header.height * 0.5
        }
    }

    // ------------------------------------------------------------ ticker
    Ticker {
        id: ticker
        anchors { bottom: parent.bottom; left: parent.left; right: parent.right }
        height: hasText ? win.height * 0.065 : 0
        visible: hasText
        accent: win.accent
        primary: win.primary
    }

    // ------------------------------------------------------------ content
    Item {
        id: content
        anchors { top: header.bottom; bottom: ticker.top; left: parent.left; right: parent.right; margins: win.height * 0.02 }

        readonly property bool showAds: win.layout !== "callsOnly"
        readonly property bool sideAds: win.layout === "adsLeft" || win.layout === "adsRight"
        readonly property real gap: win.height * 0.02
        readonly property real adW: sideAds ? width * win.adRatio : width
        readonly property real adH: win.layout === "adsTop" ? height * win.adRatio : height

        AdPanel {
            id: ads
            visible: content.showAds
            primary: win.primary
            accent: win.accent
            x: win.layout === "adsRight" ? content.width - width : 0
            y: 0
            width: content.adW
            height: content.adH
            radius: win.layout === "adsFullscreen" ? 0 : win.height * 0.01
        }

        CallsPanel {
            id: calls
            visible: win.layout !== "adsFullscreen"
            primary: win.primary
            accent: win.accent
            x: win.layout === "adsLeft" ? content.adW + content.gap : 0
            y: win.layout === "adsTop" ? content.adH + content.gap : 0
            width: content.sideAds ? content.width - content.adW - content.gap : content.width
            height: win.layout === "adsTop" ? content.height - content.adH - content.gap : content.height
        }

        // Full-screen ads: the call appears over the ad while it is highlighted.
        CurrentCall {
            visible: win.layout === "adsFullscreen" && tv.highlight
            primary: win.primary
            accent: win.accent
            anchors.centerIn: parent
            width: parent.width * 0.6
            height: parent.height * 0.6
        }
    }

    // ------------------------------------------------------------ overlays
    // No state yet (first start, server not reached).
    Rectangle {
        anchors.fill: parent
        visible: !tv.hasState
        color: win.primary
        Column {
            anchors.centerIn: parent
            spacing: win.height * 0.03
            width: parent.width * 0.8
            I18nLabel {
                width: parent.width
                stacked: true
                texts: S.labels.connecting
                pixelSize: win.height * 0.05
            }
            I18nLabel {
                visible: !tv.branchConfigured
                width: parent.width
                stacked: true
                texts: S.labels.noBranch
                color: win.accent
                pixelSize: win.height * 0.035
            }
            Text {
                width: parent.width
                horizontalAlignment: Text.AlignHCenter
                text: tv.serverUrl + "\n" + tv.displayKey
                color: "white"
                opacity: 0.7
                font.pixelSize: win.height * 0.025
            }
        }
    }

    // display.command identify: who am I?
    Rectangle {
        anchors.centerIn: parent
        visible: tv.identifying
        width: parent.width * 0.6
        height: parent.height * 0.45
        radius: height * 0.05
        color: win.accent
        border.color: "white"
        border.width: 6
        Column {
            anchors.centerIn: parent
            spacing: win.height * 0.02
            Text { anchors.horizontalCenter: parent.horizontalCenter; text: tv.displayInfo.name || "—"; color: win.primary; font.pixelSize: win.height * 0.08; font.weight: Font.Black }
            Text { anchors.horizontalCenter: parent.horizontalCenter; text: tv.displayInfo.location || ""; color: win.primary; font.pixelSize: win.height * 0.045 }
            Text { anchors.horizontalCenter: parent.horizontalCenter; text: tv.displayKey; color: win.primary; font.pixelSize: win.height * 0.03; font.family: "monospace" }
        }
    }
}
