export class VRHomeBackground {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' });
    this.vrMode = true;
    this.theme = 'cyber'; // 'cyber' | 'stars' | 'black'
    this.orientation = { yaw: 0, pitch: 0 };
    if (this.gl) this._initGL();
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
      precision mediump float;
      varying vec2 vUv;
      uniform float uAspect;
      uniform float uYaw;
      uniform float uPitch;
      uniform int uTheme;
      uniform float uTime;

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      void main() {
        if (uTheme == 2) {
          gl_FragColor = vec4(0.01, 0.015, 0.03, 1.0);
          return;
        }

        vec2 p = vUv * 2.0 - 1.0;
        vec3 ray = normalize(vec3(p.x * uAspect * 0.85, p.y * 0.85, -1.0));

        float cp = cos(uPitch), sp = sin(uPitch);
        float cy = cos(uYaw), sy = sin(uYaw);
        vec3 r1 = vec3(ray.x, ray.y * cp - ray.z * sp, ray.y * sp + ray.z * cp);
        vec3 dir = vec3(r1.x * cy + r1.z * sy, r1.y, -r1.x * sy + r1.z * cy);

        vec3 col = mix(vec3(0.01, 0.02, 0.05), vec3(0.03, 0.06, 0.14), clamp(dir.y * 0.5 + 0.5, 0.0, 1.0));

        // Stars
        vec3 cell = floor(dir * 95.0);
        float h = hash31(cell);
        if (h > 0.992) {
          float tw = 0.7 + 0.3 * sin(uTime * 2.0 + h * 100.0);
          col += vec3(0.7, 0.85, 1.0) * tw * ((h - 0.992) / 0.008);
        }

        // Cyber floor grid
        if (uTheme == 0 && dir.y < -0.03) {
          float t = -1.6 / dir.y;
          if (t > 0.0 && t < 35.0) {
            vec2 fp = dir.xz * t;
            fp.y -= uTime * 0.35;
            vec2 g = abs(fract(fp * 0.65 - 0.5) - 0.5) / 0.035;
            float line = 1.0 - min(min(g.x, g.y), 1.0);
            float fade = exp(-t * 0.09);
            col += vec3(0.08, 0.45, 0.85) * line * fade * 0.55;
          }
        }

        // Horizon glow
        col += vec3(0.05, 0.18, 0.35) * exp(-abs(dir.y) * 5.0) * 0.6;
        gl_FragColor = vec4(col, 1.0);
      }
    `;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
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

    this.u = {
      uAspect: gl.getUniformLocation(prog, 'uAspect'),
      uYaw: gl.getUniformLocation(prog, 'uYaw'),
      uPitch: gl.getUniformLocation(prog, 'uPitch'),
      uTheme: gl.getUniformLocation(prog, 'uTheme'),
      uTime: gl.getUniformLocation(prog, 'uTime')
    };
  }

  render(timeSec) {
    if (!this.gl) return;
    const gl = this.gl;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    if (w === 0 || h === 0) return;

    gl.useProgram(this.program);
    const themeMap = { cyber: 0, stars: 1, black: 2 };
    gl.uniform1f(this.u.uYaw, this.orientation.yaw);
    gl.uniform1f(this.u.uPitch, this.orientation.pitch);
    gl.uniform1i(this.u.uTheme, themeMap[this.theme] ?? 0);
    gl.uniform1f(this.u.uTime, timeSec);

    if (this.vrMode) {
      const hw = Math.floor(w / 2);
      gl.uniform1f(this.u.uAspect, hw / h);
      gl.viewport(0, 0, hw, h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.viewport(hw, 0, w - hw, h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    } else {
      gl.uniform1f(this.u.uAspect, w / h);
      gl.viewport(0, 0, w, h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }
}
