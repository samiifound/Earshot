// The earbuds and their case, drawn from 3D models with WebGL, and only while something moves.
// Each model has two files. One is the right bud, in millimetres; the left one is its mirror image.
// The other is the case: its base, its lid and the fittings inside a clear lid. X is right, Y is away from the viewer, Z is up.
(() => {
  const app = window.BudsApp;
  const { springTo, jumpTo, prefersReducedMotion } = app;
  const DEG = Math.PI / 180;

  // How each finish reflects light: case, inside of the case and its gloss, front of the bud,
  // thin edge, body, ear tip. `glass` is the tint of a lid you can see through.
  const FINISHES = {
    grey: {
      paint: [
        [0.15, 0.152, 0.158],
        [0.006, 0.006, 0.006],
        [0.013, 0.013, 0.013],
        [0.21, 0.213, 0.223],
        [0.36, 0.365, 0.38],
        [0.007, 0.007, 0.007],
        [0.044, 0.044, 0.045],
      ],
    },
    gold: {
      paint: [
        [0.55, 0.49, 0.4],
        [0.36, 0.33, 0.28],
        [0.03, 0.03, 0.03],
        [0.56, 0.5, 0.41],
        [0.8, 0.72, 0.6],
        [0.36, 0.33, 0.285],
        [0.36, 0.335, 0.29],
      ],
    },
    purple: {
      paint: [
        [0.36, 0.32, 0.46],
        [0.108, 0.088, 0.172],
        [0.03, 0.03, 0.03],
        [0.4, 0.345, 0.54],
        [0.6, 0.54, 0.76],
        [0.115, 0.094, 0.182],
        [0.2, 0.165, 0.31],
      ],
      glass: [0.4, 0.29, 0.62],
    },
    green: {
      paint: [
        [0.135, 0.158, 0.155],
        [0.029, 0.036, 0.0352],
        [0.022, 0.022, 0.022],
        [0.175, 0.203, 0.198],
        [0.33, 0.375, 0.368],
        [0.027, 0.0335, 0.0328],
        [0.036, 0.0445, 0.0435],
      ],
      glass: [0.2, 0.27, 0.262],
    },
  };

  const VERTEX = `
    invariant gl_Position; // or some graphics chips leave holes between the two passes of drawParts
    attribute vec3 position, normal;
    attribute vec2 extra; // shade from nearby parts, material
    uniform mat3 turn;
    uniform vec4 place;   // position and size
    uniform vec3 pivot;   // the point of the model that sits at that position
    uniform vec2 view;    // half the view, in millimetres
    uniform float mirror;
    varying vec3 vPos, vNormal, vSpot;
    varying float vShade, vMat;
    const float EYE = 190.0;
    void main() {
      vec3 flip = vec3(mirror, 1.0, 1.0);
      vPos = turn * ((position * 32.767 - pivot) * flip) * place.w;
      vNormal = turn * (normal * flip);
      vShade = extra.x;
      vSpot = position * 32.767;
      vMat = floor(extra.y * 255.0 + 0.5);
      vec3 at = vPos + place.xyz;
      float depth = EYE + at.y;
      gl_Position = vec4(at.x / view.x * EYE, at.z / view.y * EYE, (at.y / 90.0) * depth, depth);
    }`;

  // A black studio with four softboxes, like a product photo, plus one light from below
  // that carries the colour of the current status.
  const FRAGMENT = `
    #extension GL_OES_standard_derivatives : enable
    precision highp float;
    uniform float alpha;
    uniform vec4 status;
    uniform vec2 taps[3];  // ripples on the front: how far they have spread, how bright
    uniform float held;    // how far the line on the front has filled
    uniform vec4 led;      // the light bar on the case
    uniform vec3 paint[8]; // see FINISHES
    uniform vec2 skin;     // plastic instead of metal: how rough the bud and the case are
    uniform vec3 spot;     // the touch area: bottom, top, and where a tap lands
    uniform vec4 glass;    // tint, and how much of the clear lid is showing
    varying vec3 vPos, vNormal, vSpot;
    varying float vShade, vMat;

    float box(vec3 p, vec3 r, vec3 c, vec2 half_, float rough) {
      vec3 n = normalize(-c);
      float down = dot(r, n);
      if (down > -0.02) return 0.0;
      float t = dot(c - p, n) / down;
      vec3 u = normalize(cross(vec3(0.0, 0.02, 1.0), n));
      vec3 q = p + r * t - c;
      vec2 at = abs(vec2(dot(q, u), dot(q, cross(n, u))));
      float soft = 5.0 + rough * rough * t * 3.4;
      vec2 e = smoothstep(half_ + soft, half_ - soft, at);
      vec2 keep = min(vec2(1.0), half_ / soft);
      return e.x * e.y * keep.x * keep.y;
    }

    float studio(vec3 p, vec3 r, float rough) {
      float l = 3.6 * box(p, r, vec3(-75.0, -55.0, 10.0), vec2(12.0, 58.0), rough);
      l += 4.4 * box(p, r, vec3(85.0, -34.0, 18.0), vec2(12.0, 62.0), rough);
      l += 2.7 * smoothstep(0.0, 1.0, r.z) * box(p, r, vec3(0.0, 8.0, 92.0), vec2(95.0, 66.0), rough);
      l += 1.6 * box(p, r, vec3(10.0, 95.0, 34.0), vec2(60.0, 14.0), rough);
      return l + 0.03 + 0.06 * smoothstep(-0.6, 1.0, r.z);
    }

    float wrap(vec3 n, vec3 l) { return max(0.0, dot(n, normalize(l)) * 0.6 + 0.4); }

    vec3 film(vec3 light) {
      light = (light * (2.51 * light + 0.03)) / (light * (2.43 * light + 0.59) + 0.14);
      return pow(clamp(light, 0.0, 1.0), vec3(1.0 / 2.2));
    }

    // Clear plastic: almost nothing face on, darker and more tinted where it is seen edge on.
    vec4 clearPlastic(vec3 n, vec3 v) {
      if (!gl_FrontFacing) n = -n;
      bool within = vMat < 7.5;
      float facing = max(0.0, dot(n, v));
      vec3 r = reflect(-v, n);
      float rim = pow(1.0 - facing, 2.2);
      float body = mix(0.07, 0.6, rim);
      if (vMat > 8.5 && abs(vSpot.z - 0.2) < 0.21) body = 0.7; // the lip
      float fill = wrap(n, vec3(-75.0, -55.0, 10.0)) + wrap(n, vec3(85.0, -34.0, 18.0)) + 0.9 * wrap(n, vec3(0.0, -20.0, 95.0));
      float shine = (0.045 + 0.955 * pow(1.0 - facing, 5.0)) * studio(vPos, r, 0.08);
      vec3 gloss = film(vec3(shine) * mix(glass.rgb, vec3(1.0), 0.6) * (gl_FrontFacing && !within ? 0.42 : 0.12));
      vec3 color = film(glass.rgb * fill * 0.28) * body + gloss;
      return vec4(color, clamp(max(body, max(gloss.r, max(gloss.g, gloss.b))), 0.0, 1.0));
    }

    void main() {
      vec3 n = normalize(vNormal);
      vec3 v = normalize(vec3(0.0, -190.0, 0.0) - vPos);
      if (glass.a > 0.0) {
        gl_FragColor = clearPlastic(n, v) * alpha * glass.a;
        return;
      }
      vec3 base = paint[5];
      vec3 f0 = vec3(0.055);
      float rough = 0.13, matte = 1.0;
      bool metal = vMat > 8.5;
      if (metal && skin.y > 0.0) { base = paint[0]; f0 = vec3(0.034); rough = skin.y; }
      else if (metal) { f0 = paint[0]; rough = 0.52; matte = 0.0; }                                // case
      else if (vMat > 7.5) { base = vec3(0.02); rough = 0.4; }                                    // light bar
      else if (vMat > 6.5) { base = paint[1]; f0 = paint[2]; rough = 0.46; }                // inside of the case
      else if (vMat > 5.5) { f0 = paint[7]; rough = skin.x > 0.0 ? 0.45 : 0.62; base = f0 * 0.12; matte = skin.x > 0.0 ? 1.0 : 0.0; }         // contacts
      else if (vMat > 4.5) { if (skin.x != 0.0) base = vec3(0.006); f0 = vec3(0.01); rough = 0.7; }                                // mesh
      else if (vMat > 3.5) { base = paint[6]; f0 = vec3(0.035); rough = 0.55; }              // silicone
      else if (vMat > 1.5 && vMat < 2.5 && skin.x > 0.0) { base = paint[4]; f0 = vec3(0.05); rough = 0.2; }
      else if (vMat > 1.5 && vMat < 2.5) { f0 = paint[4]; rough = 0.30; matte = 0.0; }       // thin edge
      else if (vMat > 2.5 && skin.x > 0.0) { base = paint[3] * 0.6; f0 = vec3(0.05); rough = 0.3; }
      else if (vMat > 0.5 && skin.x > 0.0) { base = paint[3]; f0 = vec3(0.045); rough = skin.x; }
      else if (vMat > 0.5 && skin.x < 0.0) { f0 = paint[3]; rough = -skin.x; base = f0 * 0.3; }   // polished front
      else if (vMat > 0.5) { f0 = paint[3]; rough = 0.52; matte = 0.0; }                    // satin front and groove
      bool satin = vMat > 0.5 && vMat < 3.5;

      // Widen highlights where the surface curves faster than the pixels can show.
      vec3 dx = dFdx(n), dy = dFdy(n);
      rough = min(1.0, sqrt(rough * rough + min(0.5 * (dot(dx, dx) + dot(dy, dy)), 0.2)));

      float facing = max(0.0, dot(n, v));
      vec3 r = reflect(-v, n);
      vec3 fresnel = f0 + (max(vec3(1.0 - rough), f0) - f0) * pow(1.0 - facing, 5.0);
      float open = clamp(pow(facing + vShade, exp2(-16.0 * rough - 1.0)) - 1.0 + vShade, 0.0, 1.0);

      vec3 light = fresnel * studio(vPos, r, rough) * open;
      float fill = wrap(n, vec3(-75.0, -55.0, 10.0)) + wrap(n, vec3(85.0, -34.0, 18.0)) + 0.9 * wrap(n, vec3(0.0, -20.0, 95.0));
      // White on white has no shape, so pale plastic gets darker where it turns away and underneath.
      float pale = skin.x == 0.0 || f0.g > 0.5 ? 0.0 : matte * smoothstep(0.1, 0.32, base.g);
      float form = mix(0.5, 1.5, smoothstep(0.0, 0.85, facing)) * mix(0.66, 1.15, smoothstep(-0.7, 0.7, n.z));
      light += base * matte * fill * vShade * mix(1.0, form, pale);

      // The satin front spreads each softbox into a wide sheen instead of reflecting its shape.
      if (satin) {
        float sheen = 1.15 * pow(max(0.0, dot(n, normalize(vec3(-0.81, -0.59, 0.11) + v))), 30.0);
        sheen += 1.3 * pow(max(0.0, dot(n, normalize(vec3(0.91, -0.37, 0.19) + v))), 30.0);
        sheen += 0.17 * pow(max(0.0, dot(n, normalize(vec3(0.0, -0.80, 0.60) + v))), 5.0);
        light += f0 * sheen;
      }

      if (metal) {
        float sheen = 1.0 * pow(max(0.0, dot(n, normalize(vec3(-0.81, -0.59, 0.11) + v))), 9.0);
        sheen += 1.15 * pow(max(0.0, dot(n, normalize(vec3(0.91, -0.37, 0.19) + v))), 9.0);
        sheen += 1.35 * pow(max(0.0, dot(n, normalize(vec3(0.0, -0.96, -0.28) + v))), 6.0);
        light += f0 * sheen;
      }

      float below = box(vPos, r, vec3(0.0, -46.0, -78.0), vec2(70.0, 26.0), max(rough, 0.3));
      light += status.rgb * status.a * (metal ? 0.3 : 1.0) * (fresnel * below * 2.2 * open + base * 0.35 * wrap(n, vec3(0.0, -46.0, -78.0)) * vShade);

      // Touch feedback lives on the front only, in signal orange.
      if (satin) {
        float away = length(vSpot.xz - vec2(-0.1, spot.z));
        float touch = 0.0;
        for (int i = 0; i < 3; i++) {
          float ring = (away - taps[i].x) / 1.5;
          touch += taps[i].y * exp(-ring * ring);
        }
        float line = step(2.5, vMat);
        float level = mix(spot.x, spot.y, held);
        float lit = smoothstep(level + 0.35, level - 0.35, vSpot.z) * step(0.001, held);
        vec2 off = vec2(vSpot.x + 0.1, max(0.0, max(vSpot.z - level, spot.x - vSpot.z)));
        float halo = exp(-dot(off, off) / 1.9) * step(0.001, held);
        touch += lit * line * 2.6 + (1.0 - line) * halo * 0.4 + line * (taps[0].y + taps[1].y + taps[2].y) * 1.4;
        light += vec3(1.0, 0.16, 0.045) * touch;
      }

      if (vMat > 7.5 && !metal) light += led.rgb * led.a;

      gl_FragColor = vec4(film(light) * alpha, alpha);
    }`;

  // The models are packed: see unpack.
  const loads = {};
  const loadModel = (name) =>
    (loads[name] ??= fetch(name.startsWith("data:") ? name : name + fresh).then(async (r) => {
      if (!r.ok) throw new Error(`${name} not found`);
      const data = await r.arrayBuffer();
      return new Uint16Array(data, 0, 1)[0] === GZIP ? unpack(data) : data;
    }));

  /*
   * A packed file holds the same parts, but each value is only the step from the one before.
   * The low bytes of a column come first and then the high ones, which gzip makes a lot smaller.
   */
  const GZIP = 0x8b1f;
  async function unpack(data) {
    const plain = new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"));
    const packed = new Uint8Array(await new Response(plain).arrayBuffer());
    const parts = [];
    for (let at = 0; at < packed.length;) {
      const counts = packed.slice(at, at + 8);
      const [vertices, indices] = new Uint32Array(counts.buffer);
      at += 8;
      const read = (columns, count) => {
        const values = new Uint16Array(columns * count);
        for (let column = 0; column < columns; column++) {
          let value = 0;
          for (let i = 0; i < count; i++, at++) {
            value += packed[at] | (packed[at + count] << 8);
            values[i * columns + column] = value;
          }
          at += count;
        }
        return values;
      };
      parts.push(counts, read(8, vertices), read(1, indices));
      if (indices % 2) parts.push(new Uint16Array(1));
    }
    return new Blob(parts).arrayBuffer();
  }

  function setUp(gl, models) {
    gl.getExtension("OES_standard_derivatives");
    const program = gl.createProgram();
    [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ].forEach(([type, source]) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost())
        throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    });
    gl.linkProgram(program);
    gl.useProgram(program);

    // Each part in a file: two counts, then 16 bytes per point, then the triangles.
    const parts = [];
    models.forEach((buffer) => {
      for (let start = 0; start < buffer.byteLength;) {
        const [vertices, indices] = new Uint32Array(buffer, start, 2);
        const points = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, points);
        gl.bufferData(
          gl.ARRAY_BUFFER,
          new Uint8Array(buffer, start + 8, vertices * 16),
          gl.STATIC_DRAW,
        );
        const triangles = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triangles);
        const first = start + 8 + vertices * 16;
        gl.bufferData(
          gl.ELEMENT_ARRAY_BUFFER,
          new Uint16Array(buffer, first, indices),
          gl.STATIC_DRAW,
        );
        parts.push({ points, triangles, indices });
        start = first + Math.ceil((indices * 2) / 4) * 4;
      }
    });
    const layout = [
      ["position", 3, gl.SHORT, 0],
      ["extra", 2, gl.UNSIGNED_BYTE, 6],
      ["normal", 3, gl.SHORT, 8],
    ].map(([name, ...rest]) => [gl.getAttribLocation(program, name), ...rest]);
    layout.forEach(([at]) => gl.enableVertexAttribArray(at));

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.depthFunc(gl.LEQUAL);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const at = {};
    [
      "turn",
      "place",
      "pivot",
      "view",
      "mirror",
      "alpha",
      "status",
      "taps",
      "held",
      "led",
      "paint",
      "skin",
      "spot",
      "glass",
    ].forEach((name) => (at[name] = gl.getUniformLocation(program, name)));

    // Depth first, so faded parts never show their own insides or each other's.
    function drawParts(items) {
      gl.disable(gl.BLEND);
      gl.colorMask(false, false, false, false);
      items.forEach(([part, pose]) => drawPart(part, pose));
      gl.colorMask(true, true, true, true);
      gl.enable(gl.BLEND);
      items.forEach(([part, pose]) => drawPart(part, pose));
    }
    // The far walls first, then the near ones, over whatever is already there.
    function drawGlass(part, pose, tint, amount) {
      gl.uniform4f(at.glass, ...tint, amount);
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      [gl.FRONT, gl.BACK].forEach((hidden) => {
        gl.cullFace(hidden);
        drawPart(part, pose);
      });
      gl.depthMask(true);
      gl.uniform4f(at.glass, 0, 0, 0, 0);
    }
    function drawPart(part, { turn, place, pivot, size = 1, mirror = 1, alpha = 1 }) {
      gl.bindBuffer(gl.ARRAY_BUFFER, part.points);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, part.triangles);
      layout.forEach(([slot, count, type, offset]) =>
        gl.vertexAttribPointer(slot, count, type, true, 16, offset),
      );
      gl.uniformMatrix3fv(at.turn, false, turn);
      gl.uniform4f(at.place, ...place, size);
      gl.uniform3f(at.pivot, ...pivot);
      gl.uniform1f(at.mirror, mirror);
      gl.uniform1f(at.alpha, Math.min(1, alpha));
      gl.frontFace(mirror > 0 ? gl.CCW : gl.CW);
      gl.drawElements(gl.TRIANGLES, part.indices, gl.UNSIGNED_SHORT, 0);
    }
    const [bud, base, lid, fittings] = parts;
    const free = () => {
      parts.forEach(({ points, triangles }) => {
        gl.deleteBuffer(points);
        gl.deleteBuffer(triangles);
      });
      gl.deleteProgram(program);
    };
    return { at, bud, base, lid, fittings, drawParts, drawGlass, free };
  }

  // Turn around the upright axis, then tilt towards the viewer, then lean sideways.
  function rotation(yaw, pitch, lean) {
    const [cy, sy, cp, sp, cl, sl] = [yaw, pitch, lean].flatMap((a) => [Math.cos(a), Math.sin(a)]);
    const m = [
      [cy, -sy, 0],
      [cp * sy, cp * cy, -sp],
      [sp * sy, sp * cy, cp],
    ];
    const row0 = m[0].map((x, i) => cl * x + sl * m[2][i]);
    const row2 = m[0].map((x, i) => -sl * x + cl * m[2][i]);
    const rows = [row0, m[1], row2];
    return [0, 1, 2].flatMap((c) => rows.map((row) => row[c]));
  }

  // 3x3 matrices, column by column
  const multiply = (a, b) =>
    [0, 1, 2].flatMap((c) =>
      [0, 1, 2].map((r) => a[r] * b[c * 3] + a[r + 3] * b[c * 3 + 1] + a[r + 6] * b[c * 3 + 2]),
    );
  const transform = (m, [x, y, z]) => [0, 1, 2].map((r) => m[r] * x + m[r + 3] * y + m[r + 6] * z);
  const mix = (a, b, t) => a + (b - a) * t;
  const mix3 = (a, b, t) => a.map((x, i) => mix(x, b[i], t));
  const ease = (from, to, x) => {
    const t = Math.max(0, Math.min(1, (x - from) / (to - from)));
    return t * t * (3 - 2 * t);
  };

  // The Buds Air 7 come with the app. The others are added when they are needed.
  // tilt: how far from above the case is seen, like in its product photo.
  // dock: how a bud lies in the case. float: where it hangs over the open case, as seen on screen.
  //       dock.left: the same for the left one, if it isn't the mirror image.
  // small: the size of the earpieces next to a whole neckband.
  // single: headphones, which are one piece without a case. Their size next to that of earbuds.
  // lift: what stays in the middle, with the lid closed and open. spot: see the shader.
  const GOLD = [0.9, 0.68, 0.38];
  const MODELS = {
    air7: {
      files: ["buds.bin", "case.bin"],
      finishes: ["grey", "gold", "purple", "green"],
      tilt: 36,
      lid: { hinge: [0, 24.3, 0], open: -92 },
      dock: { place: [12.2, 0, -7.6], swing: 14.5, yaw: 0, pitch: -90 },
      float: { left: [-10.5, -22, 17], right: [12.5, -22, 36] },
      lift: [-3, 15],
      spot: [2.8, 9.2, 6],
      size: 1,
    },
  };

  let count = 0;
  let model = MODELS.air7;
  let finish = "grey";
  const painters = [];

  // A model that didn't come with the app: how to show it, its finishes, and where its files are.
  app.addModel = ({ id, finishes, ...rest }) => {
    MODELS[id] = { ...rest, finishes: Object.keys(finishes) };
    Object.assign(FINISHES, finishes);
  };

  // Every picture of the buds changes together. The finish also tells which model it is.
  app.paintBuds = (name) => {
    if (name === finish) return;
    const next = Object.values(MODELS).find((m) => m.finishes.includes(name));
    if (!next) return;
    const other = next !== model;
    model = next;
    finish = name;
    painters.forEach((paint) => paint(other));
  };

  /*
   * rest: where a bud settles, { x, z, yaw, pitch, lean, size } for the right one.
   *       `left` holds what differs for the left one. Millimetres and degrees.
   * caseScale: pixels per millimetre while the case is in view. Leave it out for buds alone.
   * keepCase: stay with the case after the buds have risen, instead of moving in on them.
   */
  function makeBuds(
    canvas,
    { scale, rest, left = {}, only = null, caseScale = 0, keepCase = false },
  ) {
    const id = `buds${count++}`;
    const gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: true,
      powerPreference: "low-power",
    });
    const buds = {
      left: { sign: -1, home: { ...rest, x: -rest.x, yaw: -rest.yaw, lean: -rest.lean, ...left } },
      right: { sign: 1, home: { ...rest } },
    };
    const now = {
      px: 0, // pointer
      py: 0,
      r: 1, // light from below
      g: 1,
      b: 1,
      glow: 0,
      near: caseScale ? 0 : 1, // 0: looking down at the case, 1: close to the buds
      lid: 0,
      solid: 0, // how much of the case is showing
      ledR: 0.03,
      ledG: 1,
      ledB: 0.05,
      led: 0,
      paint: 1, // from the finish before this one to this one
    };
    const paintOf = ({ paint }) => (paint.length > 7 ? paint : [...paint, GOLD]);
    let from = FINISHES[finish];
    let to = from;
    Object.values(buds).forEach((b) =>
      Object.assign(b, {
        ...b.home,
        alpha: 0,
        rise: caseScale ? 0 : 1,
        spin: 0,
        press: 0,
        held: 0,
        taps: [0, 0, 0, 0, 0, 0],
      }),
    );
    let kit = null;
    let missing = false; // this PC can't draw it
    let waiting = null; // what to show once the models have arrived
    let queued = false;

    function draw() {
      queued = false;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!kit || !w) return;
      // Twice the screen's pixels, so the thin polished edges stay smooth.
      const density = Math.min(4, (window.devicePixelRatio || 1) * 2);
      const seen = canvas.getBoundingClientRect(); // narrow windows shrink the stage
      const pw = Math.round(seen.width * density);
      const ph = Math.round(seen.height * density);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }
      gl.viewport(0, 0, pw, ph);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const { near } = now;
      const { tilt: TILT, lid: LID, dock: DOCK, lift: LIFT, spot } = model;
      const zoom = caseScale ? mix(caseScale * model.size, scale, near) : scale;
      const tilt = TILT * (1 - near);
      const camera = rotation(
        now.px * 9 * (1 - near) * DEG,
        (tilt + now.py * 5 * (1 - near)) * DEG,
        0,
      );
      const lift = mix(LIFT[0], LIFT[1], now.lid) * (1 - near); // keeps the open case in the middle
      const put = (place) => {
        const [x, y, z] = transform(camera, place);
        return [x, y, z - lift];
      };
      gl.uniform2f(kit.at.view, w / 2 / zoom, h / 2 / zoom);
      gl.uniform4f(kit.at.status, now.r, now.g, now.b, now.glow);
      gl.uniform4f(kit.at.led, now.ledR, now.ledG, now.ledB, now.led * 0.75);

      const before = paintOf(from);
      const blend = paintOf(to).flatMap((color, i) => mix3(before[i], color, now.paint));
      gl.uniform3fv(kit.at.paint, blend);
      gl.uniform2fv(kit.at.skin, to.skin ?? [0, 0]);
      gl.uniform3fv(kit.at.spot, spot);
      const clear = mix(from.glass ? 1 : 0, to.glass ? 1 : 0, now.paint);
      let lidPose = null;

      if (kit.base && now.solid > 0.004) {
        gl.uniform2fv(kit.at.taps, [0, 0, 0, 0, 0, 0]);
        gl.uniform1f(kit.at.held, 0);
        const sink = [0, 0, -26 * near];
        const lid = multiply(camera, rotation(0, LID.open * now.lid * DEG, 0));
        lidPose = {
          turn: lid,
          place: put([0, LID.hinge[1], sink[2]]),
          pivot: LID.hinge,
          alpha: now.solid,
        };
        kit.drawParts([
          [kit.base, { turn: camera, place: put(sink), pivot: [0, 0, 0], alpha: now.solid }],
          [clear > 0.004 ? kit.fittings : kit.lid, lidPose],
        ]);
      }

      Object.entries(buds).forEach(([side, b]) => {
        if (b.alpha < 0.004) return;
        if (model.single) {
          if (side !== (only ?? "right")) return;
          gl.uniform2fv(kit.at.taps, b.taps);
          gl.uniform1f(kit.at.held, b.held);
          const yaw = b.spin + now.px * 24 - 40 - 150 * (1 - b.rise); // turns into view
          const pitch = 6 + now.py * 12;
          kit.drawParts([
            [
              kit.bud,
              {
                turn: rotation(yaw * DEG, pitch * DEG, 0),
                place: [only ? b.x : 0, 0, 0],
                pivot: [0, 3, 0],
                size: (b.size * model.single * scale) / zoom,
                mirror: 1,
                alpha: b.alpha,
              },
            ],
          ]);
          return;
        }
        // From lying in the case, up and out, then round to face the viewer.
        const out = ease(0.12, 1, b.rise);
        const other = side === "left" && DOCK.left;
        const dock = other ? other.place : [DOCK.place[0] * b.sign, DOCK.place[1], DOCK.place[2]];
        const [fx, fy, fz] = transform(rotation(0, -TILT * DEG, 0), model.float[side]); // as seen on screen
        const over = [
          mix(dock[0], fx, ease(0.3, 1, b.rise)),
          mix(dock[1], fy, ease(0.3, 1, b.rise)),
          mix(dock[2], fz, ease(0, 0.85, b.rise)),
        ];
        const place = mix3(over, [b.x, 0, b.z], near);
        const turned = b.yaw + b.spin + now.px * 24 + b.press * b.sign * 5;
        const yaw = mix(DOCK.yaw * b.sign, turned, out);
        const pitch = mix(DOCK.pitch, b.pitch + now.py * 12 + b.press * 5 - tilt, out);
        const own = rotation(yaw * DEG, pitch * DEG, b.lean * out * DEG);
        const swing = rotation((other ? other.swing : DOCK.swing * b.sign) * (1 - out) * DEG, 0, 0);
        gl.uniform2fv(kit.at.taps, b.taps);
        gl.uniform1f(kit.at.held, b.held);
        const pose = {
          turn: multiply(camera, multiply(swing, own)),
          place: put(place),
          pivot: [0, 3, 0],
          size: b.size * (1 - b.press * 0.05) * mix(model.small ?? 1, 1, near),
          mirror: b.sign,
          alpha: b.alpha,
        };
        kit.drawParts([[kit.bud, pose]]);
      });

      // Last, because the buds show through it.
      if (lidPose && clear > 0.004) {
        const tint = mix3(from.glass ?? to.glass, to.glass ?? from.glass, now.paint);
        kit.drawGlass(kit.lid, lidPose, tint, clear);
        if (clear < 0.996)
          kit.drawParts([[kit.lid, { ...lidPose, alpha: now.solid * (1 - clear) }]]);
      }
    }

    function redraw() {
      if (queued) return;
      queued = true;
      requestAnimationFrame(draw);
    }

    // Move any set of values with a spring; interrupted moves keep their speed.
    function set(how, name, target, spring) {
      const item = name === "all" ? now : buds[name];
      Object.entries(target).forEach(([key, value]) =>
        how(
          `${id}-${name}-${key}`,
          value,
          (x) => {
            item[key] = x;
            redraw();
          },
          spring,
        ),
      );
    }
    const move = (name, target, spring) => set(springTo, name, target, spring);
    const jump = (name, target) => set(jumpTo, name, target);
    jump("all", { ...now });
    painters.push((other) => {
      if (other) {
        from = to = FINISHES[finish];
        jump("all", { paint: 1 });
        kit?.free();
        kit = null;
        if (gl && !gl.isContextLost()) start();
        return;
      }
      from = {
        paint: paintOf(to).map((color, i) => mix3(paintOf(from)[i], color, now.paint)),
        skin: to.skin,
        glass: now.paint > 0.5 ? to.glass : from.glass,
      };
      to = FINISHES[finish];
      jump("all", { paint: 0 });
      move("all", { paint: 1 }, { k: 60, c: 16 });
    });
    ["left", "right"].forEach((side) => {
      const { x, z, yaw, pitch, lean, size, alpha, rise, spin, press, held } = buds[side];
      jump(side, { x, z, yaw, pitch, lean, size, alpha, rise, spin, press, held });
    });

    function fail() {
      missing = true;
      canvas.classList.add("is-missing"); // the still pictures underneath show instead
    }

    function start() {
      const wanted = model;
      Promise.all(model.files.slice(0, caseScale ? 2 : 1).map(loadModel))
        .then((models) => {
          if (wanted !== model) return; // changed again meanwhile
          kit = setUp(gl, models);
          missing = false;
          canvas.classList.remove("is-missing");
          redraw();
          if (waiting) show(...waiting);
        })
        .catch(fail);
    }
    if (gl) {
      start();
      new ResizeObserver(redraw).observe(canvas);
      canvas.addEventListener("webglcontextlost", (e) => {
        e.preventDefault();
        kit = null;
        fail();
      });
      canvas.addEventListener("webglcontextrestored", start);
    } else fail();

    // The buds turn a little towards the pointer, and can be spun by hand.
    function follow(area) {
      area.addEventListener("pointermove", (e) => {
        if (prefersReducedMotion() || canvas.dataset.drag) return;
        const r = canvas.getBoundingClientRect();
        const reach = area.getBoundingClientRect();
        move(
          "all",
          {
            px: Math.max(-1, Math.min(1, (e.clientX - r.left - r.width / 2) / (reach.width / 2))),
            py: Math.max(-1, Math.min(1, (e.clientY - r.top - r.height / 2) / (reach.height / 2))),
          },
          { k: 90, c: 17 },
        );
      });
      area.addEventListener("pointerleave", () => move("all", { px: 0, py: 0 }, { k: 60, c: 14 }));
    }

    let grab = null;
    canvas.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      canvas.setPointerCapture(e.pointerId);
      canvas.dataset.drag = "1";
      grab = { x: e.clientX, left: buds.left.spin, right: buds.right.spin };
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!grab) return;
      const by = (e.clientX - grab.x) * 0.9;
      ["left", "right"].forEach((side) => move(side, { spin: grab[side] + by }, { k: 420, c: 38 }));
    });
    const drop = () => {
      if (!grab) return;
      grab = null;
      delete canvas.dataset.drag;
      // Settle on the nearest full turn.
      ["left", "right"].forEach((side) =>
        move(side, { spin: Math.round(buds[side].spin / 360) * 360 }, { k: 46, c: 10.5 }),
      );
    };
    canvas.addEventListener("pointerup", drop);
    canvas.addEventListener("pointercancel", drop);

    // present: which buds are there. Missing ones fade back and turn away.
    // docked: which buds are sitting in the open case.
    let shown = "";
    let lastDocked = false;
    let steps = [];
    const then = (ms, fn) => {
      if (prefersReducedMotion() || !ms) fn();
      else steps.push(setTimeout(fn, ms));
    };

    function settle(present) {
      ["left", "right"].forEach((side) => {
        const { sign, home } = buds[side];
        const here = present[side];
        if (only && side !== only) return;
        move(
          side,
          {
            alpha: here ? 1 : 0.2,
            x: home.x,
            size: here ? home.size : home.size * 0.92,
            yaw: here ? home.yaw : home.yaw - sign * 34,
            spin: 0,
          },
          { k: 34, c: 9 },
        );
      });
    }

    function show(on, present, docked = {}) {
      waiting = null;
      if (caseScale && !kit && !missing) {
        waiting = [on, present, docked]; // don't let the opening play unseen
        return;
      }
      const key = JSON.stringify([on, on && present, on && docked]);
      if (key === shown) return;
      const arriving = on && !shown.startsWith("[true");
      const wasDocked = lastDocked;
      shown = key;
      lastDocked = !!(on && (docked.left || docked.right));
      steps.forEach(clearTimeout);
      steps = [];
      if (!caseScale) {
        if (on) {
          if (arriving)
            ["left", "right"].forEach((side) =>
              jump(side, { spin: buds[side].sign * 230, size: 0.7 }),
            );
          settle(present);
        } else
          ["left", "right"].forEach((side) =>
            move(side, { alpha: 0, size: 0.8 }, { k: 60, c: 15 }),
          );
        return;
      }

      const both = (fn) => ["left", "right"].forEach(fn);
      const rise = (side, up) => move(side, { rise: up ? 1 : 0 }, { k: 30, c: 9.5 });
      const lid = (open) =>
        move("all", { lid: open ? 1 : 0, led: open ? 1 : 0 }, { k: 46, c: 11.5 });
      const solid = (yes, spring = { k: 60, c: 15 }) => move("all", { solid: yes ? 1 : 0 }, spring);
      const near = (yes) => move("all", { near: yes ? 1 : 0 }, { k: 24, c: 9 });

      if (!on) {
        if (wasDocked) {
          // The lid was closed over the buds, so close it here too.
          both((side) => rise(side, false));
          then(300, () => lid(false));
          then(1100, () => {
            solid(false);
            both((side) => move(side, { alpha: 0 }, { k: 60, c: 15 }));
          });
        } else {
          solid(false);
          both((side) => move(side, { alpha: 0 }, { k: 60, c: 15 }));
        }
        return;
      }

      const anyDocked = docked.left || docked.right;
      const upright = { alpha: 1, size: 1, spin: 0 };
      let wait = 0;
      if (arriving) {
        jump("all", { near: 0, lid: 0, led: 0, solid: 0 });
        both((side) =>
          jump(side, {
            ...upright,
            alpha: 0,
            rise: 0,
            yaw: buds[side].home.yaw,
            x: buds[side].home.x,
          }),
        );
        solid(true, { k: 120, c: 22 });
        then(180, () => {
          both((side) => jump(side, { alpha: 1 }));
          lid(true);
        });
        wait = 620;
      } else if (anyDocked || keepCase) {
        near(false);
        solid(true);
        lid(true);
        both((side) => move(side, { ...upright, yaw: buds[side].home.yaw }, { k: 34, c: 9 }));
        wait = 420;
      }

      // Buds that are out rise one after the other; docked ones lie back down.
      const stayIn = (side) => docked[side] || ((anyDocked || keepCase) && !present[side]);
      then(wait, () => rise("right", !stayIn("right")));
      then(wait + (wait ? 130 : 0), () => rise("left", !stayIn("left")));
      if (anyDocked || keepCase) return;
      then(arriving ? wait + 850 : wait, () => {
        near(true);
        solid(false, { k: 80, c: 18 });
        settle(present);
      });
    }

    // The light under the buds takes the colour of the current status.
    const LIGHT = { signal: [1, 0.17, 0.05], live: [0.06, 0.8, 0.24], low: [1, 0.05, 0.08] };
    function setStatus(tone) {
      const [r, g, b] = LIGHT[tone] || [now.r, now.g, now.b];
      move("all", { r, g, b, glow: LIGHT[tone] ? 0.8 : 0 }, { k: 24, c: 10 });
    }
    // Green like the real one, red when the case itself is low.
    const setCaseLight = (low) =>
      move("all", low ? { ledR: 1, ledG: 0.08, ledB: 0.1 } : { ledR: 0.03, ledG: 1, ledB: 0.05 }, {
        k: 60,
        c: 15,
      });

    // Act out a gesture on one bud: 2 or 3 taps, or 0 to touch and hold.
    let acting = 0;
    let timers = [];
    function stopActing() {
      acting++;
      timers.forEach(clearTimeout);
      timers = [];
      ["left", "right"].forEach((side) => {
        buds[side].taps.fill(0);
        move(side, { press: 0, held: 0 }, { k: 160, c: 22 });
      });
    }
    const later = (ms, fn) => timers.push(setTimeout(fn, ms));
    const push = (side) => move(side, { press: 1 }, { k: 900, c: 42 });
    const release = (side) => move(side, { press: 0 }, { k: 420, c: 24 });

    function act(side, taps) {
      stopActing();
      if (prefersReducedMotion()) return;
      const mine = acting;
      if (!taps) {
        push(side);
        const began = performance.now();
        jump(side, { held: 0 });
        const fill = (time) => {
          if (mine !== acting) return;
          const p = Math.min(1, (time - began) / 900);
          jump(side, { held: Math.max(0.001, p) });
          if (p < 1) requestAnimationFrame(fill);
        };
        requestAnimationFrame(fill);
        later(1300, () => {
          release(side);
          move(side, { held: 0 }, { k: 70, c: 17 });
        });
        return;
      }
      for (let i = 0; i < taps; i++) {
        later(i * 260, () => {
          push(side);
          const began = performance.now();
          const spread = (time) => {
            if (mine !== acting) return;
            const p = Math.min(1, Math.max(0, time - began) / 700);
            const out = 1 - Math.pow(1 - p, 2.2);
            buds[side].taps[i * 2] = out * 21;
            buds[side].taps[i * 2 + 1] = p < 1 ? 0.75 * Math.pow(1 - p, 1.6) : 0;
            redraw();
            if (p < 1) requestAnimationFrame(spread);
          };
          requestAnimationFrame(spread);
        });
        later(i * 260 + 110, () => release(side));
      }
    }

    return { buds, move, follow, show, setStatus, setCaseLight, act, stopActing };
  }

  app.makeBuds = makeBuds;
})();
