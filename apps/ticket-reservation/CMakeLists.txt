cmake_minimum_required(VERSION 3.16)
project(ticket-reservation LANGUAGES CXX)

find_package(Qt6 6.4 REQUIRED COMPONENTS Widgets Network)
qt_standard_project_setup()

qt_add_executable(ticket-reservation
    src/main.cpp
    src/config.h
    src/mainwindow.h src/mainwindow.cpp
    src/setupwizard.h src/setupwizard.cpp
    src/reservationpage.h src/reservationpage.cpp
    src/ticketprinter.h src/ticketprinter.cpp
)

target_link_libraries(ticket-reservation PRIVATE Qt6::Widgets Qt6::Network)

install(TARGETS ticket-reservation RUNTIME DESTINATION bin)
