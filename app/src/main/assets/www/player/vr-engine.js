/**
 * VR Vision - WebGL VR Video Rendering Engine
 * Converts standard 2D videos (and SBS/TB videos) into VR experiences in real time:
 * - Theater (Flat / Curved giant screen in dark VR cinema with ambient glow)
 * - 180° Dome immersion
 * - 360° Equirectangular sphere
 * - Real-time Pseudo-3D (2D -> 3D) parallax depth effect
 * - Dual-eye SBS mode with Cardboard/VR lens barrel distortion & IPD adjustment
 */

export class VREngine {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.isLite = !!options.lite;
    this.gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: !this.isLite,
      powerPreference: this.isLite ? 'low-power' : 'high-performance',
      preserveDrawingBuffer: false
    });

    if (!this.gl) {
      throw new Error('WebGLがサポートされていません。');
    }

    this.settings = {
      vrMode: true,          // true = 2眼SBS, false = 1眼(通常/ジャイロ)
      projection: 'theater', // 'theater' | 'dome180' | 'sphere360' | 'fisheye'
      sourceFormat: '2d',    // '2d' | 'sbs' | 'tb'
      screenSize: 1.0,       // 0.5 .. 2.0
      screenDistance: 2.4,   // 1.2 .. 5.0
      curvature: 0.45,       // 0.0 (flat) .. 1.0 (curved around viewer)
      depth3d: 0.45,         // 0.0 .. 1.0 (pseudo-3D strength for 2D videos)
      distortion: 0.22,      // 0.0 .. 0.5 (lens barrel distortion)
      ipdOffset: 0.0,        // -0.15 .. 0.15 (eye horizontal center shift)
      fov: 78,               // 55 .. 110 degrees
      fisheyeFov: 180,       // 180 .. 200 degrees
      convergence: 0.0,      // -0.05 .. 0.05 (eye horizontal parallax fine-tune)
      verticalOffset: 0.0,   // -0.05 .. 0.05 (eye vertical alignment)
      brightness: 1.0,       // 0.5 .. 1.6
      contrast: 1.0,         // 0.5 .. 1.6
      saturation: 1.0,       // 0.0 .. 1.8
      bgTheme: 'grid'        // 'grid' | 'black' | 'stars'
    };

    this.orientation = {
      yaw: 0,
      pitch: 0,
      roll: 0
    };

    this.videoAspect = 16 / 9;
    this.hasTexture = false;
    this.lastVideoTime = -1;
    this.stagingCanvas = null;
    this.stagingCtx = null;

    this._initGL();
    this.maxTexSize = Math.min(
      this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) || 4096,
      this.isLite ? 1920 : 3840
    );
  }

  _initGL() {
    const gl = this.gl;

    const vsSource = `
      attribute vec2 aPos;
      varying vec2 vUv;
      void main() {
        vUv = aPos * 0.5 + 0.5;
        gl_Position = vec4(aPos, 0.0, 1.0);
      }
    `;

    const fsSource = `
      precision highp float;
      varying vec2 vUv;

      uniform sampler2D uTex;
      uniform int uHasTex;
      uniform float uEyeSign;      // -1.0 left, 1.0 right, 0.0 mono
      uniform float uAspect;       // eye viewport width / height
      uniform float uVideoAspect;  // video width / height
      uniform mat3 uViewRot;       // head tracking rotation matrix
      uniform int uProjection;     // 0 = theater, 1 = dome180, 2 = sphere360
      uniform int uSourceFormat;   // 0 = 2d, 1 = sbs, 2 = tb
      uniform float uScreenSize;
      uniform float uScreenDist;
      uniform float uCurvature;
      uniform float uDepth3d;
      uniform float uDistortion;
      uniform float uIpdOffset;
      uniform float uTanHalfFov;
      uniform float uFisheyeFov;
      uniform float uConvergence;
      uniform float uVerticalOffset;
      uniform float uBrightness;
      uniform float uContrast;
      uniform float uSaturation;
      uniform int uBgTheme;

      const float PI = 3.14159265359;

      vec2 barrelDistort(vec2 p, float k) {
        if (k <= 0.001) return p;
        float r2 = dot(p, p);
        float factor = 1.0 + k * r2 + (k * 0.55) * r2 * r2;
        return p * factor;
      }

      vec2 mapSourceUV(vec2 uv) {
        if (uSourceFormat == 1) {
          // Side-by-Side
          float offset = (uEyeSign > 0.0) ? 0.5 : 0.0;
          return vec2(uv.x * 0.5 + offset, uv.y);
        } else if (uSourceFormat == 2) {
          // Top-Bottom
          float offset = (uEyeSign > 0.0) ? 0.5 : 0.0;
          return vec2(uv.x, uv.y * 0.5 + offset);
        }
        return uv;
      }

      vec3 sampleVideo(vec2 uv) {
        if (uHasTex == 0) {
          // Standby pattern
          vec2 grid = abs(fract(uv * vec2(12.0, 7.0) - 0.5) - 0.5) / 0.04;
          float line = min(grid.x, grid.y);
          float g = 1.0 - min(line, 1.0);
          return mix(vec3(0.05, 0.08, 0.14), vec3(0.09, 0.25, 0.42), g * 0.5);
        }

        vec2 suv = mapSourceUV(uv);

        // Apply per-eye convergence & vertical alignment offset
        if (abs(uEyeSign) > 0.1) {
          suv.x += uEyeSign * uConvergence;
          suv.y += uEyeSign * uVerticalOffset;
        }

        // Pseudo-3D depth parallax for 2D source
        if (uSourceFormat == 0 && uDepth3d > 0.005 && abs(uEyeSign) > 0.1) {
          vec3 c = texture2D(uTex, clamp(suv, 0.001, 0.999)).rgb;
          float luma = dot(c, vec3(0.299, 0.587, 0.114));
          // Combine brightness & vertical/center depth cue (foreground brighter/lower-center pops out)
          float centerWeight = 1.0 - smoothstep(0.0, 0.85, length(uv - vec2(0.5, 0.55)));
          float depthCue = (luma - 0.42) * 0.75 + (centerWeight - 0.35) * 0.45;
          float shift = -uEyeSign * uDepth3d * depthCue * 0.018;
          suv.x = clamp(suv.x + shift, 0.001, 0.999);
        }

        vec3 col = texture2D(uTex, clamp(suv, 0.001, 0.999)).rgb;
        col *= uBrightness;
        col = (col - 0.5) * uContrast + 0.5;
        float gray = dot(col, vec3(0.299, 0.587, 0.114));
        col = mix(vec3(gray), col, uSaturation);
        return clamp(col, 0.0, 1.0);
      }

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      vec3 renderEnvironment(vec3 dir, vec2 lastScreenUv) {
        if (uBgTheme == 1) {
          // Pure black cinema
          return vec3(0.0);
        }
        if (uBgTheme == 2) {
          // Starfield space theater
          vec3 bg = vec3(0.005, 0.008, 0.018);
          vec3 cell = floor(dir * 110.0);
          float h = hash31(cell);
          if (h > 0.992) {
            float star = (h - 0.992) / 0.008;
            bg += vec3(0.75, 0.85, 1.0) * star * 0.9;
          }
          return bg;
        }
        // Subtle dark VR cinema room + floor grid
        vec3 bg = vec3(0.015, 0.02, 0.035);
        if (dir.y < -0.02) {
          float t = -1.35 / dir.y;
          if (t > 0.0 && t < 30.0) {
            vec2 floorPos = dir.xz * t;
            vec2 grid = abs(fract(floorPos * 0.8 - 0.5) - 0.5) / 0.03;
            float line = 1.0 - min(min(grid.x, grid.y), 1.0);
            float fade = exp(-t * 0.12);
            bg += vec3(0.04, 0.18, 0.32) * line * fade * 0.55;
          }
        }
        // Subtle horizon glow
        float horizon = exp(-abs(dir.y) * 6.0);
        bg += vec3(0.02, 0.05, 0.10) * horizon;
        return bg;
      }

      void main() {
        // Map fragment to eye NDC [-1, 1]
        vec2 p = vUv * 2.0 - 1.0;

        // Apply IPD horizontal shift in VR dual-eye mode
        p.x -= uEyeSign * uIpdOffset;

        // Aspect-correct coordinates for distortion
        vec2 pAspect = vec2(p.x * uAspect, p.y);
        vec2 pd = barrelDistort(pAspect, uDistortion);

        // Vignette mask outside lens area when distortion is active
        if (uDistortion > 0.01) {
          float edge = max(abs(pd.x / uAspect), abs(pd.y));
          if (edge > 1.02) {
            gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
            return;
          }
        }

        // View ray in eye space
        vec3 rayLocal = normalize(vec3(pd.x * uTanHalfFov, pd.y * uTanHalfFov, -1.0));
        vec3 dir = normalize(uViewRot * rayLocal);

        // Eye physical origin offset
        vec3 origin = vec3(uEyeSign * 0.032, 0.0, 0.0);

        vec3 color = vec3(0.0);

        if (uProjection == 0) {
          // THEATER MODE: Curved or Flat giant screen
          float screenW = 2.6 * uScreenSize;
          float screenH = screenW / max(uVideoAspect, 0.5);
          float dist = uScreenDist;

          bool hit = false;
          vec2 screenUv = vec2(0.0);

          if (uCurvature < 0.02) {
            // Flat plane at z = -dist
            if (dir.z < -0.001) {
              float t = (-dist - origin.z) / dir.z;
              vec3 hitPos = origin + dir * t;
              float u = hitPos.x / screenW + 0.5;
              float v = 0.5 - hitPos.y / screenH;
              if (u >= 0.0 && u <= 1.0 && v >= 0.0 && v <= 1.0) {
                hit = true;
                screenUv = vec2(u, v);
              }
            }
          } else {
            // Cylindrical curved screen: front center at (0, 0, -dist)
            float R = dist / clamp(uCurvature, 0.02, 1.0);
            vec2 cylCenter = vec2(0.0, -dist + R);
            vec2 oc = origin.xz - cylCenter;
            float a = dot(dir.xz, dir.xz);
            float b = 2.0 * dot(oc, dir.xz);
            float c = dot(oc, oc) - R * R;
            float disc = b * b - 4.0 * a * c;

            if (disc >= 0.0 && a > 0.0001) {
              float sqrtD = sqrt(disc);
              // Back wall of cylinder (larger t)
              float t = (-b + sqrtD) / (2.0 * a);
              if (t > 0.05) {
                vec3 hitPos = origin + dir * t;
                vec2 rel = hitPos.xz - cylCenter;
                float angle = atan(rel.x, -rel.y); // 0 at front (0, -dist)
                float arcLen = angle * R;
                float u = arcLen / screenW + 0.5;
                float v = 0.5 - hitPos.y / screenH;
                if (u >= 0.0 && u <= 1.0 && v >= 0.0 && v <= 1.0) {
                  hit = true;
                  screenUv = vec2(u, v);
                }
              }
            }
          }

          if (hit) {
            color = sampleVideo(screenUv);
            // Subtle screen border anti-aliasing
            float bx = smoothstep(0.0, 0.006, screenUv.x) * smoothstep(1.0, 0.994, screenUv.x);
            float by = smoothstep(0.0, 0.008, screenUv.y) * smoothstep(1.0, 0.992, screenUv.y);
            color *= bx * by;
          } else {
            color = renderEnvironment(dir, vec2(0.5));
          }
        } else if (uProjection == 1) {
          // 180° DOME MODE
          float lon = atan(dir.x, -dir.z); // -PI .. PI
          float lat = asin(clamp(dir.y, -1.0, 1.0)); // -PI/2 .. PI/2
          if (abs(lon) <= PI * 0.5) {
            float u = lon / PI + 0.5;
            float v = 0.5 - lat / PI;
            // Aspect-fit gently inside 180 hemisphere
            color = sampleVideo(vec2(u, v));
          } else {
            color = vec3(0.01, 0.012, 0.02);
          }
        } else if (uProjection == 2) {
          // 360° SPHERE MODE
          float lon = atan(dir.x, -dir.z); // -PI .. PI
          float lat = asin(clamp(dir.y, -1.0, 1.0));
          float u = lon / (2.0 * PI) + 0.5;
          float v = 0.5 - lat / PI;
          color = sampleVideo(vec2(u, v));
        } else {
          // FISHEYE 180° - 200° MODE
          float theta = acos(clamp(-dir.z, -1.0, 1.0));
          float halfFovRad = (uFisheyeFov * 0.5) * PI / 180.0;
          float r = theta / max(halfFovRad, 0.1);
          if (r <= 1.0) {
            float phi = atan(dir.y, dir.x);
            float u = 0.5 + 0.5 * r * cos(phi);
            float v = 0.5 - 0.5 * r * sin(phi);
            color = sampleVideo(vec2(u, v));
          } else {
            color = vec3(0.01, 0.012, 0.02);
          }
        }

        // Soft circular lens vignette in VR mode
        if (uDistortion > 0.01) {
          float r = length(pd / vec2(uAspect, 1.0));
          float vig = 1.0 - smoothstep(0.88, 1.03, r);
          color *= vig;
        }

        gl_FragColor = vec4(color, 1.0);
      }
    `;

    const vs = this._compileShader(gl.VERTEX_SHADER, vsSource);
    const fs = this._compileShader(gl.FRAGMENT_SHADER, fsSource);

    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error('Shader link error: ' + gl.getProgramInfoLog(program));
    }
    this.program = program;
    gl.useProgram(program);

    // Fullscreen quad
    const quad = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

    const aPos = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    // Video texture
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    // Cache uniform locations
    this.u = {
      uTex: gl.getUniformLocation(program, 'uTex'),
      uHasTex: gl.getUniformLocation(program, 'uHasTex'),
      uEyeSign: gl.getUniformLocation(program, 'uEyeSign'),
      uAspect: gl.getUniformLocation(program, 'uAspect'),
      uVideoAspect: gl.getUniformLocation(program, 'uVideoAspect'),
      uViewRot: gl.getUniformLocation(program, 'uViewRot'),
      uProjection: gl.getUniformLocation(program, 'uProjection'),
      uSourceFormat: gl.getUniformLocation(program, 'uSourceFormat'),
      uScreenSize: gl.getUniformLocation(program, 'uScreenSize'),
      uScreenDist: gl.getUniformLocation(program, 'uScreenDist'),
      uCurvature: gl.getUniformLocation(program, 'uCurvature'),
      uDepth3d: gl.getUniformLocation(program, 'uDepth3d'),
      uDistortion: gl.getUniformLocation(program, 'uDistortion'),
      uIpdOffset: gl.getUniformLocation(program, 'uIpdOffset'),
      uTanHalfFov: gl.getUniformLocation(program, 'uTanHalfFov'),
      uFisheyeFov: gl.getUniformLocation(program, 'uFisheyeFov'),
      uConvergence: gl.getUniformLocation(program, 'uConvergence'),
      uVerticalOffset: gl.getUniformLocation(program, 'uVerticalOffset'),
      uBrightness: gl.getUniformLocation(program, 'uBrightness'),
      uContrast: gl.getUniformLocation(program, 'uContrast'),
      uSaturation: gl.getUniformLocation(program, 'uSaturation'),
      uBgTheme: gl.getUniformLocation(program, 'uBgTheme')
    };
  }

  _compileShader(type, src) {
    const gl = this.gl;
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error('Shader compile error: ' + gl.getShaderInfoLog(shader));
    }
    return shader;
  }

  resize() {
    const maxDpr = this.isLite ? 1 : 2;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const w = Math.floor(this.canvas.clientWidth * dpr);
    const h = Math.floor(this.canvas.clientHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  updateVideoFrame(videoEl) {
    const gl = this.gl;
    if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
      let aspect = videoEl.videoWidth / videoEl.videoHeight;
      if (this.settings.sourceFormat === 'sbs') aspect *= 0.5;
      else if (this.settings.sourceFormat === 'tb') aspect *= 2.0;
      this.videoAspect = aspect;

      const isStream = !!videoEl.srcObject;
      if (!isStream && this.hasTexture && videoEl.currentTime === this.lastVideoTime) {
        return;
      }
      this.lastVideoTime = videoEl.currentTime;

      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      const vw = videoEl.videoWidth;
      const vh = videoEl.videoHeight;

      if (vw > this.maxTexSize || vh > this.maxTexSize) {
        const scale = Math.min(this.maxTexSize / vw, this.maxTexSize / vh);
        const tw = Math.max(2, Math.floor(vw * scale));
        const th = Math.max(2, Math.floor(vh * scale));
        if (!this.stagingCanvas) {
          this.stagingCanvas = document.createElement('canvas');
          this.stagingCtx = this.stagingCanvas.getContext('2d');
        }
        if (this.stagingCanvas.width !== tw || this.stagingCanvas.height !== th) {
          this.stagingCanvas.width = tw;
          this.stagingCanvas.height = th;
        }
        this.stagingCtx.drawImage(videoEl, 0, 0, tw, th);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.stagingCanvas);
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, videoEl);
      }
      this.hasTexture = true;
    }
  }

  _buildRotationMatrix(yaw, pitch, roll) {
    // Yaw around Y, Pitch around X, Roll around Z (column-major 3x3 for GLSL)
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);

    // R = Ry(yaw) * Rx(pitch) * Rz(roll)
    const m00 = cy * cr + sy * sp * sr;
    const m01 = -cy * sr + sy * sp * cr;
    const m02 = sy * cp;

    const m10 = cp * sr;
    const m11 = cp * cr;
    const m12 = -sp;

    const m20 = -sy * cr + cy * sp * sr;
    const m21 = sy * sr + cy * sp * cr;
    const m22 = cy * cp;

    return new Float32Array([
      m00, m10, m20,
      m01, m11, m21,
      m02, m12, m22
    ]);
  }

  render() {
    this.resize();
    const gl = this.gl;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (w === 0 || h === 0) return;

    gl.useProgram(this.program);

    const projMap = { theater: 0, dome180: 1, sphere360: 2, fisheye: 3 };
    const srcMap = { '2d': 0, sbs: 1, tb: 2 };
    const bgMap = { grid: 0, black: 1, stars: 2 };

    const rotMat = this._buildRotationMatrix(
      this.orientation.yaw,
      this.orientation.pitch,
      this.orientation.roll
    );

    const tanHalfFov = Math.tan((this.settings.fov * 0.5) * Math.PI / 180);

    gl.uniform1i(this.u.uTex, 0);
    gl.uniform1i(this.u.uHasTex, this.hasTexture ? 1 : 0);
    gl.uniform1f(this.u.uVideoAspect, this.videoAspect);
    gl.uniformMatrix3fv(this.u.uViewRot, false, rotMat);
    gl.uniform1i(this.u.uProjection, projMap[this.settings.projection] ?? 0);
    gl.uniform1i(this.u.uSourceFormat, srcMap[this.settings.sourceFormat] ?? 0);
    gl.uniform1f(this.u.uScreenSize, this.settings.screenSize);
    gl.uniform1f(this.u.uScreenDist, this.settings.screenDistance);
    gl.uniform1f(this.u.uCurvature, this.settings.curvature);
    gl.uniform1f(this.u.uDepth3d, this.settings.depth3d);
    gl.uniform1f(this.u.uTanHalfFov, tanHalfFov);
    gl.uniform1f(this.u.uFisheyeFov, this.settings.fisheyeFov);
    gl.uniform1f(this.u.uConvergence, this.settings.convergence);
    gl.uniform1f(this.u.uVerticalOffset, this.settings.verticalOffset);
    gl.uniform1f(this.u.uBrightness, this.settings.brightness);
    gl.uniform1f(this.u.uContrast, this.settings.contrast);
    gl.uniform1f(this.u.uSaturation, this.settings.saturation);
    gl.uniform1i(this.u.uBgTheme, bgMap[this.settings.bgTheme] ?? 0);

    if (this.settings.vrMode) {
      const halfW = Math.floor(w / 2);
      const eyeAspect = halfW / h;
      gl.uniform1f(this.u.uAspect, eyeAspect);
      gl.uniform1f(this.u.uDistortion, this.settings.distortion);
      gl.uniform1f(this.u.uIpdOffset, this.settings.ipdOffset);

      // Left Eye
      gl.viewport(0, 0, halfW, h);
      gl.uniform1f(this.u.uEyeSign, -1.0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // Right Eye
      gl.viewport(halfW, 0, w - halfW, h);
      gl.uniform1f(this.u.uEyeSign, 1.0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    } else {
      // Mono / Single-screen gyro mode
      gl.viewport(0, 0, w, h);
      gl.uniform1f(this.u.uAspect, w / h);
      gl.uniform1f(this.u.uDistortion, 0.0);
      gl.uniform1f(this.u.uIpdOffset, 0.0);
      gl.uniform1f(this.u.uEyeSign, 0.0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }
}

/**
 * Distortion-free VR Video Exporter for external VR headsets & players
 * (Meta Quest, PICO, Apple Vision Pro, Skybox VR, YouTube VR, etc.)
 */
export class VRVideoExporter {
  constructor(width = 1920, height = 1080) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = height;
    this.gl = this.canvas.getContext('webgl', {
      alpha: false,
      antialias: true,
      preserveDrawingBuffer: true
    });
    if (!this.gl) {
      throw new Error('書き出し用WebGLの初期化に失敗しました。');
    }
    this._initGL();
  }

  _initGL() {
    const gl = this.gl;
    const vs = `
      attribute vec2 aPos;
      varying vec2 vUv;
      void main() {
        vUv = aPos * 0.5 + 0.5;
        gl_Position = vec4(aPos, 0.0, 1.0);
      }
    `;
    const fs = `
      precision highp float;
      varying vec2 vUv;
      uniform sampler2D uTex;
      uniform float uEyeSign;    // -1.0 left, 1.0 right
      uniform int uExportMode;   // 0 = SBS 3D (flat/standard), 1 = VR180 Equirectangular SBS, 2 = Theater SBS
      uniform float uDepth3d;
      uniform float uVideoAspect;
      uniform float uEyeAspect;

      vec3 samplePseudo3D(vec2 uv) {
        vec2 suv = clamp(uv, 0.001, 0.999);
        if (uDepth3d > 0.005) {
          vec3 c = texture2D(uTex, suv).rgb;
          float luma = dot(c, vec3(0.299, 0.587, 0.114));
          float centerWeight = 1.0 - smoothstep(0.0, 0.85, length(uv - vec2(0.5, 0.55)));
          float depthCue = (luma - 0.42) * 0.75 + (centerWeight - 0.35) * 0.45;
          float shift = -uEyeSign * uDepth3d * depthCue * 0.018;
          suv.x = clamp(suv.x + shift, 0.001, 0.999);
        }
        return texture2D(uTex, suv).rgb;
      }

      void main() {
        vec3 color = vec3(0.0);

        if (uExportMode == 0) {
          // Standard SBS 3D (distortion-free, full frame per eye)
          vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
          color = samplePseudo3D(uv);
        } else if (uExportMode == 1) {
          // VR180 Equirectangular SBS: map eye UV directly to [-90, 90] deg
          vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
          // Center video with black padding if needed to preserve aspect ratio
          float targetAspect = 1.0; // VR180 per-eye is 1:1 square equirectangular
          float scaleY = targetAspect / max(uVideoAspect, 0.5);
          vec2 centered = vec2(uv.x, (uv.y - 0.5) / min(scaleY, 1.0) + 0.5);
          if (centered.y >= 0.0 && centered.y <= 1.0) {
            color = samplePseudo3D(centered);
          }
        } else {
          // Theater SBS (curved virtual screen in dark room)
          vec2 p = vUv * 2.0 - 1.0;
          vec2 pAspect = vec2(p.x * uEyeAspect, p.y);
          vec3 dir = normalize(vec3(pAspect * 0.8, -1.0));
          vec3 origin = vec3(uEyeSign * 0.032, 0.0, 0.0);
          float dist = 2.4;
          float R = dist / 0.45;
          vec2 cylCenter = vec2(0.0, -dist + R);
          vec2 oc = origin.xz - cylCenter;
          float a = dot(dir.xz, dir.xz);
          float b = 2.0 * dot(oc, dir.xz);
          float c = dot(oc, oc) - R * R;
          float disc = b * b - 4.0 * a * c;
          if (disc >= 0.0 && a > 0.0001) {
            float t = (-b + sqrt(disc)) / (2.0 * a);
            if (t > 0.05) {
              vec3 hitPos = origin + dir * t;
              vec2 rel = hitPos.xz - cylCenter;
              float angle = atan(rel.x, -rel.y);
              float screenW = 2.6;
              float screenH = screenW / max(uVideoAspect, 0.5);
              float u = (angle * R) / screenW + 0.5;
              float v = 0.5 - hitPos.y / screenH;
              if (u >= 0.0 && u <= 1.0 && v >= 0.0 && v <= 1.0) {
                color = samplePseudo3D(vec2(u, v));
              }
            }
          }
        }

        gl_FragColor = vec4(color, 1.0);
      }
    `;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(s));
      }
      return s;
    };

    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(prog);
    this.program = prog;
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    this.u = {
      uTex: gl.getUniformLocation(prog, 'uTex'),
      uEyeSign: gl.getUniformLocation(prog, 'uEyeSign'),
      uExportMode: gl.getUniformLocation(prog, 'uExportMode'),
      uDepth3d: gl.getUniformLocation(prog, 'uDepth3d'),
      uVideoAspect: gl.getUniformLocation(prog, 'uVideoAspect'),
      uEyeAspect: gl.getUniformLocation(prog, 'uEyeAspect')
    };
  }

  renderFrame(videoEl, mode = 'sbs_3d', depth3d = 0.45) {
    const gl = this.gl;
    if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0) return;

    gl.useProgram(this.program);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, videoEl);

    const w = this.canvas.width;
    const h = this.canvas.height;
    const halfW = Math.floor(w / 2);
    const modeMap = { sbs_3d: 0, vr180_sbs: 1, theater_sbs: 2 };

    gl.uniform1i(this.u.uTex, 0);
    gl.uniform1i(this.u.uExportMode, modeMap[mode] ?? 0);
    gl.uniform1f(this.u.uDepth3d, depth3d);
    gl.uniform1f(this.u.uVideoAspect, videoEl.videoWidth / videoEl.videoHeight);
    gl.uniform1f(this.u.uEyeAspect, halfW / h);

    // Left Eye
    gl.viewport(0, 0, halfW, h);
    gl.uniform1f(this.u.uEyeSign, -1.0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Right Eye
    gl.viewport(halfW, 0, w - halfW, h);
    gl.uniform1f(this.u.uEyeSign, 1.0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}
