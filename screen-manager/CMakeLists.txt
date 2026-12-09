cmake_minimum_required(VERSION 3.21)
project(bq-screen-manager VERSION 0.1.0 LANGUAGES CXX)

# Runs inside Cage (one Cage, spread over every screen with -m extend) and acts
# as a small Wayland compositor for the two real apps: the kiosk on the
# touchscreen, the TV display on the HDMI output. See README.md.

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_AUTOMOC ON)
set(CMAKE_AUTORCC ON)

find_package(Qt6 6.8 REQUIRED COMPONENTS Gui Quick WaylandCompositor)

qt_add_executable(bq-screen-manager
    src/main.cpp
    src/screenlayout.h src/screenlayout.cpp
    src/supervisor.h src/supervisor.cpp
    screen-manager.qrc
)
target_link_libraries(bq-screen-manager PRIVATE Qt6::Gui Qt6::Quick Qt6::WaylandCompositor)

include(GNUInstallDirs)
install(TARGETS bq-screen-manager RUNTIME DESTINATION ${CMAKE_INSTALL_BINDIR})
install(FILES screen-manager.conf DESTINATION /etc/bank-queue)
