// Skin smoothing and brightening on the GPU (WebGL), used by portrait.js.
//
// An edge-preserving (bilateral) blur averages each pixel only with neighbours of a
// similar colour. Fine skin texture is smoothed, while strong edges such as eyes,
// brows, lips and glasses stay sharp. Only pixels inside the skin mask change; the
// rest of the frame comes out exactly as it went in.
(function () {
  "use strict";

  const VERTEX = `
attribute vec2 corner;
varying vec2 uv;
void main() {
  uv = vec2(corner.x + 1.0, 1.0 - corner.y) * 0.5; // texture row 0 is the top of the frame
  gl_Position = vec4(corner, 0.0, 1.0);
}`;

  const FRAGMENT = `
precision mediump float;
varying vec2 uv;
uniform sampler2D frame;
uniform sampler2D skin;       // alpha = how sure the model is that this pixel is skin
uniform vec2 stepSize;        // distance to the inner ring of samples, in texture units
uniform float smoothAmount;   // 0..1: share of the smoothed colour
uniform float brightenAmount; // 0..1: up to 50% brighter
uniform float sameSurface;    // colour difference that still counts as the same surface

void main() {
  vec3 centre = texture2D(frame, uv).rgb;
  vec3 sum = centre;
  float weights = 1.0;
  for (int ring = 1; ring <= 2; ring++) {
    for (int k = 0; k < 8; k++) {
      float angle = float(k) * 0.7854 + float(ring) * 0.3927;
      vec3 c = texture2D(frame, uv + vec2(cos(angle), sin(angle)) * stepSize * float(ring)).rgb;
      vec3 d = c - centre;
      float w = exp(-dot(d, d) / (2.0 * sameSurface * sameSurface)) / float(ring);
      sum += c * w;
      weights += w;
    }
  }
  float s = texture2D(skin, uv).a;
  vec3 colour = mix(centre, sum / weights, smoothAmount * s);
  float grey = dot(colour, vec3(0.299, 0.587, 0.114));
  vec3 brighter = mix(vec3(grey), colour, 1.0 - 0.15 * brightenAmount) * (1.0 + 0.5 * brightenAmount);
  gl_FragColor = vec4(mix(colour, brighter, s), 1.0);
}`;

  const SMOOTH_RADIUS = 3 / 640; // outer ring of samples, as a share of the picture width
  const SAME_SURFACE = 0.08;     // at half strength; up to 1.5 times this at full strength

  function compile(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    return shader;
  }

  function newTexture(gl, unit) {
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR);
    return texture;
  }

  // Returns { canvas, draw } or null when WebGL is not available.
  function create() {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl", { premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!gl) return null;
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, "corner");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);

    const frameTexture = newTexture(gl, 0), skinTexture = newTexture(gl, 1);
    gl.uniform1i(gl.getUniformLocation(program, "frame"), 0);
    gl.uniform1i(gl.getUniformLocation(program, "skin"), 1);
    const stepSize = gl.getUniformLocation(program, "stepSize");
    const smoothAmount = gl.getUniformLocation(program, "smoothAmount");
    const brightenAmount = gl.getUniformLocation(program, "brightenAmount");
    const sameSurface = gl.getUniformLocation(program, "sameSurface");

    // frame: the <video>; skinMask: a canvas whose alpha is the skin confidence; w × h: output size.
    // smooth 0..1: up to 0.5 blends in more of the smoothed colour; above it, neighbours that
    // differ a little more still count as skin, so it gets smoother while strong edges stay.
    function draw(frame, skinMask, w, h, smooth, brighten) {
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, frameTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, skinTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, skinMask);
      const ring = SMOOTH_RADIUS / 2; // inner ring; the outer ring is twice as far
      gl.uniform2f(stepSize, ring, ring * w / h);
      gl.uniform1f(smoothAmount, Math.min(1, 2 * smooth));
      gl.uniform1f(sameSurface, SAME_SURFACE * Math.max(1, 0.5 + smooth));
      gl.uniform1f(brightenAmount, brighten);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return canvas;
    }
    return { canvas, draw };
  }

  globalThis.KndBeauty = { create };
})();
