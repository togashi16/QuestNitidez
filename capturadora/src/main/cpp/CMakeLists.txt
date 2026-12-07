cmake_minimum_required(VERSION 3.22.1)
project(capturadora C CXX)

set(TP ${CMAKE_CURRENT_SOURCE_DIR}/third_party)

# The APK is built as "debug", but 4K60 needs optimized native code always.
# (A later -O flag wins over the -O0 of the debug configuration.)
add_compile_options(-O2)

# ---------------------------------------------------------------------------
# libjpeg-turbo: its build system only supports ExternalProject_Add().
# Built as a static library with NEON SIMD (MJPEG decoding).
# ---------------------------------------------------------------------------
include(ExternalProject)
set(JPEG_BUILD ${CMAKE_CURRENT_BINARY_DIR}/libjpeg-turbo-build)
set(JPEG_LIB ${JPEG_BUILD}/libturbojpeg.a)
ExternalProject_Add(libjpeg_turbo_ext
    SOURCE_DIR ${TP}/libjpeg-turbo
    BINARY_DIR ${JPEG_BUILD}
    CMAKE_GENERATOR ${CMAKE_GENERATOR}
    CMAKE_ARGS
        -DCMAKE_TOOLCHAIN_FILE=${CMAKE_TOOLCHAIN_FILE}
        -DCMAKE_MAKE_PROGRAM=${CMAKE_MAKE_PROGRAM}
        -DANDROID_ABI=${ANDROID_ABI}
        -DANDROID_PLATFORM=${ANDROID_PLATFORM}
        -DANDROID_NDK=${ANDROID_NDK}
        -DCMAKE_BUILD_TYPE=Release
        -DCMAKE_POSITION_INDEPENDENT_CODE=ON
        -DENABLE_SHARED=OFF
        -DENABLE_STATIC=ON
        -DWITH_TURBOJPEG=ON
        -DWITH_TOOLS=OFF
        -DWITH_TESTS=OFF
        -DWITH_FUZZ=OFF
        -DWITH_JAVA=OFF
        -DREQUIRE_SIMD=ON
    # Only the TurboJPEG static library is needed; nothing is installed.
    BUILD_COMMAND ${CMAKE_COMMAND} --build <BINARY_DIR> --target turbojpeg-static
    INSTALL_COMMAND ""
    BUILD_BYPRODUCTS ${JPEG_LIB}
)
add_library(turbojpeg_static STATIC IMPORTED)
set_target_properties(turbojpeg_static PROPERTIES IMPORTED_LOCATION ${JPEG_LIB})
add_dependencies(turbojpeg_static libjpeg_turbo_ext)

# ---------------------------------------------------------------------------
# libusb (LGPL-2.1, kept as its own shared library)
# ---------------------------------------------------------------------------
set(USB ${TP}/libusb/libusb)
add_library(usb1.0 SHARED
    ${USB}/core.c
    ${USB}/descriptor.c
    ${USB}/hotplug.c
    ${USB}/io.c
    ${USB}/sync.c
    ${USB}/strerror.c
    ${USB}/os/linux_usbfs.c
    ${USB}/os/events_posix.c
    ${USB}/os/threads_posix.c
    ${USB}/os/linux_netlink.c
)
target_include_directories(usb1.0
    PRIVATE ${TP}/libusb/android ${USB}/os
    PUBLIC ${USB})
target_compile_options(usb1.0 PRIVATE -fvisibility=hidden -pthread -w)
target_link_libraries(usb1.0 PRIVATE log)

# ---------------------------------------------------------------------------
# libuvc (BSD): UVC descriptors, stream negotiation and payload assembly
# ---------------------------------------------------------------------------
set(UVC ${TP}/libuvc/src)
add_library(uvc STATIC
    ${UVC}/ctrl.c
    ${UVC}/ctrl-gen.c
    ${UVC}/device.c
    ${UVC}/diag.c
    ${UVC}/frame.c
    ${UVC}/init.c
    ${UVC}/stream.c
    ${UVC}/misc.c
)
target_include_directories(uvc PUBLIC ${TP}/libuvc/include)
target_compile_options(uvc PRIVATE -w)
target_link_libraries(uvc PUBLIC usb1.0)

# ---------------------------------------------------------------------------
# The app's own native code
# ---------------------------------------------------------------------------
add_library(capture SHARED
    capture_jni.cpp
    uvc_source.cpp
    uvc_helpers.c
    frame_pipeline.cpp
)
target_compile_features(capture PRIVATE cxx_std_17)
target_compile_options(capture PRIVATE -Wall -Wno-unused-parameter)
# turbojpeg.h is self-contained, so it is used straight from the sources.
target_include_directories(capture PRIVATE ${TP}/libjpeg-turbo/src)
target_link_libraries(capture PRIVATE uvc turbojpeg_static log)
