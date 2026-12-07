// Small C helpers that need libuvc's internal structures.
#pragma once

#include <stddef.h>
#include <stdint.h>

#include <libusb.h>  // before libuvc.h: enables uvc_wrap()
#include "libuvc/libuvc.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    int frameFormat;  // enum uvc_frame_format
    int interfaceNumber;
    int formatIndex;
    int frameIndex;
    int width;
    int height;
    uint32_t interval;  // 100 ns units
} capuvc_mode;

// Lists every (format, size, frame interval) the device offers.
// Returns the number of modes written (at most max).
int capuvc_list_modes(uvc_device_handle_t* devh, capuvc_mode* out, int max);

// Negotiates exactly the given format/frame/interval (no guessing by fps).
uvc_error_t capuvc_probe_exact(uvc_device_handle_t* devh, const capuvc_mode* mode,
                               uvc_stream_ctrl_t* ctrl);

// Makes sure the frame buffers of an opened stream can hold a whole frame,
// even if the device reports a too small dwMaxVideoFrameSize.
uvc_error_t capuvc_ensure_frame_size(uvc_stream_handle_t* strmh, uint32_t minBytes);

// Sets the libuvc run-time transfer limits (see CAPTURADORA_PATCHES.md).
void capuvc_set_transfer_limits(int packetsPerTransfer, size_t maxBytesInFlight);

// libusb_speed of the device (0 if unknown).
int capuvc_usb_speed(uvc_device_handle_t* devh);

// Enables LIBUSB_OPTION_NO_DEVICE_DISCOVERY (required on Android before init).
void capuvc_android_init(void);

#ifdef __cplusplus
}
#endif
