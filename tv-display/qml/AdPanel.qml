import QtQuick
import QtMultimedia
import "Strings.js" as S

// The ad area. Plays only from the local cache (tv.ad.source is a file URL).
// Images advance on the scheduler's timer; videos report their end. While a
// call is announced, ad sound drops to announcement.duckAdsPercent.
Rectangle {
    id: root

    property color primary: "#0B3D91"
    property color accent: "#F2A900"
    readonly property var ad: tv.ad
    readonly property bool hasAd: ad !== undefined && ad.source !== undefined
    readonly property bool isVideo: hasAd && ad.kind === "video"
    readonly property real duck: (tv.settings["announcement.duckAdsPercent"] !== undefined
                                  ? tv.settings["announcement.duckAdsPercent"] : 20) / 100

    color: Qt.darker(primary, 1.4)
    clip: true

    onAdChanged: {
        if (isVideo) {
            player.stop();
            player.source = ad.source;
            player.play();
        } else {
            player.stop();
            player.source = "";
        }
    }

    Image {
        anchors.fill: parent
        visible: root.hasAd && !root.isVideo
        source: visible ? root.ad.source : ""
        fillMode: Image.PreserveAspectFit
        asynchronous: true
        cache: false
    }

    MediaPlayer {
        id: player
        videoOutput: video
        audioOutput: AudioOutput {
            volume: tv.announcing ? root.duck : 1.0
            Behavior on volume { NumberAnimation { duration: 300 } }
        }
        onMediaStatusChanged: {
            if (mediaStatus === MediaPlayer.EndOfMedia && root.hasAd)
                tv.adEnded(root.ad.seq);
        }
        onErrorOccurred: (error, errorString) => {
            console.warn("ad video error:", errorString);
            if (root.hasAd)
                tv.adEnded(root.ad.seq);
        }
    }

    VideoOutput {
        id: video
        anchors.fill: parent
        visible: root.isVideo
        fillMode: VideoOutput.PreserveAspectFit
    }

    // Nothing to play (no playlist, out of schedule, still downloading).
    Column {
        anchors.centerIn: parent
        width: parent.width * 0.8
        visible: !root.hasAd
        spacing: root.height * 0.03
        Rectangle {
            anchors.horizontalCenter: parent.horizontalCenter
            width: root.height * 0.12; height: width; radius: width / 2
            color: root.accent
        }
        I18nLabel {
            width: parent.width
            texts: tv.branchName
            stacked: true
            pixelSize: Math.min(root.height, root.width) * 0.07
            weight: Font.DemiBold
        }
    }
}
