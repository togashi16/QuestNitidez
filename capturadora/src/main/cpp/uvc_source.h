// A UVC (USB Video Class) capture card opened from an Android USB file descriptor.
#pragma once

#include <atomic>
#include <cstdint>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#include "frame_pipeline.h"

struct uvc_context;
struct uvc_device_handle;
struct uvc_stream_handle;
struct uvc_frame;

namespace cap {

struct Mode {
    int kind = INPUT_UNSUPPORTED;  // InputKind
    int interfaceNumber = 0;
    int formatIndex = 0;
    int frameIndex = 0;
    int width = 0;
    int height = 0;
    uint32_t interval = 0;  // 100 ns units (166666 = 60 fps)
};

class UvcSource {
public:
    UvcSource();
    ~UvcSource();

    // Wraps the fd of an UsbDeviceConnection. The fd stays owned by Java.
    int open(int fd);
    void close();

    std::vector<Mode> modes() const;
    int usbSpeed() const;  // libusb_speed: 2 = USB 1.1, 3 = USB 2.0, 4 = 5 Gbps, 5 = 10 Gbps

    int start(const Mode& mode, int decodeThreads);
    void stop();

    // The pipeline of the running stream (nullptr when stopped).
    std::shared_ptr<FramePipeline> pipeline() const;

    const std::string& lastError() const { return lastError_; }

private:
    static void onFrame(uvc_frame* frame, void* user);

    uvc_context* ctx_ = nullptr;
    uvc_device_handle* devh_ = nullptr;
    uvc_stream_handle* strmh_ = nullptr;

    mutable std::mutex mu_;
    std::shared_ptr<FramePipeline> pipe_;
    std::atomic<FramePipeline*> rawPipe_{nullptr};  // used by the USB thread
    std::string lastError_;
};

}  // namespace cap
