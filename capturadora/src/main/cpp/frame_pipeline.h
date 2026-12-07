// Frame pipeline: takes frames as they come out of the USB capture card and
// turns them into GPU-ready image planes.
//
//  * MJPEG frames are decoded in parallel by several threads (libjpeg-turbo,
//    straight to YUV planes, no colour conversion on the CPU). This is what
//    makes 3840x2160 at 60 fps possible on a phone.
//  * Uncompressed frames (YUYV, NV12, ...) are only copied.
//
// Only the newest finished frame is kept for the renderer: if the renderer is
// slower than the card, old frames are dropped instead of piling up latency.
#pragma once

#include <atomic>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <mutex>
#include <thread>
#include <vector>

namespace cap {

// What the capture card sends (values shared with Kotlin: CaptureMode.kt).
enum InputKind : int {
    INPUT_UNSUPPORTED = 0,
    INPUT_MJPEG = 1,
    INPUT_YUYV = 2,
    INPUT_UYVY = 3,
    INPUT_NV12 = 4,
    INPUT_NV21 = 5,
    INPUT_I420 = 6,
    INPUT_GRAY8 = 7,
    INPUT_RGB24 = 8,
    INPUT_BGR24 = 9,
};

// How a decoded frame is laid out in memory (values shared with Kotlin: GlRenderer.kt).
enum Layout : int {
    LAYOUT_NONE = 0,
    LAYOUT_YUV_PLANAR = 1,  // 3 planes Y, U, V (any chroma subsampling)
    LAYOUT_GRAY = 2,        // Y only
    LAYOUT_YUYV = 3,        // packed Y0 U Y1 V
    LAYOUT_UYVY = 4,        // packed U Y0 V Y1
    LAYOUT_NV12 = 5,        // Y + interleaved UV
    LAYOUT_NV21 = 6,        // Y + interleaved VU
    LAYOUT_RGB24 = 7,
    LAYOUT_BGR24 = 8,
    LAYOUT_RGBA = 9,
};

struct Plane {
    size_t offset = 0;  // bytes from the start of the slot buffer
    int stride = 0;     // bytes per row
    int width = 0;      // in texels of the plane's own format
    int height = 0;
};

struct FrameInfo {
    int layout = LAYOUT_NONE;
    int width = 0;   // image size in pixels
    int height = 0;
    int numPlanes = 0;
    Plane planes[3];
    bool jpeg = false;   // decoded from JPEG (full-range BT.601 colours)
    uint64_t seq = 0;    // arrival order
    int64_t ptsNs = 0;   // CLOCK_MONOTONIC time at which the frame arrived
};

struct Stats {
    std::atomic<uint64_t> received{0};    // complete frames delivered by USB
    std::atomic<uint64_t> published{0};   // frames ready for the renderer
    std::atomic<uint64_t> dropped{0};     // frames skipped to stay real time
    std::atomic<uint64_t> errors{0};      // corrupt / incomplete frames
    std::atomic<uint64_t> bytes{0};       // USB payload bytes
    std::atomic<uint64_t> decodeNs{0};    // total time spent decoding
    std::atomic<uint64_t> decodeCount{0};
};

class FramePipeline {
public:
    FramePipeline(int inputKind, int width, int height, int decodeThreads);
    ~FramePipeline();

    FramePipeline(const FramePipeline&) = delete;
    FramePipeline& operator=(const FramePipeline&) = delete;

    // Called from the USB callback thread with one complete frame.
    void submit(const uint8_t* data, size_t size, int64_t ptsNs);

    // Renderer side. acquire() waits up to timeoutMs for a frame newer than the
    // last one handed out; returns the slot index (or -1) and fills info/data/capacity.
    int acquire(int timeoutMs, FrameInfo* info, uint8_t** data, size_t* capacity);
    void release(int slot);

    // Wakes up and stops every thread. Called before destruction.
    void shutdown();

    Stats stats;

private:
    struct Slot {
        enum State { FREE, BUSY, READY, IN_USE };
        uint8_t* data = nullptr;
        size_t capacity = 0;
        State state = FREE;
        FrameInfo info;
    };
    struct Input {
        std::vector<uint8_t> buf;
        size_t size = 0;
        int64_t ptsNs = 0;
        uint64_t seq = 0;
    };

    int takeFreeSlot();
    void publish(int slot);
    void freeSlot(int slot);
    static bool ensureCapacity(Slot& s, size_t bytes);
    bool copyRaw(const uint8_t* data, size_t size, Slot& s);
    void decoderLoop();

    const int kind_;
    const int width_;
    const int height_;

    // Output slots
    std::mutex slotMu_;
    std::condition_variable readyCv_;
    std::vector<Slot> slots_;
    int ready_ = -1;
    uint64_t lastAcquiredSeq_ = 0;

    // MJPEG input queue: at most one pending frame (the newest).
    std::mutex inMu_;
    std::condition_variable inCv_;
    std::vector<Input> inputs_;
    std::vector<int> freeInputs_;
    int pending_ = -1;
    uint64_t seqCounter_ = 0;

    std::atomic<bool> stopping_{false};
    std::vector<std::thread> workers_;
};

}  // namespace cap
