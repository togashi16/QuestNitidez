#include "uvc_helpers.h"

#include <stdlib.h>
#include <string.h>

#include "libuvc/libuvc_internal.h"

static void add_mode(capuvc_mode* out, int max, int* n, int fmt, int ifnum,
                     const uvc_format_desc_t* format, const uvc_frame_desc_t* frame,
                     uint32_t interval) {
    if (*n >= max || interval == 0) return;
    capuvc_mode* m = &out[(*n)++];
    m->frameFormat = fmt;
    m->interfaceNumber = ifnum;
    m->formatIndex = format->bFormatIndex;
    m->frameIndex = frame->bFrameIndex;
    m->width = frame->wWidth;
    m->height = frame->wHeight;
    m->interval = interval;
}

int capuvc_list_modes(uvc_device_handle_t* devh, capuvc_mode* out, int max) {
    int n = 0;
    uvc_streaming_interface_t* stream_if;
    DL_FOREACH(devh->info->stream_ifs, stream_if) {
        uvc_format_desc_t* format;
        DL_FOREACH(stream_if->format_descs, format) {
            int fmt;
            if (format->bDescriptorSubtype == UVC_VS_FORMAT_MJPEG) {
                fmt = UVC_FRAME_FORMAT_MJPEG;
            } else {
                fmt = uvc_frame_format_for_guid(format->guidFormat);
            }
            uvc_frame_desc_t* frame;
            DL_FOREACH(format->frame_descs, frame) {
                if (frame->intervals) {
                    uint32_t* it;
                    for (it = frame->intervals; *it; ++it) {
                        add_mode(out, max, &n, fmt, stream_if->bInterfaceNumber, format, frame, *it);
                    }
                } else {
                    // Continuous range: offer the fastest rate and the usual 60/30 fps.
                    const uint32_t lo = frame->dwMinFrameInterval;
                    const uint32_t hi = frame->dwMaxFrameInterval;
                    const uint32_t step = frame->dwFrameIntervalStep ? frame->dwFrameIntervalStep : 1;
                    add_mode(out, max, &n, fmt, stream_if->bInterfaceNumber, format, frame, lo);
                    const uint32_t wanted[] = {166666, 333333};
                    for (int i = 0; i < 2; i++) {
                        uint32_t v = wanted[i];
                        if (v <= lo || v > hi) continue;
                        v = lo + ((v - lo) / step) * step;
                        if (v != lo) add_mode(out, max, &n, fmt, stream_if->bInterfaceNumber, format, frame, v);
                    }
                }
            }
        }
    }
    return n;
}

uvc_error_t capuvc_probe_exact(uvc_device_handle_t* devh, const capuvc_mode* mode,
                               uvc_stream_ctrl_t* ctrl) {
    memset(ctrl, 0, sizeof(*ctrl));
    ctrl->bInterfaceNumber = (uint8_t) mode->interfaceNumber;

    uvc_error_t ret = uvc_claim_if(devh, mode->interfaceNumber);
    if (ret != UVC_SUCCESS) return ret;

    /* Same as libuvc's uvc_get_stream_ctrl_format_size(): start from the
     * device's maximum values, then ask for the exact format/frame/interval. */
    uvc_query_stream_ctrl(devh, ctrl, 1, UVC_GET_MAX);
    ctrl->bInterfaceNumber = (uint8_t) mode->interfaceNumber;
    ctrl->bmHint = (1 << 0); /* keep the frame interval fixed */
    ctrl->bFormatIndex = (uint8_t) mode->formatIndex;
    ctrl->bFrameIndex = (uint8_t) mode->frameIndex;
    ctrl->dwFrameInterval = mode->interval;

    return uvc_probe_stream_ctrl(devh, ctrl);
}

uvc_error_t capuvc_ensure_frame_size(uvc_stream_handle_t* strmh, uint32_t minBytes) {
    if (strmh->cur_ctrl.dwMaxVideoFrameSize >= minBytes) return UVC_SUCCESS;
    uint8_t* out = (uint8_t*) malloc(minBytes);
    uint8_t* hold = (uint8_t*) malloc(minBytes);
    if (!out || !hold) {
        free(out);
        free(hold);
        return UVC_ERROR_NO_MEM;
    }
    free(strmh->outbuf);
    free(strmh->holdbuf);
    strmh->outbuf = out;
    strmh->holdbuf = hold;
    strmh->cur_ctrl.dwMaxVideoFrameSize = minBytes;
    return UVC_SUCCESS;
}

void capuvc_set_transfer_limits(int packetsPerTransfer, size_t maxBytesInFlight) {
    uvc_packets_per_transfer_max = packetsPerTransfer;
    uvc_max_bytes_in_flight = maxBytesInFlight;
}

int capuvc_usb_speed(uvc_device_handle_t* devh) {
    if (!devh || !devh->usb_devh) return 0;
    libusb_device* dev = libusb_get_device(devh->usb_devh);
    return dev ? libusb_get_device_speed(dev) : 0;
}

void capuvc_android_init(void) {
    static int done = 0;
    if (!done) {
        libusb_set_option(NULL, LIBUSB_OPTION_NO_DEVICE_DISCOVERY);
        done = 1;
    }
}
