'use strict';

/*
 * Vista con WebGL2: el cuadro completo (p. ej. 3840x2160) se sube a una textura y se
 * dibuja en la ventana. Si la ventana es mas chica que el video, cada pixel de la
 * pantalla promedia 9 muestras de la zona del video que cubre (sin dientes de sierra
 * ni parpadeo), igual que en la app de Android.
 */
class GlView {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 no disponible');
    this.canvas = canvas;
    this.gl = gl;
    this.texW = 0;
    this.texH = 0;
    this.lost = false;
    this.program = this.link(GlView.VS, GlView.FS);
    this.uRect = gl.getUniformLocation(this.program, 'uRect');
    this.uTexSize = gl.getUniformLocation(this.program, 'uTexSize');
    gl.useProgram(this.program);
    gl.uniform1i(gl.getUniformLocation(this.program, 'uTex0'), 0);

    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
  }

  link(vsSrc, fsSrc) {
    const gl = this.gl;
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error('Shader: ' + gl.getShaderInfoLog(s));
      }
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Programa: ' + gl.getProgramInfoLog(p));
    return p;
  }

  /** Copia el cuadro actual del <video> (a su resolucion completa) a la textura. */
  upload(video) {
    const gl = this.gl;
    if (this.lost || video.videoWidth === 0) return false;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    this.texW = video.videoWidth;
    this.texH = video.videoHeight;
    return true;
  }

  /** Dibuja en un lienzo de w x h pixeles reales; rect viene de View.rect(). */
  draw(w, h, rect) {
    const gl = this.gl;
    if (this.lost) return;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!rect || this.texW === 0) return;
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.uniform4f(this.uRect, rect.cx, rect.cy, rect.sx, rect.sy);
    gl.uniform2f(this.uTexSize, this.texW, this.texH);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  forget() {
    this.texW = 0;
    this.texH = 0;
  }
}

GlView.VS = `#version 300 es
layout(location = 0) in vec2 aPos;
uniform vec4 uRect;
out vec2 vUv;
void main() {
    vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
    gl_Position = vec4(aPos * uRect.zw + uRect.xy, 0.0, 1.0);
}
`;

GlView.FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTex0;
uniform vec2 uTexSize;
void main() {
    vec2 fp = fwidth(vUv) * uTexSize;
    if (max(fp.x, fp.y) <= 1.05) {
        fragColor = vec4(texture(uTex0, vUv).rgb, 1.0);
        return;
    }
    vec2 st = fp / (3.0 * uTexSize);
    vec3 c = vec3(0.0);
    for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
            c += texture(uTex0, vUv + vec2(float(i), float(j)) * st).rgb;
        }
    }
    fragColor = vec4(c / 9.0, 1.0);
}
`;
