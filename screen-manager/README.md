# bq-screen-manager

Cage shows one application. The all-in-one has two screens: the kiosk
touchscreen and the TV on HDMI. Two Cage instances can't share one graphics
card, so we run **one** Cage in `extend` mode (one window over all screens)
and this small Qt Wayland compositor inside it:

```
cage -m extend
 └─ bq-screen-manager            (Wayland compositor, socket "bank-queue-0")
     ├─ kiosk app  → touchscreen  (full size of that screen, gets touch/keyboard)
     └─ tv app     → HDMI         (full size of that screen, display only)
```

- The two apps stay separate processes, started and restarted by the screen
  manager (1 s, 2 s, 4 s … up to 30 s between restarts).
- Each window is recognised by the process id of the program that opened it,
  so a window from any other program is not shown.
- While an app is not running, its screen shows a placeholder with the output
  name, which helps to check the cabling.
- When the TV is unplugged the kiosk keeps its screen; the TV app gets the TV
  back when it is plugged in again.

The apps need no special code: they are normal Qt Quick apps that open one
full-screen window. They get `WAYLAND_DISPLAY`, `QT_QPA_PLATFORM=wayland`,
`BQ_ROLE=kiosk|tv` and `BQ_OUTPUT=<output name>` (e.g. `HDMI-A-1`, when known at
start) in their environment. The TV app uses `BQ_OUTPUT` in its display key.

## Configuration

`/etc/bank-queue/screen-manager.conf`. See the comments in
[screen-manager.conf](screen-manager.conf).

- `kiosk_output` / `tv_output`: `auto`, or an output name such as `eDP-1` or `HDMI-A-1`.
  `auto` puts the kiosk on the built-in panel (eDP/LVDS/DSI, or else the
  leftmost screen) and the TV on the other one.
- `[kiosk] command` / `[tv] command`: the program to start, for example
  `/usr/bin/bq-tv`. Leave it empty to show only the placeholder.

Output names are printed in the log at start:

```
journalctl -b -u cage@tty1
bq.layout: outputs: eDP-1 1280x800+0+0, HDMI-A-1 1920x1080+1280+0 | kiosk -> eDP-1 | tv -> HDMI-A-1
```

## Build

On Debian trixie (the binary must be built against the Qt that is on the ISO, Qt 6.8):

```
sudo apt install cmake g++ qt6-base-dev qt6-declarative-dev qt6-wayland-dev
cmake -S screen-manager -B screen-manager/build -DCMAKE_BUILD_TYPE=Release
cmake --build screen-manager/build
```

`build-iso.sh` copies `screen-manager/build/bq-screen-manager` and the conf
onto the ISO when it exists, and the installer enables it. Runtime packages:
`libqt6waylandcompositor6`, `qml6-module-qtwayland-compositor` (already in `TV_PKGS`).

## Test without screens

```
screen-manager/tests/offscreen-test.sh screen-manager/build/bq-screen-manager
```

It runs the screen manager on Qt's `offscreen` platform with fake outputs, and
uses `tests/fake-app.qml` as the kiosk and TV apps. It checks the auto layout,
an explicit output, crash and restart, one screen only, a window from an
unknown program, and an empty command. Screenshots are saved next to the logs.

Manual run on a desktop (opens a window, apps appear inside it):

```
QT_QPA_PLATFORM=wayland bq-screen-manager --config my-test.conf
```

## To check on the real hardware

- **Touch mapping.** In `extend` mode the touchscreen must map to its own
  screen, not to the whole desktop. If touches land in the wrong place, tag the
  device with udev: `ENV{WL_OUTPUT}="eDP-1"` (wlroots reads it).
- **Screen positions.** Qt learns where each screen is from xdg-output, which
  Cage supports. If the positions are missing, the screen manager assumes the
  screens are side by side in the order Cage reports them.
- **HDMI sound.** The TV app's audio must go to the HDMI sink. Set the default
  sink in PipeWire/WirePlumber for the `kiosk` user.
