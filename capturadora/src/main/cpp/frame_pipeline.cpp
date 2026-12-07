#include "frame_pipeline.h"

#include <android/log.h>
#include <sys/resource.h>
#include <unistd.h>

#include <algorithm>
#include <chrono>
#include <cstdlib>
#include <cstring>

#include "turbojpeg.h"

#define LOG_TAG "Capturadora"
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN, LOG_TAG, __VA_ARGS__)

namespace cap {

namespace {

constexpr size_t kAlign = 64;

int align16(int v) { return (v + 15) & ~15; }

int64_t nowNs() {
    return std::chrono::duration_cast<std::chrono::nanoseconds>(
               std::chrono::steady_clock::now().time_since_epoch())
        .count();
}

// Decodes one JPEG into the slot. Returns false if the frame is unusable.
bool decodeJpeg(tjhandle tj, const uint8_t* jpg, size_t len, uint8_t** data, size_t* capacity,
                FrameInfo* fi, bool (*ensure)(uint8_t**, size_t*, size_t)) {
    auto fatal = [&]() { return tj3GetErrorCode(tj) != TJERR_WARNING; };

    if (tj3DecompressHeader(tj, jpg, len) < 0 && fatal()) return false;
    const int w = tj3Get(tj, TJPARAM_JPEGWIDTH);
    const int h = tj3Get(tj, TJPARAM_JPEGHEIGHT);
    const int ss = tj3Get(tj, TJPARAM_SUBSAMP);
    const int cs = tj3Get(tj, TJPARAM_COLORSPACE);
    if (w <= 0 || h <= 0 || w > 8192 || h > 8192) return false;
    if (tj3Get(tj, TJPARAM_LOSSLESS) == 1 || tj3Get(tj, TJPARAM_PRECISION) != 8) return false;

    fi->width = w;
    fi->height = h;
    fi->jpeg = true;

    const bool yuvPath = ss != TJSAMP_UNKNOWN && (cs == TJCS_YCbCr || cs == TJCS_GRAY);
    if (!yuvPath) {
        // Unusual JPEG (RGB/CMYK or odd sampling): let libjpeg-turbo produce RGBA.
        const int stride = w * 4;
        if (!ensure(data, capacity, static_cast<size_t>(stride) * h)) return false;
        if (tj3Decompress8(tj, jpg, len, *data, stride, TJPF_RGBA) < 0 && fatal()) return false;
        fi->layout = LAYOUT_RGBA;
        fi->numPlanes = 1;
        fi->planes[0] = {0, stride, w, h};
        return true;
    }

    const int nPlanes = (ss == TJSAMP_GRAY) ? 1 : 3;
    size_t total = 0;
    for (int i = 0; i < nPlanes; i++) {
        const int pw = tj3YUVPlaneWidth(i, w, ss);
        const int ph = tj3YUVPlaneHeight(i, h, ss);
        if (pw <= 0 || ph <= 0) return false;
        fi->planes[i].offset = total;
        fi->planes[i].stride = align16(pw);
        fi->planes[i].width = pw;
        fi->planes[i].height = ph;
        total += static_cast<size_t>(fi->planes[i].stride) * ph;
        total = (total + kAlign - 1) & ~(kAlign - 1);
    }
    if (!ensure(data, capacity, total)) return false;

    unsigned char* planes[3] = {nullptr, nullptr, nullptr};
    int strides[3] = {0, 0, 0};
    for (int i = 0; i < nPlanes; i++) {
        planes[i] = *data + fi->planes[i].offset;
        strides[i] = fi->planes[i].stride;
    }
    if (tj3DecompressToYUVPlanes8(tj, jpg, len, planes, strides) < 0 && fatal()) return false;

    fi->layout = (nPlanes == 1) ? LAYOUT_GRAY : LAYOUT_YUV_PLANAR;
    fi->numPlanes = nPlanes;
    return true;
}

bool ensureBuf(uint8_t** data, size_t* capacity, size_t bytes) {
    if (*capacity >= bytes && *data) return true;
    void* p = nullptr;
    if (posix_memalign(&p, kAlign, bytes) != 0 || !p) return false;
    std::free(*data);
    *data = static_cast<uint8_t*>(p);
    *capacity = bytes;
    return true;
}

}  // namespace

FramePipeline::FramePipeline(int inputKind, int width, int height, int decodeThreads)
    : kind_(inputKind), width_(width), height_(height) {
    const bool mjpeg = kind_ == INPUT_MJPEG;
    const int threads = mjpeg ? std::max(1, std::min(decodeThreads, 8)) : 0;

    // Each decoder holds one slot while working, plus one ready, one being
    // drawn and one spare.
    slots_.resize((mjpeg ? threads : 1) + 3);

    if (mjpeg) {
        inputs_.resize(threads + 2);
        for (int i = static_cast<int>(inputs_.size()) - 1; i >= 0; i--) freeInputs_.push_back(i);
        for (int i = 0; i < threads; i++) workers_.emplace_back(&FramePipeline::decoderLoop, this);
    }
}

FramePipeline::~FramePipeline() {
    shutdown();
    for (auto& s : slots_) std::free(s.data);
}

void FramePipeline::shutdown() {
    stopping_ = true;
    {
        std::lock_guard<std::mutex> lk(inMu_);
        inCv_.notify_all();
    }
    {
        std::lock_guard<std::mutex> lk(slotMu_);
        readyCv_.notify_all();
    }
    for (auto& t : workers_) {
        if (t.joinable()) t.join();
    }
    workers_.clear();
}

bool FramePipeline::ensureCapacity(Slot& s, size_t bytes) {
    return ensureBuf(&s.data, &s.capacity, bytes);
}

int FramePipeline::takeFreeSlot() {
    std::lock_guard<std::mutex> lk(slotMu_);
    for (size_t i = 0; i < slots_.size(); i++) {
        if (slots_[i].state == Slot::FREE) {
            slots_[i].state = Slot::BUSY;
            return static_cast<int>(i);
        }
    }
    return -1;
}

void FramePipeline::freeSlot(int slot) {
    std::lock_guard<std::mutex> lk(slotMu_);
    slots_[slot].state = Slot::FREE;
}

void FramePipeline::publish(int slot) {
    std::lock_guard<std::mutex> lk(slotMu_);
    Slot& s = slots_[slot];
    if (ready_ >= 0) {
        // Keep only the newest frame. Decoders can finish out of order.
        if (slots_[ready_].info.seq < s.info.seq) {
            slots_[ready_].state = Slot::FREE;
            ready_ = -1;
            stats.dropped++;
        } else {
            s.state = Slot::FREE;
            stats.dropped++;
            return;
        }
    }
    if (s.info.seq <= lastAcquiredSeq_) {  // older than what is already on screen
        s.state = Slot::FREE;
        stats.dropped++;
        return;
    }
    s.state = Slot::READY;
    ready_ = slot;
    stats.published++;
    readyCv_.notify_all();
}

int FramePipeline::acquire(int timeoutMs, FrameInfo* info, uint8_t** data, size_t* capacity) {
    std::unique_lock<std::mutex> lk(slotMu_);
    readyCv_.wait_for(lk, std::chrono::milliseconds(timeoutMs),
                      [&] { return ready_ >= 0 || stopping_.load(); });
    if (ready_ < 0) return -1;
    const int s = ready_;
    ready_ = -1;
    slots_[s].state = Slot::IN_USE;
    lastAcquiredSeq_ = slots_[s].info.seq;
    *info = slots_[s].info;
    *data = slots_[s].data;
    *capacity = slots_[s].capacity;
    return s;
}

void FramePipeline::release(int slot) {
    if (slot < 0 || slot >= static_cast<int>(slots_.size())) return;
    std::lock_guard<std::mutex> lk(slotMu_);
    if (slots_[slot].state == Slot::IN_USE) slots_[slot].state = Slot::FREE;
}

void FramePipeline::submit(const uint8_t* data, size_t size, int64_t ptsNs) {
    if (stopping_ || !data || size == 0) return;
    stats.received++;
    stats.bytes += size;

    if (kind_ == INPUT_MJPEG) {
        std::lock_guard<std::mutex> lk(inMu_);
        int idx;
        if (pending_ >= 0) {
            idx = pending_;  // decoders are all busy: replace the waiting frame
            stats.dropped++;
        } else if (!freeInputs_.empty()) {
            idx = freeInputs_.back();
            freeInputs_.pop_back();
        } else {
            stats.dropped++;
            return;
        }
        Input& in = inputs_[idx];
        if (in.buf.size() < size) in.buf.resize(size + size / 4);
        std::memcpy(in.buf.data(), data, size);
        in.size = size;
        in.ptsNs = ptsNs;
        in.seq = ++seqCounter_;
        pending_ = idx;
        inCv_.notify_one();
        return;
    }

    // Uncompressed: copy straight into an output slot.
    const int slot = takeFreeSlot();
    if (slot < 0) {
        stats.dropped++;
        return;
    }
    Slot& s = slots_[slot];
    if (!copyRaw(data, size, s)) {
        stats.errors++;
        freeSlot(slot);
        return;
    }
    s.info.seq = ++seqCounter_;
    s.info.ptsNs = ptsNs;
    publish(slot);
}

bool FramePipeline::copyRaw(const uint8_t* data, size_t size, Slot& s) {
    const int w = width_;
    const int h = height_;
    FrameInfo& fi = s.info;
    fi = FrameInfo{};
    fi.width = w;
    fi.height = h;
    fi.jpeg = false;

    size_t need = 0;
    switch (kind_) {
        case INPUT_YUYV:
        case INPUT_UYVY:
            fi.layout = kind_ == INPUT_YUYV ? LAYOUT_YUYV : LAYOUT_UYVY;
            fi.numPlanes = 1;
            fi.planes[0] = {0, w * 2, w / 2, h};  // one RGBA texel = 2 pixels
            need = static_cast<size_t>(w) * 2 * h;
            break;
        case INPUT_NV12:
        case INPUT_NV21:
            fi.layout = kind_ == INPUT_NV12 ? LAYOUT_NV12 : LAYOUT_NV21;
            fi.numPlanes = 2;
            fi.planes[0] = {0, w, w, h};
            fi.planes[1] = {static_cast<size_t>(w) * h, w, w / 2, h / 2};  // RG texels
            need = static_cast<size_t>(w) * h * 3 / 2;
            break;
        case INPUT_I420: {
            fi.layout = LAYOUT_YUV_PLANAR;
            fi.numPlanes = 3;
            const size_t ySize = static_cast<size_t>(w) * h;
            const size_t cSize = static_cast<size_t>(w / 2) * (h / 2);
            fi.planes[0] = {0, w, w, h};
            fi.planes[1] = {ySize, w / 2, w / 2, h / 2};
            fi.planes[2] = {ySize + cSize, w / 2, w / 2, h / 2};
            need = ySize + 2 * cSize;
            break;
        }
        case INPUT_GRAY8:
            fi.layout = LAYOUT_GRAY;
            fi.numPlanes = 1;
            fi.planes[0] = {0, w, w, h};
            need = static_cast<size_t>(w) * h;
            break;
        case INPUT_RGB24:
        case INPUT_BGR24:
            fi.layout = kind_ == INPUT_RGB24 ? LAYOUT_RGB24 : LAYOUT_BGR24;
            fi.numPlanes = 1;
            fi.planes[0] = {0, w * 3, w, h};
            need = static_cast<size_t>(w) * 3 * h;
            break;
        default:
            return false;
    }
    if (size < need) return false;  // incomplete frame (USB data lost)
    if (!ensureCapacity(s, need)) return false;
    std::memcpy(s.data, data, need);
    return true;
}

void FramePipeline::decoderLoop() {
    // Decoding is latency critical: ask for a bit more CPU priority (may fail silently).
    setpriority(PRIO_PROCESS, gettid(), -4);

    tjhandle tj = tj3Init(TJINIT_DECOMPRESS);
    if (!tj) {
        LOGW("tj3Init failed");
        return;
    }
    tj3Set(tj, TJPARAM_STOPONWARNING, 0);

    while (true) {
        int idx;
        {
            std::unique_lock<std::mutex> lk(inMu_);
            inCv_.wait(lk, [&] { return pending_ >= 0 || stopping_.load(); });
            if (stopping_) break;
            idx = pending_;
            pending_ = -1;
        }
        Input& in = inputs_[idx];

        const int slot = takeFreeSlot();
        if (slot < 0) {
            stats.dropped++;
        } else {
            Slot& s = slots_[slot];
            FrameInfo fi;
            const int64_t t0 = nowNs();
            const bool ok = decodeJpeg(tj, in.buf.data(), in.size, &s.data, &s.capacity, &fi,
                                       &ensureBuf);
            stats.decodeNs += static_cast<uint64_t>(nowNs() - t0);
            stats.decodeCount++;
            if (ok) {
                fi.seq = in.seq;
                fi.ptsNs = in.ptsNs;
                s.info = fi;
                publish(slot);
            } else {
                stats.errors++;
                freeSlot(slot);
            }
        }

        std::lock_guard<std::mutex> lk(inMu_);
        freeInputs_.push_back(idx);
    }
    tj3Destroy(tj);
}

}  // namespace cap
