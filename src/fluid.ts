import './fluid.css'

// The liquid background behind the opening screen: a small fluid simulation
// that runs on the graphics card. Moving the pointer, or a finger, drags the
// liquid along and leaves colour in it; two slow invisible stirrers keep it
// moving when nobody is touching it.
//
// It is self-contained. It adds its own canvas behind the page, and adds
// nothing at all where WebGL 2 is missing or would run in software. It stops
// while the camera screen is showing and while the tab is hidden, and holds a
// single still picture for anyone who has asked for reduced motion.

/** Cells along the short side of the page: the flow, and the finer colour laid over it. */
const FLOW_CELLS = 128
const INK_CELLS = 720
/** The canvas is drawn at no more than this many device pixels per CSS pixel. */
const MAX_PIXEL_RATIO = 1.5
/** Simulation steps per second at most, whatever the display's refresh rate. */
const MAX_RATE = 60
const PRESSURE_STEPS = 18

/** How quickly movement and colour die away, per second. */
const FLOW_FADE = 0.5
const INK_FADE = 0.7
/** How strongly small eddies are kept alive. This is what makes it curl. */
const CURL = 5
/** Fastest the liquid may move, in flow cells per second. */
const MAX_SPEED = 420

/** Brush sizes, as a fraction of the page's short side. */
const POINTER_BRUSH = 0.034
const STIRRER_BRUSH = 0.05

// How bright the liquid may get on the dark page, as relative luminance (the
// measure WCAG contrast is worked out from, 0 to 1). Next to text the limit is
// the brightest background that still leaves the secondary text colour and the
// accent colour at 4.5:1 or better; the display shader never goes above it.
const TEXT_LIMIT = 0.01
const OPEN_LIMIT = 0.18
/** How bright ink at full strength glows, before those limits. */
const GLOW = 0.36
/** How strongly folds in the ink catch the light. */
const RELIEF = 6
/** How far from text, in CSS pixels, the limit eases from one to the other. */
const TEXT_MARGIN = 14
const TEXT_FEATHER = 150
/** On a light page: the most colour away from text. Next to text there is none. */
const LIGHT_TINT = 0.5

/** Colours the liquid cycles through, as custom properties from style.css. */
const INKS: [name: string, fallback: string][] = [
  ['--sad', '#64b5ff'],
  ['--wink', '#bf5af2'],
  ['--angry', '#ff453a'],
  ['--surprised', '#ff9f0a'],
  ['--happy', '#ffd60a'],
]
/** How much the colours are deepened before use; 1 leaves them as they are. */
const INK_DEPTH = 1.6
/** Seconds each colour lasts while the pointer is moving. */
const INK_SECONDS = 1.1
/** Most separate areas of text the display shader takes. */
const MAX_BOXES = 8

type Colour = [number, number, number]
type Target = { texture: WebGLTexture; buffer: WebGLFramebuffer; width: number; height: number }
type Pair = { read: Target; write: Target }
type Value = number | number[] | Float32Array | Target
type Program = { handle: WebGLProgram; places: Map<string, WebGLUniformLocation | null> }

const VERTEX = `#version 300 es
layout(location = 0) in vec2 corner;
out vec2 uv;
void main() {
  uv = corner * 0.5 + 0.5;
  gl_Position = vec4(corner, 0.0, 1.0);
}`

// Every pass draws one triangle over the whole target. `cell` is the size of
// one flow cell, and velocities are in flow cells per second.
const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 uv;
out vec4 result;
uniform vec2 cell;
#define LEFT(t) texture(t, uv - vec2(cell.x, 0.0))
#define RIGHT(t) texture(t, uv + vec2(cell.x, 0.0))
#define BELOW(t) texture(t, uv - vec2(0.0, cell.y))
#define ABOVE(t) texture(t, uv + vec2(0.0, cell.y))
`

const SHADERS = {
  /** Carries `source` along with the flow, fading it a little. */
  carry: `
uniform sampler2D flow, source;
uniform float dt, keep;
void main() {
  result = keep * texture(source, uv - dt * texture(flow, uv).xy * cell);
}`,

  /** How much the flow is spinning at each cell. */
  spin: `
uniform sampler2D flow;
void main() {
  result = vec4(0.5 * (RIGHT(flow).y - LEFT(flow).y - ABOVE(flow).x + BELOW(flow).x), 0.0, 0.0, 1.0);
}`,

  /** Pushes the flow around the places where it spins most, so eddies last. */
  curl: `
uniform sampler2D flow, spin;
uniform float dt, strength, limit;
void main() {
  vec2 toward = vec2(abs(RIGHT(spin).x) - abs(LEFT(spin).x), abs(ABOVE(spin).x) - abs(BELOW(spin).x));
  toward /= length(toward) + 1e-4;
  vec2 v = texture(flow, uv).xy + strength * dt * texture(spin, uv).x * vec2(toward.y, -toward.x);
  result = vec4(clamp(v, -limit, limit), 0.0, 1.0);
}`,

  /** How much the flow piles up or thins out at each cell. The edges are walls. */
  spread: `
uniform sampler2D flow;
void main() {
  vec2 here = texture(flow, uv).xy;
  float l = uv.x < cell.x ? -here.x : LEFT(flow).x;
  float r = uv.x > 1.0 - cell.x ? -here.x : RIGHT(flow).x;
  float b = uv.y < cell.y ? -here.y : BELOW(flow).y;
  float a = uv.y > 1.0 - cell.y ? -here.y : ABOVE(flow).y;
  result = vec4(0.5 * (r - l + a - b), 0.0, 0.0, 1.0);
}`,

  /** One round of working out the pressure that would even the flow out. */
  pressure: `
uniform sampler2D pressure, spread;
void main() {
  float around = LEFT(pressure).x + RIGHT(pressure).x + BELOW(pressure).x + ABOVE(pressure).x;
  result = vec4(0.25 * (around - texture(spread, uv).x), 0.0, 0.0, 1.0);
}`,

  /** Lets that pressure push back, which leaves a flow that neither piles up nor thins. */
  relax: `
uniform sampler2D flow, pressure;
void main() {
  vec2 push = 0.5 * vec2(RIGHT(pressure).x - LEFT(pressure).x, ABOVE(pressure).x - BELOW(pressure).x);
  result = vec4(texture(flow, uv).xy - push, 0.0, 1.0);
}`,

  scale: `
uniform sampler2D source;
uniform float by;
void main() {
  result = by * texture(source, uv);
}`,

  /**
   * A soft brush stroke from `from` to `to`, pulling what is under it toward
   * `aim`. With `lift` it only ever raises a value, which is how colour goes
   * on: one colour over another mixes them and never dims either.
   */
  stroke: `
uniform sampler2D source;
uniform vec2 from, to, shape;
uniform vec3 aim;
uniform float width, weight, lift;
void main() {
  vec2 along = (to - from) * shape;
  vec2 at = (uv - from) * shape;
  vec2 off = at - along * clamp(dot(at, along) / max(dot(along, along), 1e-9), 0.0, 1.0);
  vec3 under = texture(source, uv).xyz;
  vec3 change = aim - under;
  change = mix(change, max(change, 0.0), lift);
  result = vec4(under + change * weight * exp(-dot(off, off) / (width * width)), 1.0);
}`,

  /** Turns the colour in the liquid into the picture, keeping it dim behind text. */
  show: `
uniform sampler2D ink;
uniform vec2 size, inkCell;
uniform vec4 boxes[8];
uniform float boxCount, light;
uniform vec3 page;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

// 1 on and beside text, easing to 0 away from it. With no boxes it is 1
// everywhere, so a page whose text could not be found stays dim throughout.
float nearText(vec2 at) {
  if (boxCount < 0.5) return 1.0;
  float near = 0.0;
  for (int i = 0; i < 8; i++) {
    if (float(i) >= boxCount) break;
    float away = length(max(abs(at - boxes[i].xy) - boxes[i].zw, 0.0));
    near = max(near, 1.0 - smoothstep(0.0, ${TEXT_FEATHER.toFixed(1)}, away));
  }
  return near;
}

vec3 encode(vec3 c) {
  return mix(12.92 * c, 1.055 * pow(max(c, 1e-6), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void main() {
  vec3 colour = texture(ink, uv).rgb;
  float near = nearText(vec2(uv.x, 1.0 - uv.y) * size);
  vec3 shown;
  // A little noise, so the faint gradients do not show as bands.
  float grain = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  if (light > 0.5) {
    // On a light page the ink stains it, like watercolour on paper.
    float depth = max(colour.r, max(colour.g, colour.b));
    float tint = ${LIGHT_TINT.toFixed(3)} * (1.0 - exp(-1.6 * depth)) * (1.0 - near);
    shown = page * mix(vec3(1.0), colour / max(depth, 1e-4), tint);
    // No noise where there is no ink, so the page there is exactly its own colour.
    grain *= min(1.0, tint * 50.0);
  } else {
    // On a dark page the ink glows. Its depth is treated as a surface lit
    // from the upper left, which gives the folds a little body.
    vec2 slope = vec2(
      dot(texture(ink, uv + vec2(inkCell.x, 0.0)).rgb - texture(ink, uv - vec2(inkCell.x, 0.0)).rgb, vec3(1.0)),
      dot(texture(ink, uv + vec2(0.0, inkCell.y)).rgb - texture(ink, uv - vec2(0.0, inkCell.y)).rgb, vec3(1.0)));
    float lit = dot(normalize(vec3(-slope * ${RELIEF.toFixed(2)}, 1.0)), normalize(vec3(-0.5, 0.6, 0.62)));
    vec3 glow = clamp(${GLOW.toFixed(3)} * colour * (0.35 + lit), 0.0, 1.0);
    // The glow is held under a limit that drops beside text. It approaches
    // the limit and cannot pass it, however much ink there is.
    float brightness = max(dot(glow, LUMA), 1e-6);
    float limit = ${TEXT_LIMIT.toFixed(4)} * pow(${(OPEN_LIMIT / TEXT_LIMIT).toFixed(4)}, 1.0 - near);
    glow *= limit * tanh(min(brightness / limit, 8.0)) / brightness;
    shown = page + glow;
  }
  result = vec4(encode(shown) + grain, 1.0);
}`,
}

function toLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

/** Reads a colour custom property from style.css, in linear light. */
function cssColour(probe: CanvasRenderingContext2D, name: string, fallback: string): Colour {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  // A value the browser cannot read leaves the fallback in place.
  probe.fillStyle = fallback
  if (value) probe.fillStyle = value
  probe.fillRect(0, 0, 1, 1)
  const [r, g, b] = probe.getImageData(0, 0, 1, 1).data
  return [toLinear(r / 255), toLinear(g / 255), toLinear(b / 255)]
}

/** A small repeatable random number generator, so the still picture is the same each visit. */
function randomFrom(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * The simulation and its picture on one WebGL context. Returns null where the
 * graphics card cannot draw into the kind of texture it needs.
 */
function createLiquid(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) {
    return null
  }

  function compile(type: number, source: string): WebGLShader {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    return shader
  }

  const vertex = compile(gl.VERTEX_SHADER, VERTEX)
  const programs = {} as Record<keyof typeof SHADERS, Program>
  for (const name of Object.keys(SHADERS) as (keyof typeof SHADERS)[]) {
    const handle = gl.createProgram()!
    gl.attachShader(handle, vertex)
    gl.attachShader(handle, compile(gl.FRAGMENT_SHADER, HEAD + SHADERS[name]))
    gl.linkProgram(handle)
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
      if (!gl.isContextLost()) console.warn(`Liquid background: ${name}`, gl.getProgramInfoLog(handle))
      return null
    }
    programs[name] = { handle, places: new Map() }
  }

  gl.bindVertexArray(gl.createVertexArray())
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  gl.disable(gl.BLEND)
  gl.disable(gl.DEPTH_TEST)

  function createTarget(width: number, height: number): Target {
    const texture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    const buffer = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    gl.clearColor(0, 0, 0, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    return { texture, buffer, width, height }
  }

  function discard(target: Target): void {
    gl.deleteTexture(target.texture)
    gl.deleteFramebuffer(target.buffer)
  }

  // The size of one flow cell, set by `fit`.
  let cell = [1, 1]

  /** Draws one pass into `target`, or onto the canvas when it is null. */
  function draw(program: Program, target: Target | null, values: Record<string, Value>): void {
    gl.useProgram(program.handle)
    let unit = 0
    const place = (name: string) => {
      if (!program.places.has(name)) {
        program.places.set(name, gl.getUniformLocation(program.handle, name))
      }
      return program.places.get(name) ?? null
    }
    gl.uniform2f(place('cell'), cell[0], cell[1])
    for (const name in values) {
      const value = values[name]
      if (typeof value === 'number') gl.uniform1f(place(name), value)
      else if (value instanceof Float32Array) gl.uniform4fv(place(name), value)
      else if ('texture' in value) {
        gl.activeTexture(gl.TEXTURE0 + unit)
        gl.bindTexture(gl.TEXTURE_2D, value.texture)
        gl.uniform1i(place(name), unit++)
      } else if (value.length === 2) gl.uniform2f(place(name), value[0], value[1])
      else gl.uniform3f(place(name), value[0], value[1], value[2])
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.buffer : null)
    gl.viewport(0, 0, target ? target.width : canvas.width, target ? target.height : canvas.height)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  // A first target tells whether this graphics card can draw into one at all.
  const first = createTarget(4, 4)
  const drawable = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
  discard(first)
  if (!drawable) return null

  let flow!: Pair
  let ink!: Pair
  let pressure!: Pair
  let spin!: Target
  let spread!: Target
  // Stretches the page so that brush sizes are fractions of its short side.
  let shape = [1, 1]

  function pair(width: number, height: number, from?: Pair): Pair {
    const next = { read: createTarget(width, height), write: createTarget(width, height) }
    if (from) {
      // The page changed shape: keep the liquid, stretched to fit.
      draw(programs.scale, next.read, { source: from.read, by: 1 })
      discard(from.read)
      discard(from.write)
    }
    return next
  }

  /** Sizes the simulation for a page of `width` by `height` CSS pixels. */
  function fit(width: number, height: number, pixelRatio: number): void {
    const short = Math.max(1, Math.min(width, height))
    const grid = (cells: number) => ({
      w: Math.max(2, Math.round((cells * width) / short)),
      h: Math.max(2, Math.round((cells * height) / short)),
    })
    const flowSize = grid(FLOW_CELLS)
    // No finer than the canvas itself, which is all a small screen can show.
    const inkSize = grid(Math.min(INK_CELLS, Math.round(short * pixelRatio)))

    shape = [width / short, height / short]
    if (!flow || flow.read.width !== flowSize.w || flow.read.height !== flowSize.h) {
      flow = pair(flowSize.w, flowSize.h, flow)
      pressure = pair(flowSize.w, flowSize.h, pressure)
      if (spin) discard(spin)
      if (spread) discard(spread)
      spin = createTarget(flowSize.w, flowSize.h)
      spread = createTarget(flowSize.w, flowSize.h)
    }
    cell = [1 / flowSize.w, 1 / flowSize.h]
    if (!ink || ink.read.width !== inkSize.w || ink.read.height !== inkSize.h) {
      ink = pair(inkSize.w, inkSize.h, ink)
    }
  }

  function swap(of: Pair): void {
    const read = of.read
    of.read = of.write
    of.write = read
  }

  function stroke(
    onto: Pair,
    from: number[],
    to: number[],
    width: number,
    weight: number,
    aim: number[],
    lift: number,
  ): void {
    draw(programs.stroke, onto.write, { source: onto.read, from, to, shape, aim, width, weight, lift })
    swap(onto)
  }

  return {
    fit,

    /**
     * Drags a brush from one point to another. Points run 0 to 1 across and up
     * the page. The liquid under it is pulled toward `speed`, given in page
     * short sides per second, and toward `colour`.
     */
    stir(
      from: number[],
      to: number[],
      width: number,
      weight: number,
      speed: number[],
      colour: number[],
    ): void {
      const cells = flow.read.width / shape[0]
      const length = Math.hypot(speed[0], speed[1]) * cells
      const held = length > MAX_SPEED ? MAX_SPEED / length : 1
      const aim = [speed[0] * cells * held, speed[1] * cells * held, 0]
      stroke(flow, from, to, width * 1.25, weight, aim, 0)
      stroke(ink, from, to, width, weight, colour, 1)
    },

    /** Moves the liquid on by `dt` seconds. */
    step(dt: number): void {
      draw(programs.spin, spin, { flow: flow.read })
      draw(programs.curl, flow.write, { flow: flow.read, spin, dt, strength: CURL, limit: MAX_SPEED })
      swap(flow)

      draw(programs.spread, spread, { flow: flow.read })
      // Starting from most of the last answer gets closer in the same number of rounds.
      draw(programs.scale, pressure.write, { source: pressure.read, by: 0.8 })
      swap(pressure)
      for (let i = 0; i < PRESSURE_STEPS; i++) {
        draw(programs.pressure, pressure.write, { pressure: pressure.read, spread })
        swap(pressure)
      }
      draw(programs.relax, flow.write, { flow: flow.read, pressure: pressure.read })
      swap(flow)

      // The flow carries itself along, and the ink with it.
      const carried = { flow: flow.read, dt }
      draw(programs.carry, flow.write, { ...carried, source: flow.read, keep: Math.exp(-dt * FLOW_FADE) })
      swap(flow)
      draw(programs.carry, ink.write, { ...carried, source: ink.read, keep: Math.exp(-dt * INK_FADE) })
      swap(ink)
    },

    /** Draws the picture. `boxes` are the areas of text, in CSS pixels. */
    show(size: number[], boxes: Float32Array, boxCount: number, page: Colour, light: boolean): void {
      const inkCell = [1 / ink.read.width, 1 / ink.read.height]
      draw(programs.show, null, { ink: ink.read, inkCell, size, boxes, boxCount, page, light: light ? 1 : 0 })
    },
  }
}

function setupFluid(): void {
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!probe) return

  const canvas = document.createElement('canvas')
  canvas.className = 'fluid'
  canvas.setAttribute('aria-hidden', 'true')
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    // A background is not worth waking a second graphics card for, and not
    // worth drawing at all if the browser would have to do it in software.
    powerPreference: 'low-power',
    failIfMajorPerformanceCaveat: true,
  })
  if (!gl) return
  let liquid = createLiquid(canvas, gl)
  if (!liquid) return

  const stillOnly = matchMedia('(prefers-reduced-motion: reduce)')

  let width = 1
  let height = 1
  let page: Colour = [0, 0, 0]
  let light = false
  let inks: Colour[] = []
  const boxes = new Float32Array(MAX_BOXES * 4)
  let boxCount = 0

  function readColours(): void {
    page = cssColour(probe!, '--page', '#000000')
    light = 0.2126 * page[0] + 0.7152 * page[1] + 0.0722 * page[2] > 0.3
    inks = INKS.map(([name, fallback]) => {
      // Deepened, because a pale colour turned down for the dark page goes grey.
      const deep = cssColour(probe!, name, fallback).map((channel) => channel ** INK_DEPTH)
      const top = Math.max(...deep, 1e-4)
      return deep.map((channel) => channel / top) as Colour
    })
  }

  /** The colour `turns` of the way round the list, blending from each into the next. */
  function inkAt(turns: number, strength: number): Colour {
    const at = (((turns % 1) + 1) % 1) * inks.length
    const a = inks[Math.floor(at) % inks.length]
    const b = inks[(Math.floor(at) + 1) % inks.length]
    // Holds each colour, then crosses to the next over the last third.
    const mix = Math.min(1, Math.max(0, (at % 1) * 3 - 2))
    return [0, 1, 2].map((i) => (a[i] + (b[i] - a[i]) * mix) * strength) as Colour
  }

  /**
   * Finds the text to keep the liquid dim behind. Whatever the opening screen
   * and the top bar hold is taken as text, one box for each child, so the
   * words can change without this needing to know. If the opening screen
   * cannot be found, no boxes are given and the liquid is dim everywhere.
   */
  function measureText(): void {
    const measure = (within: string) =>
      [...document.querySelectorAll(`${within} > *`)]
        .map((child) => child.getBoundingClientRect())
        .filter((rect) => rect.width > 0 && rect.height > 0)
    const copy = measure('#hero')
    const rects = copy.length > 0 ? [...copy, ...measure('.nav')] : []
    if (rects.length > MAX_BOXES) {
      // More than the shader takes: one box around them all.
      const left = Math.min(...rects.map((rect) => rect.left))
      const top = Math.min(...rects.map((rect) => rect.top))
      const right = Math.max(...rects.map((rect) => rect.right))
      const bottom = Math.max(...rects.map((rect) => rect.bottom))
      rects.splice(0, rects.length, new DOMRect(left, top, right - left, bottom - top))
    }
    boxCount = rects.length
    rects.forEach((rect, i) => {
      boxes[i * 4] = rect.left + rect.width / 2
      boxes[i * 4 + 1] = rect.top + rect.height / 2
      boxes[i * 4 + 2] = rect.width / 2 + TEXT_MARGIN
      boxes[i * 4 + 3] = rect.height / 2 + TEXT_MARGIN
    })
  }

  /** Matches the canvas and the simulation to the size of the page. */
  function layout(): void {
    if (!liquid) return
    width = Math.max(1, canvas.clientWidth)
    height = Math.max(1, canvas.clientHeight)
    const pixelRatio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO)
    const w = Math.round(width * pixelRatio)
    const h = Math.round(height * pixelRatio)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    liquid.fit(width, height, pixelRatio)
    measureText()
  }

  function show(): void {
    liquid?.show([width, height], boxes, boxCount, page, light)
  }

  // ----- What moves the liquid -----

  /** Where each mouse, pen or finger is and was at the last step, in CSS pixels. */
  const pointers = new Map<number, { x: number; y: number; fromX: number; fromY: number }>()

  function moved(id: number, x: number, y: number): void {
    const pointer = pointers.get(id)
    if (pointer) {
      pointer.x = x
      pointer.y = y
    } else {
      pointers.set(id, { x, y, fromX: x, fromY: y })
    }
  }

  /** Seconds of simulation so far. The stirrers and the colours run on it. */
  let clock = 0
  /** Seconds of pointer movement so far, which is what turns the colour. Starts on any colour. */
  let stirred = Math.random() * INK_SECONDS * INKS.length

  // The two stirrers wander on slow loops that never quite repeat. Each takes
  // its colour from a different place in the list and moves on through it.
  const stirrers = [
    { rate: 0.5, phase: 0.4, turns: 0.05 },
    { rate: 0.38, phase: 3.3, turns: 0.45 },
  ]

  function stirrerAt(stirrer: (typeof stirrers)[number], time: number): number[] {
    const t = time * stirrer.rate + stirrer.phase
    return [
      0.5 + 0.34 * Math.sin(t) + 0.1 * Math.sin(2.3 * t + stirrer.phase),
      0.5 + 0.3 * Math.cos(0.83 * t) + 0.12 * Math.sin(1.9 * t + 1),
    ]
  }

  /** One step: whatever stirred the liquid since the last one, then the flow itself. */
  function advance(elapsed: number): void {
    if (!liquid) return
    const dt = Math.min(elapsed, 1 / 30)
    const short = Math.min(width, height)

    for (const pointer of pointers.values()) {
      const dx = pointer.x - pointer.fromX
      const dy = pointer.y - pointer.fromY
      const travelled = Math.hypot(dx, dy) / short
      if (travelled === 0) continue
      const from = [pointer.fromX / width, 1 - pointer.fromY / height]
      const to = [pointer.x / width, 1 - pointer.y / height]
      const speed = travelled / elapsed
      stirred += dt
      liquid.stir(
        from,
        to,
        POINTER_BRUSH,
        // A long stroke covers its path once; a short one builds up over several steps.
        1 - Math.exp(-travelled / (POINTER_BRUSH * 0.6)),
        [dx / short / elapsed, -dy / short / elapsed],
        // Slow movement leaves a thin trail, a quick sweep a rich one.
        inkAt(stirred / (INK_SECONDS * inks.length), Math.min(1.6, 0.25 + speed * 0.9)),
      )
      pointer.fromX = pointer.x
      pointer.fromY = pointer.y
    }

    for (const stirrer of stirrers) {
      const from = stirrerAt(stirrer, clock)
      const to = stirrerAt(stirrer, clock + dt)
      liquid.stir(
        from,
        to,
        STIRRER_BRUSH,
        1 - Math.exp(-dt * 3),
        [((to[0] - from[0]) * width) / short / dt, ((to[1] - from[1]) * height) / short / dt].map(
          (v) => v * 1.5,
        ),
        inkAt(stirrer.turns + clock / 70, 0.6),
      )
    }

    clock += dt
    liquid.step(dt)
  }

  /** Fills the empty liquid with a few sweeps and lets them develop, out of sight. */
  function prepare(): void {
    if (!liquid) return
    const random = randomFrom(20260712)
    clock = 0
    for (let i = 0; i < 3; i++) {
      const angle = random() * Math.PI * 2
      const from = [0.12 + 0.76 * random(), 0.15 + 0.7 * random()]
      const reach = 0.1 + 0.12 * random()
      const to = [from[0] + Math.cos(angle) * reach, from[1] + Math.sin(angle) * reach]
      const speed = 0.5 + 0.5 * random()
      liquid.stir(
        from,
        to,
        POINTER_BRUSH * 1.3,
        1,
        [Math.cos(angle) * speed, Math.sin(angle) * speed],
        inkAt(i / 3 + 0.1 * random(), 0.5),
      )
    }
    for (let i = 0; i < 90; i++) advance(1 / 60)
  }

  // ----- Running and stopping -----

  let ready = false
  let running = false
  let frame = 0
  let last = 0
  let frames = 0
  let listening: AbortController | null = null

  function tick(now: number): void {
    frame = requestAnimationFrame(tick)
    const elapsed = (now - last) / 1000
    // On a display faster than MAX_RATE, sit out the frames in between.
    if (elapsed < 0.75 / MAX_RATE) return
    last = now
    // Text can move, and a window can change screens, without the page
    // changing size, so look again now and then.
    if (frames++ % 30 === 0) layout()
    advance(Math.min(elapsed, 0.1))
    show()
  }

  function listen(): void {
    listening = new AbortController()
    const options = { passive: true, signal: listening.signal }
    // Touches are read from touch events: the browser stops sending pointer
    // events for a finger as soon as it decides the finger is scrolling.
    window.addEventListener(
      'pointermove',
      (event) => {
        if (event.pointerType !== 'touch') moved(event.pointerId, event.clientX, event.clientY)
      },
      options,
    )
    document.documentElement.addEventListener(
      'pointerleave',
      (event) => pointers.delete(event.pointerId),
      options,
    )
    const touched = (event: TouchEvent) => {
      for (const touch of event.changedTouches) {
        moved(-1 - touch.identifier, touch.clientX, touch.clientY)
      }
    }
    const lifted = (event: TouchEvent) => {
      for (const touch of event.changedTouches) pointers.delete(-1 - touch.identifier)
    }
    window.addEventListener('touchstart', touched, options)
    window.addEventListener('touchmove', touched, options)
    window.addEventListener('touchend', lifted, options)
    window.addEventListener('touchcancel', lifted, options)
  }

  /** Starts or stops the animation to suit the screen, the tab and the visitor's settings. */
  function sync(): void {
    const onOpeningScreen = document.body.dataset.mode !== 'camera'
    const visible = ready && liquid !== null && onOpeningScreen
    const run = visible && !document.hidden && !stillOnly.matches
    if (visible && !canvas.classList.contains('is-on')) {
      // The page may have changed size while this was out of sight.
      layout()
      show()
    }
    canvas.classList.toggle('is-on', visible)
    if (run === running) return
    running = run
    if (run) {
      last = performance.now()
      frame = requestAnimationFrame(tick)
      listen()
    } else {
      cancelAnimationFrame(frame)
      listening?.abort()
      pointers.clear()
    }
  }

  function begin(): void {
    readColours()
    layout()
    prepare()
    ready = true
    sync()
  }

  document.body.prepend(canvas)
  begin()

  new ResizeObserver(() => {
    if (!canvas.classList.contains('is-on')) return
    layout()
    // Resizing a canvas clears it, so draw before the browser paints.
    show()
  }).observe(canvas)
  // The still picture has no next frame to catch up in, so it follows the text as it moves.
  const textMoved = new ResizeObserver(() => {
    measureText()
    if (!running && canvas.classList.contains('is-on')) show()
  })
  for (const child of document.querySelectorAll('#hero > *')) textMoved.observe(child)

  // main.ts sets data-mode on <body> as it moves between the opening screen and the camera.
  new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ['data-mode'] })
  document.addEventListener('visibilitychange', sync)
  stillOnly.addEventListener('change', sync)
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    readColours()
    if (!running && canvas.classList.contains('is-on')) show()
  })

  canvas.addEventListener('webglcontextlost', (event) => {
    // Asks the browser to give the context back when it can.
    event.preventDefault()
    liquid = null
    sync()
  })
  canvas.addEventListener('webglcontextrestored', () => {
    liquid = createLiquid(canvas, gl)
    if (liquid) begin()
  })
}

setupFluid()
