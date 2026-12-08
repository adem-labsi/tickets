cmake_minimum_required(VERSION 3.21)
project(bq-tv VERSION 0.1.0 LANGUAGES CXX)

# TV display of the branch hall ("Monitor Preview"). Started by bq-screen-manager
# on the HDMI output. See README.md and specs/001-tv-display/.
#
# Must build against Qt 6.8 (Debian trixie): do not use newer Qt APIs.

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(Qt6 6.8 REQUIRED COMPONENTS Core Network WebSockets Gui Quick Multimedia)
find_package(Qt6 6.8 QUIET COMPONENTS Test)
qt_standard_project_setup(REQUIRES 6.8)

# ---------------------------------------------------------------- core logic
# Everything that has rules (protocol, state, queue, schedule, cache) lives here
# and is unit tested without QML, audio or a screen.
qt_add_library(bqtv_core STATIC
    src/log.h src/log.cpp
    src/config.h src/config.cpp
    src/backoff.h src/backoff.cpp
    src/serverclock.h src/serverclock.cpp
    src/connection.h src/connection.cpp
    src/call.h
    src/settingsdefaults.h src/settingsdefaults.cpp
    src/statestore.h src/statestore.cpp
    src/models.h src/models.cpp
    src/voicepack.h src/voicepack.cpp
    src/announcer.h src/announcer.cpp
    src/adcache.h src/adcache.cpp
    src/scheduler.h src/scheduler.cpp
    src/commands.h src/commands.cpp
    src/tvapp.h src/tvapp.cpp
)
target_include_directories(bqtv_core PUBLIC src)
target_compile_definitions(bqtv_core PUBLIC BQTV_VERSION="${PROJECT_VERSION}")
target_link_libraries(bqtv_core PUBLIC Qt6::Core Qt6::Network Qt6::WebSockets)
# Setting defaults come from the agreed contract, embedded at build time.
qt_add_resources(bqtv_core "contracts"
    PREFIX "/contracts"
    BASE "${CMAKE_CURRENT_SOURCE_DIR}/../contracts"
    FILES "${CMAKE_CURRENT_SOURCE_DIR}/../contracts/settings.json"
)

# ---------------------------------------------------------------- application
qt_add_executable(bq-tv
    src/main.cpp
    src/soundclipplayer.h src/soundclipplayer.cpp
)
qt_add_qml_module(bq-tv
    URI BankQueue.Tv
    VERSION 1.0
    QML_FILES
        qml/Main.qml
        qml/Strings.js
        qml/I18nLabel.qml
        qml/CurrentCall.qml
        qml/CallsPanel.qml
        qml/AdPanel.qml
        qml/Ticker.qml
        qml/Clock.qml
        qml/OfflineDot.qml
)
target_link_libraries(bq-tv PRIVATE bqtv_core Qt6::Gui Qt6::Quick Qt6::Multimedia)

include(GNUInstallDirs)
install(TARGETS bq-tv RUNTIME DESTINATION ${CMAKE_INSTALL_BINDIR})
install(FILES tv.conf DESTINATION /etc/bank-queue)
if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/voice")
    install(DIRECTORY voice/ DESTINATION share/bank-queue/tv/voice)
endif()

# ---------------------------------------------------------------- tests
if(Qt6Test_FOUND)
    enable_testing()
    function(bqtv_add_test name)
        qt_add_executable(${name} tests/${name}.cpp)
        target_link_libraries(${name} PRIVATE bqtv_core Qt6::Test)
        target_compile_definitions(${name} PRIVATE
            BQTV_FIXTURES="${CMAKE_CURRENT_SOURCE_DIR}/tests/fixtures"
            BQTV_TOOLS="${CMAKE_CURRENT_SOURCE_DIR}/tools")
        add_test(NAME ${name} COMMAND ${name})
        set_tests_properties(${name} PROPERTIES ENVIRONMENT "QT_QPA_PLATFORM=offscreen")
    endfunction()
    bqtv_add_test(tst_config)
    bqtv_add_test(tst_backoff)
    bqtv_add_test(tst_serverclock)
    bqtv_add_test(tst_statestore)
    bqtv_add_test(tst_voicepack)
    bqtv_add_test(tst_announcer)
    bqtv_add_test(tst_scheduler)
    bqtv_add_test(tst_adcache)
endif()
