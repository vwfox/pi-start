/**
 * Fake 3D, as on the start page: after "Fake 3D Image Effect with WebGL" by Yuri Artiukh (akella)
 * for Codrops, https://github.com/akella/fake3d — every pixel is read from where its depth shifts it.
 */
const FRAG = `precision mediump float;
uniform vec4 resolution; uniform vec2 mouse; uniform vec2 threshold;
uniform sampler2D image0; uniform sampler2D image1;
vec2 mirrored(vec2 v) { vec2 m = mod(v, 2.); return mix(m, 2. - m, step(1., m)); }
void main() {
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec2 vUv = (uv - .5) * resolution.zw * .96 + .5;
  vUv.y = 1. - vUv.y;
  float d = texture2D(image1, mirrored(vUv)).r - .5;
  gl_FragColor = texture2D(image0, mirrored(vUv + d * mouse / threshold));
}`;

export class Fake3D {
  private readonly gl: WebGLRenderingContext;
  private readonly aspect: number;
  private readonly u: Record<'resolution' | 'mouse' | 'threshold', WebGLUniformLocation | null>;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    img: HTMLImageElement,
    depth: HTMLImageElement,
  ) {
    const gl = canvas.getContext('webgl', { antialias: false, alpha: false });
    if (!gl) throw new Error('no WebGL');
    this.gl = gl;
    this.aspect = img.naturalHeight / img.naturalWidth;
    const p = gl.createProgram()!;
    for (const [type, src] of [
      [gl.VERTEX_SHADER, 'attribute vec2 a; void main() { gl_Position = vec4(a, 0, 1); }'],
      [gl.FRAGMENT_SHADER, FRAG],
    ] as const) {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? 'shader');
      gl.attachShader(p, sh);
    }
    gl.linkProgram(p);
    gl.useProgram(p);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(p, 'a');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    [img, depth].forEach((im, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      for (const [k, v] of [
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
        [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      ])
        gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, im);
      gl.uniform1i(gl.getUniformLocation(p, 'image' + i), i);
    });
    this.u = {
      resolution: gl.getUniformLocation(p, 'resolution'),
      mouse: gl.getUniformLocation(p, 'mouse'),
      threshold: gl.getUniformLocation(p, 'threshold'),
    };
    gl.uniform2f(this.u.threshold, 30, 20);
    this.resize();
  }

  resize(): void {
    const r = Math.min(devicePixelRatio || 1, 1.5);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.canvas.width = Math.round(w * r);
    this.canvas.height = Math.round(h * r);
    const [a1, a2] = h / w < this.aspect ? [1, h / w / this.aspect] : [(w / h) * this.aspect, 1];
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    this.gl.uniform4f(this.u.resolution, this.canvas.width, this.canvas.height, a1, a2);
  }

  draw(x: number, y: number): void {
    this.gl.uniform2f(this.u.mouse, x, y);
    this.gl.drawArrays(this.gl.TRIANGLE_STRIP, 0, 4);
  }

  destroy(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
