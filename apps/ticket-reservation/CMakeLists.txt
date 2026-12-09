cmake_minimum_required(VERSION 3.16)
project(ticket-reservation LANGUAGES CXX)

# Ticket kiosk (touchscreen). Talks to the Go API only (never the database).
# Must build against Qt 6.8 (Debian trixie).

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(Qt6 6.4 REQUIRED COMPONENTS Widgets Network)
find_package(Qt6 6.4 QUIET COMPONENTS Test)
qt_standard_project_setup()

# Logic without widgets: API client, texts, printed ticket. Unit tested.
qt_add_library(kiosk_core STATIC
    src/config.h
    src/texts.h src/texts.cpp
    src/api_client.h src/api_client.cpp
    src/ticket_printer.h src/ticket_printer.cpp
)
target_link_libraries(kiosk_core PUBLIC Qt6::Gui Qt6::Network)
target_include_directories(kiosk_core PUBLIC src)

qt_add_executable(ticket-reservation
    src/main.cpp
    src/main_window.h src/main_window.cpp
    src/setup_wizard.h src/setup_wizard.cpp
    src/kiosk_window.h src/kiosk_window.cpp
)
target_link_libraries(ticket-reservation PRIVATE kiosk_core Qt6::Widgets Qt6::Network)

install(TARGETS ticket-reservation RUNTIME DESTINATION bin)

if(Qt6Test_FOUND)
    enable_testing()
    foreach(name tst_texts tst_ticket_printer tst_api_client)
        qt_add_executable(${name} tests/${name}.cpp)
        target_link_libraries(${name} PRIVATE kiosk_core Qt6::Test)
        add_test(NAME ${name} COMMAND ${name})
    endforeach()
endif()
