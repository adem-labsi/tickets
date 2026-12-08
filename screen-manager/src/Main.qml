// One window covering every screen (Cage -m extend). Inside it, a Wayland
// compositor shows the kiosk app on the kiosk screen and the TV app on the TV
// screen. Windows from unknown clients are not shown.
import QtQuick
import QtWayland.Compositor
import QtWayland.Compositor.XdgShell

WaylandCompositor {
    id: compositor
    socketName: supervisor.socketName

    // role → { toplevel, item }
    property var slots: ({ kiosk: null, tv: null })

    function areaFor(role) { return role === "kiosk" ? kioskArea : tvArea }

    function resize(role) {
        const s = slots[role]
        const area = areaFor(role)
        if (s && area.width > 0 && area.height > 0)
            s.toplevel.sendFullscreen(Qt.size(area.width, area.height))
    }

    function place(toplevel, xdgSurface, role) {
        const old = slots[role]
        if (old && old.item)
            old.item.destroy() // the app restarted: drop the previous window
        const item = surfaceItem.createObject(areaFor(role), {
            shellSurface: xdgSurface,
            inputEventsEnabled: role === "kiosk" // the TV never takes input
        })
        const s = Object.assign({}, slots)
        s[role] = { toplevel: toplevel, item: item }
        slots = s
        resize(role)
        if (role === "kiosk")
            item.takeFocus()
        const a = areaFor(role)
        console.info("bq.compositor: " + role + " window shown at " + a.width + "x" + a.height + "+" + a.x + "+" + a.y
                     + " (pid " + xdgSurface.surface.client.processId + ", app_id '" + toplevel.appId + "')")
    }

    function identify(toplevel, xdgSurface) {
        const role = supervisor.roleForClient(xdgSurface.surface.client.processId, toplevel.appId)
        if (role === "kiosk" || role === "tv") {
            place(toplevel, xdgSurface, role)
            return true
        }
        return false
    }

    Connections {
        target: screenLayout
        function onChanged() { compositor.resize("kiosk"); compositor.resize("tv") }
    }

    WaylandOutput {
        id: output
        sizeFollowsWindow: true
        window: Window {
            id: win
            visible: true
            flags: Qt.FramelessWindowHint
            color: "black"
            x: screenLayout.virtualRect.x
            y: screenLayout.virtualRect.y
            width: Math.max(1, screenLayout.virtualRect.width)
            height: Math.max(1, screenLayout.virtualRect.height)

            Item {
                id: kioskArea
                x: screenLayout.kioskRect.x; y: screenLayout.kioskRect.y
                width: screenLayout.kioskRect.width; height: screenLayout.kioskRect.height
                clip: true
                Placeholder {
                    visible: !compositor.slots.kiosk
                    role: "kiosk"
                    output: screenLayout.kioskOutput
                }
            }
            Item {
                id: tvArea
                x: screenLayout.tvRect.x; y: screenLayout.tvRect.y
                width: screenLayout.tvRect.width; height: screenLayout.tvRect.height
                visible: width > 0
                clip: true
                Placeholder {
                    visible: !compositor.slots.tv
                    role: "tv"
                    output: screenLayout.tvOutput
                }
            }
        }
    }

    XdgShell {
        onToplevelCreated: (toplevel, xdgSurface) => {
            if (compositor.identify(toplevel, xdgSurface))
                return
            // A wrapper may have forked: the app_id often arrives just after creation.
            toplevel.appIdChanged.connect(() => {
                if (!Object.values(compositor.slots).some(s => s && s.toplevel === toplevel))
                    compositor.identify(toplevel, xdgSurface)
            })
            console.warn("bq.compositor: window from unknown client (pid " + xdgSurface.surface.client.processId + "), not shown")
        }
    }

    Component {
        id: surfaceItem
        ShellSurfaceItem {
            id: ssi
            x: 0; y: 0
            autoCreatePopupItems: true
            touchEventsEnabled: inputEventsEnabled
            onSurfaceDestroyed: {
                for (const role of ["kiosk", "tv"]) {
                    const s = compositor.slots[role]
                    if (s && s.item === ssi) {
                        const copy = Object.assign({}, compositor.slots)
                        copy[role] = null
                        compositor.slots = copy
                    }
                }
                destroy()
            }
        }
    }

    component Placeholder: Rectangle {
        property string role
        property string output
        anchors.fill: parent
        color: "black"
        Column {
            visible: supervisor.showLabels
            anchors.centerIn: parent
            spacing: 12
            Text {
                anchors.horizontalCenter: parent.horizontalCenter
                text: role === "kiosk" ? "Borne (kiosk)" : "Écran TV"
                color: "white"; font.pixelSize: 48; font.bold: true
            }
            Text {
                anchors.horizontalCenter: parent.horizontalCenter
                text: "Sortie : " + (output || "?")
                color: "#bbbbbb"; font.pixelSize: 28
            }
            Text {
                anchors.horizontalCenter: parent.horizontalCenter
                text: supervisor.isConfigured(role) ? "Démarrage de l'application…" : "Aucune application configurée"
                color: "#888888"; font.pixelSize: 24
            }
        }
    }
}
