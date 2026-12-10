// One window covering every screen (Cage -m extend). Inside it, a Wayland
// compositor shows the kiosk app on the kiosk screen and the TV app on the TV
// screen. Windows from unknown clients are not shown.
import QtQuick
import QtWayland.Compositor
import QtWayland.Compositor.XdgShell

WaylandCompositor {
    id: compositor
    socketName: supervisor.socket_name

    // role → { toplevel, item }
    property var slots: ({ kiosk: null, tv: null })

    function area_for(role) { return role === "kiosk" ? kiosk_area : tv_area }

    function resize(role) {
        const s = slots[role]
        const area = area_for(role)
        if (s && area.width > 0 && area.height > 0)
            s.toplevel.sendFullscreen(Qt.size(area.width, area.height))
    }

    function place(toplevel, xdg_surface, role) {
        const old = slots[role]
        if (old && old.item)
            old.item.destroy() // the app restarted: drop the previous window
        const item = surface_item.createObject(area_for(role), {
            shellSurface: xdg_surface,
            inputEventsEnabled: role === "kiosk" // the TV never takes input
        })
        const s = Object.assign({}, slots)
        s[role] = { toplevel: toplevel, item: item }
        slots = s
        resize(role)
        // When the app asks for fullscreen (Qt does on showFullScreen /
        // Window.FullScreen), QtWayland answers with the size of the whole
        // output, i.e. every screen together (3520x1080 for 1600 + 1920):
        // the app then lays out a UI wider than its screen. Send the area's
        // size again after that answer, so ours is the last configure.
        const again = () => Qt.callLater(compositor.resize, role)
        for (const sig of [toplevel.setFullscreen, toplevel.unsetFullscreen,
                           toplevel.setMaximized, toplevel.unsetMaximized])
            sig.connect(again)
        if (role === "kiosk")
            item.takeFocus()
        const a = area_for(role)
        console.info("bq.compositor: " + role + " window shown at " + a.width + "x" + a.height + "+" + a.x + "+" + a.y
                     + " (pid " + xdg_surface.surface.client.processId + ", app_id '" + toplevel.appId + "')")
    }

    function identify(toplevel, xdg_surface) {
        const role = supervisor.role_for_client(xdg_surface.surface.client.processId, toplevel.appId)
        if (role === "kiosk" || role === "tv") {
            place(toplevel, xdg_surface, role)
            return true
        }
        return false
    }

    Connections {
        target: screen_layout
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
            x: screen_layout.virtual_rect.x
            y: screen_layout.virtual_rect.y
            width: Math.max(1, screen_layout.virtual_rect.width)
            height: Math.max(1, screen_layout.virtual_rect.height)

            Item {
                id: kiosk_area
                x: screen_layout.kiosk_rect.x; y: screen_layout.kiosk_rect.y
                width: screen_layout.kiosk_rect.width; height: screen_layout.kiosk_rect.height
                clip: true
                Placeholder {
                    visible: !compositor.slots.kiosk
                    role: "kiosk"
                    output: screen_layout.kiosk_output
                }
            }
            Item {
                id: tv_area
                x: screen_layout.tv_rect.x; y: screen_layout.tv_rect.y
                width: screen_layout.tv_rect.width; height: screen_layout.tv_rect.height
                visible: width > 0
                clip: true
                Placeholder {
                    visible: !compositor.slots.tv
                    role: "tv"
                    output: screen_layout.tv_output
                }
            }
        }
    }

    XdgShell {
        onToplevelCreated: (toplevel, xdg_surface) => {
            if (compositor.identify(toplevel, xdg_surface))
                return
            // A wrapper may have forked: the app_id often arrives just after creation.
            toplevel.appIdChanged.connect(() => {
                if (!Object.values(compositor.slots).some(s => s && s.toplevel === toplevel))
                    compositor.identify(toplevel, xdg_surface)
            })
            console.warn("bq.compositor: window from unknown client (pid " + xdg_surface.surface.client.processId + "), not shown")
        }
    }

    Component {
        id: surface_item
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
            visible: supervisor.show_labels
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
                text: supervisor.is_configured(role) ? "Démarrage de l'application…" : "Aucune application configurée"
                color: "#888888"; font.pixelSize: 24
            }
        }
    }
}
