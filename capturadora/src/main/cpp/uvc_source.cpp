#include "uvc_source.h"

#include <android/log.h>

#include <cstdio>
#include <ctime>

#include "uvc_helpers.h"

#define LOG_TAG "Capturadora"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN, LOG_TAG, __VA_ARGS__)

namespace cap {

namespace {

int kindFor(int uvcFormat) {
    switch (uvcFormat) {
        case UVC_FRAME_FORMAT_MJPEG: return INPUT_MJPEG;
        case UVC_FRAME_FORMAT_YUYV: return INPUT_YUYV;
        case UVC_FRAME_FORMAT_UYVY: return INPUT_UYVY;
        case UVC_FRAME_FORMAT_NV12: return INPUT_NV12;
        case UVC_FRAME_FORMAT_NV21: return INPUT_NV21;
        case UVC_FRAME_FORMAT_I420: return INPUT_I420;
        case UVC_FRAME_FORMAT_GRAY8: return INPUT_GRAY8;
        case UVC_FRAME_FORMAT_RGB: return INPUT_RGB24;
        case UVC_FRAME_FORMAT_BGR: return INPUT_BGR24;
        default: return INPUT_UNSUPPORTED;  // H.264, P010 (HDR), Bayer, ...
    }
}

// Exact size of an uncompressed frame, or a generous bound for MJPEG.
uint32_t frameBytes(const Mode& m) {
    const uint64_t px = static_cast<uint64_t>(m.width) * m.height;
    switch (m.kind) {
        case INPUT_NV12:
        case INPUT_NV21:
        case INPUT_I420: return static_cast<uint32_t>(px * 3 / 2);
        case INPUT_GRAY8: return static_cast<uint32_t>(px);
        case INPUT_RGB24:
        case INPUT_BGR24: return static_cast<uint32_t>(px * 3);
        default: return static_cast<uint32_t>(px * 2);  // YUYV, UYVY, MJPEG bound
    }
}

std::string err(const char* what, int code) {
    char buf[160];
    std::snprintf(buf, sizeof(buf), "%s: %s (%d)", what, uvc_strerror(static_cast<uvc_error_t>(code)), code);
    return buf;
}

}  // namespace

UvcSource::UvcSource() = default;

UvcSource::~UvcSource() { close(); }

int UvcSource::open(int fd) {
    std::lock_guard<std::mutex> lk(mu_);
    if (devh_) return UVC_ERROR_BUSY;

    capuvc_android_init();
    uvc_error_t ret = uvc_init(&ctx_, nullptr);
    if (ret != UVC_SUCCESS) {
        lastError_ = err("uvc_init", ret);
        ctx_ = nullptr;
        return ret;
    }
    ret = uvc_wrap(fd, ctx_, &devh_);
    if (ret != UVC_SUCCESS) {
        lastError_ = err("No se pudo abrir la capturadora", ret);
        devh_ = nullptr;
        uvc_exit(ctx_);
        ctx_ = nullptr;
        return ret;
    }
    LOGI("UVC device opened (speed %d)", capuvc_usb_speed(devh_));
    return UVC_SUCCESS;
}

void UvcSource::close() {
    stop();
    std::lock_guard<std::mutex> lk(mu_);
    if (devh_) {
        uvc_close(devh_);
        devh_ = nullptr;
    }
    if (ctx_) {
        uvc_exit(ctx_);
        ctx_ = nullptr;
    }
}

std::vector<Mode> UvcSource::modes() const {
    std::lock_guard<std::mutex> lk(mu_);
    std::vector<Mode> result;
    if (!devh_) return result;
    std::vector<capuvc_mode> raw(512);
    const int n = capuvc_list_modes(devh_, raw.data(), static_cast<int>(raw.size()));
    for (int i = 0; i < n; i++) {
        Mode m;
        m.kind = kindFor(raw[i].frameFormat);
        m.interfaceNumber = raw[i].interfaceNumber;
        m.formatIndex = raw[i].formatIndex;
        m.frameIndex = raw[i].frameIndex;
        m.width = raw[i].width;
        m.height = raw[i].height;
        m.interval = raw[i].interval;
        result.push_back(m);
    }
    return result;
}

int UvcSource::usbSpeed() const {
    std::lock_guard<std::mutex> lk(mu_);
    return capuvc_usb_speed(devh_);
}

std::shared_ptr<FramePipeline> UvcSource::pipeline() const {
    std::lock_guard<std::mutex> lk(mu_);
    return pipe_;
}

int UvcSource::start(const Mode& mode, int decodeThreads) {
    stop();
    std::lock_guard<std::mutex> lk(mu_);
    if (!devh_) return UVC_ERROR_NO_DEVICE;
    if (mode.kind == INPUT_UNSUPPORTED) {
        lastError_ = "Formato de video no compatible";
        return UVC_ERROR_NOT_SUPPORTED;
    }

    capuvc_mode cm{};
    cm.interfaceNumber = mode.interfaceNumber;
    cm.formatIndex = mode.formatIndex;
    cm.frameIndex = mode.frameIndex;
    cm.width = mode.width;
    cm.height = mode.height;
    cm.interval = mode.interval;

    uvc_stream_ctrl_t ctrl;
    uvc_error_t ret = capuvc_probe_exact(devh_, &cm, &ctrl);
    if (ret != UVC_SUCCESS) {
        lastError_ = err("La capturadora no acepto el modo", ret);
        return ret;
    }
    LOGI("negotiated fmt=%d frame=%d interval=%u maxFrame=%u maxPayload=%u", ctrl.bFormatIndex,
         ctrl.bFrameIndex, ctrl.dwFrameInterval, ctrl.dwMaxVideoFrameSize, ctrl.dwMaxPayloadTransferSize);

    ret = uvc_stream_open_ctrl(devh_, &strmh_, &ctrl);
    if (ret != UVC_SUCCESS) {
        lastError_ = err("No se pudo abrir el video", ret);
        strmh_ = nullptr;
        return ret;
    }
    ret = capuvc_ensure_frame_size(strmh_, frameBytes(mode));
    if (ret != UVC_SUCCESS) {
        lastError_ = err("Sin memoria", ret);
        uvc_stream_close(strmh_);
        strmh_ = nullptr;
        return ret;
    }

    pipe_ = std::make_shared<FramePipeline>(mode.kind, mode.width, mode.height, decodeThreads);
    rawPipe_ = pipe_.get();

    // Some Android USB controllers refuse big isochronous transfers (ENOMEM):
    // retry with smaller ones. 12 MB keeps us under the 16 MB usbfs limit.
    const int packets[] = {32, 8, 2};
    for (int p : packets) {
        capuvc_set_transfer_limits(p, 12u * 1024u * 1024u);
        ret = uvc_stream_start(strmh_, &UvcSource::onFrame, this, 0);
        if (ret == UVC_SUCCESS) break;
        LOGW("uvc_stream_start with %d packets/transfer failed: %d", p, ret);
        if (ret == UVC_ERROR_INVALID_MODE) break;  // not enough USB bandwidth: retrying won't help
    }
    if (ret != UVC_SUCCESS) {
        lastError_ = ret == UVC_ERROR_INVALID_MODE
                         ? "El modo necesita mas ancho de banda USB del disponible. Elige menos resolucion o FPS."
                         : err("No se pudo iniciar el video", ret);
        uvc_stream_close(strmh_);
        strmh_ = nullptr;
        pipe_->shutdown();
        rawPipe_ = nullptr;
        pipe_.reset();
        return ret;
    }
    lastError_.clear();
    return UVC_SUCCESS;
}

void UvcSource::stop() {
    std::shared_ptr<FramePipeline> old;
    {
        std::lock_guard<std::mutex> lk(mu_);
        if (strmh_) {
            uvc_stream_close(strmh_);  // stops USB transfers and joins the callback thread
            strmh_ = nullptr;
        }
        rawPipe_ = nullptr;
        old = std::move(pipe_);
    }
    if (old) old->shutdown();
}

void UvcSource::onFrame(uvc_frame* frame, void* user) {
    auto* self = static_cast<UvcSource*>(user);
    FramePipeline* p = self->rawPipe_.load();
    if (!p || !frame || !frame->data) return;
    const int64_t pts = static_cast<int64_t>(frame->capture_time_finished.tv_sec) * 1000000000LL +
                        frame->capture_time_finished.tv_nsec;
    p->submit(static_cast<const uint8_t*>(frame->data), frame->data_bytes, pts);
}

}  // namespace cap
