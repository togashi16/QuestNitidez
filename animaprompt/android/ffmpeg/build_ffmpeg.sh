#!/usr/bin/env bash
# Compila ffmpeg (con x264) para Android como programa ejecutable y lo deja en
#   out/jniLibs/<abi>/libffmpeg.so
# (se llama .so para que Android lo instale en la carpeta de bibliotecas de la app, que es
# el único sitio desde el que una app puede ejecutar programas).
#
# Uso: ANDROID_NDK_HOME=/ruta/al/ndk ./build_ffmpeg.sh [arm64-v8a] [x86_64]
# Necesita: NDK r25 o más nuevo, curl, git, make, pkg-config.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
NDK="${ANDROID_NDK_HOME:-${ANDROID_NDK_LATEST_HOME:-${ANDROID_NDK_ROOT:-}}}"
[ -n "$NDK" ] && [ -d "$NDK" ] || { echo "Falta el NDK de Android (ANDROID_NDK_HOME)"; exit 1; }
API=29
FFMPEG_VERSION="${FFMPEG_VERSION:-7.1.1}"
ABIS="${*:-arm64-v8a x86_64}"
SRC="$HERE/src"
OUT="$HERE/out"
TC="$NDK/toolchains/llvm/prebuilt/linux-x86_64"
JOBS="$(nproc 2>/dev/null || echo 4)"

mkdir -p "$SRC"
cd "$SRC"
if [ ! -d "ffmpeg-$FFMPEG_VERSION" ]; then
  curl -fsSL --retry 4 "https://ffmpeg.org/releases/ffmpeg-$FFMPEG_VERSION.tar.xz" -o ffmpeg.tar.xz
  tar xJf ffmpeg.tar.xz && rm ffmpeg.tar.xz
fi
if [ ! -d x264 ]; then
  git clone --depth 1 --branch stable https://code.videolan.org/videolan/x264.git x264 ||
    git clone --depth 1 --branch stable https://github.com/mirror/x264.git x264
fi

# Lo que usa AnimaPrompt (y lo habitual en vídeos, fotos y música del teléfono).
DECODERS="h264,hevc,vp8,vp9,mpeg4,mpeg2video,mpeg1video,h263,msmpeg4v3,wmv1,wmv2,wmv3,vc1,flv,theora,prores,
mjpeg,png,apng,gif,webp,bmp,tiff,rawvideo,
aac,aac_latm,mp3,mp3float,mp2,opus,vorbis,flac,alac,ac3,eac3,amrnb,amrwb,wmav2,
pcm_s16le,pcm_s16be,pcm_s24le,pcm_s32le,pcm_f32le,pcm_u8"
ENCODERS="libx264,aac,png,mjpeg,rawvideo,pcm_s16le"
DEMUXERS="mov,matroska,avi,flv,gif,image2,image2pipe,png_pipe,jpeg_pipe,webp_pipe,bmp_pipe,tiff_pipe,
mjpeg,mpegts,mpegps,ogg,mp3,aac,wav,flac,rawvideo,concat,h264,hevc,m4v,asf,amr,apng"
MUXERS="mp4,mov,image2,image2pipe,rawvideo,null,wav"
strip_nl() { echo "$1" | tr -d '\n '; }

for ABI in $ABIS; do
  case "$ABI" in
    arm64-v8a) TRIPLE=aarch64-linux-android; ARCH=aarch64; CPU=armv8-a; XHOST=aarch64-linux; XASM=""; FASM="" ;;
    x86_64)    TRIPLE=x86_64-linux-android;  ARCH=x86_64;  CPU=x86-64;  XHOST=x86_64-linux;  XASM="--disable-asm"; FASM="--disable-asm" ;;
    *) echo "ABI no soportada: $ABI"; exit 1 ;;
  esac
  CC="$TC/bin/${TRIPLE}${API}-clang"
  PREFIX="$OUT/build/$ABI"
  echo "=== x264 ($ABI)"
  rm -rf "$SRC/x264-$ABI" && cp -r "$SRC/x264" "$SRC/x264-$ABI"
  cd "$SRC/x264-$ABI"
  CC="$CC" AR="$TC/bin/llvm-ar" RANLIB="$TC/bin/llvm-ranlib" STRIP="$TC/bin/llvm-strip" \
    ./configure --prefix="$PREFIX" --host="$XHOST" --cross-prefix="$TC/bin/llvm-" --sysroot="$TC/sysroot" \
      --enable-static --enable-pic --disable-cli --disable-opencl $XASM
  make -j"$JOBS"
  make install

  echo "=== ffmpeg $FFMPEG_VERSION ($ABI)"
  rm -rf "$SRC/ffbuild-$ABI" && mkdir -p "$SRC/ffbuild-$ABI"
  cd "$SRC/ffbuild-$ABI"
  PKG_CONFIG_PATH="$PREFIX/lib/pkgconfig" PKG_CONFIG_LIBDIR="$PREFIX/lib/pkgconfig" \
  "$SRC/ffmpeg-$FFMPEG_VERSION/configure" \
    --prefix="$PREFIX" --target-os=android --arch="$ARCH" --cpu="$CPU" --enable-cross-compile \
    --cc="$CC" --cxx="${CC}++" --nm="$TC/bin/llvm-nm" --ar="$TC/bin/llvm-ar" \
    --ranlib="$TC/bin/llvm-ranlib" --strip="$TC/bin/llvm-strip" --sysroot="$TC/sysroot" \
    --pkg-config=pkg-config --pkg-config-flags=--static \
    --enable-gpl --enable-libx264 --enable-zlib --enable-pic --enable-static --disable-shared \
    --disable-autodetect --disable-network --disable-doc --disable-debug \
    --disable-programs --enable-ffmpeg --disable-avdevice --disable-devices --disable-hwaccels \
    --disable-encoders --enable-encoder="$(strip_nl "$ENCODERS")" \
    --disable-decoders --enable-decoder="$(strip_nl "$DECODERS")" \
    --disable-demuxers --enable-demuxer="$(strip_nl "$DEMUXERS")" \
    --disable-muxers --enable-muxer="$(strip_nl "$MUXERS")" \
    --disable-protocols --enable-protocol=file,pipe,fd \
    --extra-cflags="-O2 -I$PREFIX/include" --extra-ldflags="-L$PREFIX/lib" $FASM
  make -j"$JOBS"
  mkdir -p "$OUT/jniLibs/$ABI"
  "$TC/bin/llvm-strip" -o "$OUT/jniLibs/$ABI/libffmpeg.so" ffmpeg
  ls -l "$OUT/jniLibs/$ABI/libffmpeg.so"
done
