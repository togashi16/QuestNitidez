// JNI bridge for com.gaby.capturadora.NativeCapture
#include <jni.h>

#include <vector>

#include "uvc_source.h"

using cap::FrameInfo;
using cap::Mode;
using cap::UvcSource;

namespace {

UvcSource* src(jlong h) { return reinterpret_cast<UvcSource*>(h); }

constexpr int kModeStride = 8;
constexpr int kInfoSize = 20;
constexpr int kStatsSize = 7;

}  // namespace

extern "C" {

JNIEXPORT jlong JNICALL
Java_com_gaby_capturadora_NativeCapture_nativeCreate(JNIEnv*, jclass) {
    return reinterpret_cast<jlong>(new UvcSource());
}

JNIEXPORT void JNICALL
Java_com_gaby_capturadora_NativeCapture_nativeDestroy(JNIEnv*, jclass, jlong h) {
    delete src(h);
}

JNIEXPORT jint JNICALL
Java_com_gaby_capturadora_NativeCapture_nativeOpen(JNIEnv*, jclass, jlong h, jint fd) {
    return src(h)->open(fd);
}

JNIEXPORT void JNICALL
Java_com_gaby_capturadora_NativeCapture_nativeClose(JNIEnv*, jclass, jlong h) {
    src(h)->close();
}

JNIEXPORT jint JNICALL
Java_com_gaby_capturadora_NativeCapture_nativeUsbSpeed(JNIEnv*, jclass, jlong h) {
    return src(h)->usbSpeed();
}

// [kind, interface, formatIndex, frameIndex, width, height, interval(100ns), 0] per mode
JNIEXPORT jintArray JNICALL
Java_com_gaby_capturadora_NativeCapture_nativeModes(JNIEnv* env, jclass, jlong h) {
    const std::vector<Mode> modes = src(h)->modes();
    std::vector<jint> flat;
    flat.reserve(modes.size() * kModeStride);
    for (const Mode& m : modes) {
        flat.push_back(m.kind);
        flat.push_back(m.interfaceNumber);
        flat.push_back(m.formatIndex);
        flat.push_back(m.frameIndex);
        flat.push_back(m.width);
        flat.push_back(m.height);
        flat.push_back(static_cast<jint>(m.interval));
        flat.push_back(0);
    }
    jintArray arr = env->NewIntArray(static_cast<jsize>(flat.size()));
    if (arr && !flat.empty()) env->SetIntArrayRegion(arr, 0, static_cast<jsize>(flat.size()), flat.data());
    return arr;
}

JNIEXPORT jint JNICALL
Java_com_gaby_capturadora_NativeCapture_nativeStart(JNIEnv*, jclass, jlong h, jint kind, jint iface,
                                                    jint formatIndex, jint frameIndex, jint width,
                                                    jint height, jint interval, jint threads) {
    Mode m;
    m.kind = kind;
    m.interfaceNumber = iface;
    m.formatIndex = formatIndex;
    m.frameIndex = frameIndex;
    m.width = width;
    m.height = height;
    m.interval = static_cast<uint32_t>(interval);
    return src(h)->start(m, threads);
}

JNIEXPORT void JNICALL
Java_com_gaby_capturadora_NativeCapture_nativeStop(JNIEnv*, jclass, jlong h) {
    src(h)->stop();
}

JNIEXPORT jstring JNICALL
Java_com_gaby_capturadora_NativeCapture_nativeLastError(JNIEnv* env, jclass, jlong h) {
    return env->NewStringUTF(src(h)->lastError().c_str());
}

// Waits for the next frame. Returns a direct ByteBuffer over the frame memory
// (valid until nativeRelease) and fills info:
// [slot, seq, ptsNs, layout, width, height, numPlanes, jpeg,
//  (offset, stride, width, height) x 3 planes]
JNIEXPORT jobject JNICALL
Java_com_gaby_capturadora_NativeCapture_nativeAcquire(JNIEnv* env, jclass, jlong h, jint timeoutMs,
                                                      jlongArray info) {
    auto pipe = src(h)->pipeline();
    if (!pipe) return nullptr;
    FrameInfo fi;
    uint8_t* data = nullptr;
    size_t capacity = 0;
    const int slot = pipe->acquire(timeoutMs, &fi, &data, &capacity);
    if (slot < 0) return nullptr;

    jlong v[kInfoSize] = {};
    v[0] = slot;
    v[1] = static_cast<jlong>(fi.seq);
    v[2] = fi.ptsNs;
    v[3] = fi.layout;
    v[4] = fi.width;
    v[5] = fi.height;
    v[6] = fi.numPlanes;
    v[7] = fi.jpeg ? 1 : 0;
    for (int i = 0; i < 3; i++) {
        v[8 + i * 4] = static_cast<jlong>(fi.planes[i].offset);
        v[9 + i * 4] = fi.planes[i].stride;
        v[10 + i * 4] = fi.planes[i].width;
        v[11 + i * 4] = fi.planes[i].height;
    }
    env->SetLongArrayRegion(info, 0, kInfoSize, v);
    jobject buf = env->NewDirectByteBuffer(data, static_cast<jlong>(capacity));
    if (!buf) pipe->release(slot);
    return buf;
}

JNIEXPORT void JNICALL
Java_com_gaby_capturadora_NativeCapture_nativeRelease(JNIEnv*, jclass, jlong h, jint slot) {
    auto pipe = src(h)->pipeline();
    if (pipe) pipe->release(slot);
}

// [received, published, dropped, errors, bytes, decodeNs, decodeCount]
JNIEXPORT void JNICALL
Java_com_gaby_capturadora_NativeCapture_nativeStats(JNIEnv* env, jclass, jlong h, jlongArray out) {
    jlong v[kStatsSize] = {};
    auto pipe = src(h)->pipeline();
    if (pipe) {
        v[0] = static_cast<jlong>(pipe->stats.received.load());
        v[1] = static_cast<jlong>(pipe->stats.published.load());
        v[2] = static_cast<jlong>(pipe->stats.dropped.load());
        v[3] = static_cast<jlong>(pipe->stats.errors.load());
        v[4] = static_cast<jlong>(pipe->stats.bytes.load());
        v[5] = static_cast<jlong>(pipe->stats.decodeNs.load());
        v[6] = static_cast<jlong>(pipe->stats.decodeCount.load());
    }
    env->SetLongArrayRegion(out, 0, kStatsSize, v);
}

}  // extern "C"
