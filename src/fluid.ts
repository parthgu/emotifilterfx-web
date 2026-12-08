import './fluid.css'

// The liquid background behind the opening screen: a small fluid simulation
// that runs on the graphics card. Moving the pointer, or dragging a finger,
// pulls the liquid along and lays a ribbon of colour in it, which curls, thins
// out and is gone in a few seconds. A click or a tap leaves a dab. Left alone
// the page is still, and nothing is being drawn.
//
// It is self-contained. It adds its own canvas behind the page, and adds
// nothing at all where WebGL 2 is missing or would run in software. It is off
// while the camera screen is showing, while the tab is hidden, and for anyone
// who has asked for reduced motion.

/** Cells along the short side of the page: the flow, and the finer colour laid over it. */
const FLOW_CELLS = 128
const INK_CELLS = 800
/** The canvas is drawn at no more than this many device pixels per CSS pixel. */
const MAX_PIXEL_RATIO = 1.5
/** Simulation steps per second at most, whatever the display's refresh rate. */
const MAX_RATE = 60
const PRESSURE_STEPS = 18

/** How quickly movement and colour die away, per second. */
const FLOW_FADE = 0.8
const INK_FADE = 0.6
/** How strongly small eddies are kept alive. This is what makes it curl. */
const CURL = 2
/** Fastest the liquid may move, in flow cells per second. */
const MAX_SPEED = 480
/** Seconds after the last touch before the simulation stops; the colour is long gone by then. */
const REST_AFTER = 12

/** Width of the ribbon, as a fraction of the page's short side. */
const BRUSH = 0.034
/** How much of the pointer's speed the liquid under it takes on. */
const PUSH = 0.9
/** How fast the liquid under the pointer takes its colour, per second. A slow pointer fills it; a quick sweep leaves it thin. */
const INK_RATE = 6
/** A move longer than this in one step, as a fraction of the short side, is a jump and not a stroke. */
const JUMP = 0.3
/** Colour and push left by a click or a tap. */
const DAB_INK = 0.9
const DAB_PUSH = 0.5
// The colour is any hue at all, at full strength, picked at random. It is kept
// for this long, in seconds of movement, at least and at most; then another is
// picked, so a long stroke runs through several.
const INK_SECONDS = [0.35, 0.9]
/** How quickly one colour gives way to the next, per second. */
const INK_TURN = 12

// How bright the liquid may get on the dark page, as relative luminance (the
// measure WCAG contrast is worked out from, 0 to 1). This is the limit away
// from text. Behind each piece of text the limit is whatever keeps that text
// readable, worked out from its own colour and size in `measureText`.
const OPEN_LIMIT = 0.5
/** How quickly ink reaches its full colour as it deepens. Higher shows thin ink more. */
const GLOW = 5
/** How strongly folds in the ink catch the light. */
const RELIEF = 2.5
/** On a light page: the most the ink may stain it. */
const LIGHT_TINT = 0.6
/** Contrast to keep between text and the liquid behind it: ordinary text, and large text. */
const CONTRAST = 4.5
const CONTRAST_LARGE = 3
/** How far around text, in CSS pixels, its limit holds, and how far it takes to ease off. */
const TEXT_MARGIN = 6
const TEXT_FEATHER = 60
/** Most separate pieces of text the display shader takes. */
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
   * A soft brush stroke from `from` to `to`, drawing what is under it toward
   * `aim`. The flow is pushed this way, and colour goes on this way too: new
   * colour takes the place of old under the brush, so the colours of a stroke
   * stay apart instead of adding up to white.
   */
  stroke: `
uniform sampler2D source;
uniform vec2 from, to, shape;
uniform vec3 aim;
uniform float width, weight;
void main() {
  vec2 along = (to - from) * shape;
  vec2 at = (uv - from) * shape;
  vec2 off = at - along * clamp(dot(at, along) / max(dot(along, along), 1e-9), 0.0, 1.0);
  vec3 under = texture(source, uv).xyz;
  result = vec4(mix(under, aim, weight * exp(-dot(off, off) / (width * width))), 1.0);
}`,

  /** Turns the colour in the liquid into the picture, holding it back behind text. */
  show: `
uniform sampler2D ink;
uniform vec2 size, inkCell;
// Each piece of text: where it is in CSS pixels (centre, then half its size),
// and the brightness the page behind it must stay under (dark) or over (light).
uniform vec4 boxes[${MAX_BOXES}];
uniform vec4 bounds[${MAX_BOXES / 4}];
uniform float boxCount, light;
uniform vec3 page;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

vec3 encode(vec3 c) {
  return mix(12.92 * c, 1.055 * pow(max(c, 1e-6), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void main() {
  vec3 colour = texture(ink, uv).rgb;
  vec2 at = vec2(uv.x, 1.0 - uv.y) * size;
  // A little noise, so the faint gradients do not show as bands.
  float grain = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  vec3 shown;
  // Ink shows as its own colour, at a strength that rises quickly with its
  // depth and then levels off, so a thin ribbon is seen and a deep pool keeps its colour.
  float depth = max(colour.r, max(colour.g, colour.b));
  vec3 hue = colour / max(depth, 1e-4);
  float strength = 1.0 - exp(-${GLOW.toFixed(2)} * depth);

  if (light > 0.5) {
    // On a light page the ink stains it, like watercolour on paper.
    float tint = ${LIGHT_TINT.toFixed(3)} * strength;
    // Behind text the page may only get so dark; the stain is thinned to suit.
    float least = 0.0;
    for (int i = 0; i < ${MAX_BOXES}; i++) {
      if (float(i) >= boxCount) break;
      float away = length(max(abs(at - boxes[i].xy) - boxes[i].zw, 0.0));
      least = max(least, bounds[i >> 2][i & 3] * (1.0 - smoothstep(0.0, ${TEXT_FEATHER.toFixed(1)}, away)));
    }
    float clean = dot(page, LUMA);
    float stained = dot(page * mix(vec3(1.0), hue, tint), LUMA);
    if (stained < least) tint *= clamp((clean - least) / max(clean - stained, 1e-5), 0.0, 1.0);
    shown = page * mix(vec3(1.0), hue, tint);
    // No noise where there is no ink, so the page there is exactly its own colour.
    grain *= min(1.0, tint * 50.0);
  } else {
    // On a dark page the ink glows. Its depth is treated as a surface lit
    // from the upper left, which gives the folds a little body.
    vec2 slope = vec2(
      dot(texture(ink, uv + vec2(inkCell.x, 0.0)).rgb - texture(ink, uv - vec2(inkCell.x, 0.0)).rgb, vec3(1.0)),
      dot(texture(ink, uv + vec2(0.0, inkCell.y)).rgb - texture(ink, uv - vec2(0.0, inkCell.y)).rgb, vec3(1.0)));
    // (Flat ink meets that light at 0.62.)
    float lit = dot(normalize(vec3(-slope * ${RELIEF.toFixed(2)}, 1.0)), normalize(vec3(-0.5, 0.6, 0.62)));
    vec3 glow = hue * strength * clamp(1.0 + lit - 0.62, 0.6, 1.4);
    // The glow is held under a limit, which is lower behind text. It
    // approaches the limit and cannot pass it, however much ink there is.
    float limit = ${OPEN_LIMIT.toFixed(4)};
    for (int i = 0; i < ${MAX_BOXES}; i++) {
      if (float(i) >= boxCount) break;
      float away = length(max(abs(at - boxes[i].xy) - boxes[i].zw, 0.0));
      float near = 1.0 - smoothstep(0.0, ${TEXT_FEATHER.toFixed(1)}, away);
      limit = min(limit, ${OPEN_LIMIT.toFixed(4)} * pow(max(bounds[i >> 2][i & 3], 1e-4) / ${OPEN_LIMIT.toFixed(4)}, near));
    }
    float brightness = max(dot(glow, LUMA), 1e-6);
    glow *= limit * tanh(min(brightness / limit, 8.0)) / brightness;
    shown = page + min(glow, 1.0);
  }
  result = vec4(encode(shown) + grain, 1.0);
}`,
}

function toLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

function luminance(colour: Colour): number {
  return 0.2126 * colour[0] + 0.7152 * colour[1] + 0.0722 * colour[2]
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

  function stroke(onto: Pair, values: Record<string, Value>): void {
    draw(programs.stroke, onto.write, { source: onto.read, shape, ...values })
    swap(onto)
  }

  return {
    fit,

    /**
     * Drags a brush from one point to another. Points run 0 to 1 across and up
     * the page, and `width` is a fraction of its short side. The liquid under
     * the brush is pulled toward `speed`, given in short sides per second,
     * by `grip`, and toward `colour` by `soak`; both run 0 to 1.
     */
    stir(
      from: number[],
      to: number[],
      width: number,
      speed: number[],
      grip: number,
      colour: number[],
      soak: number,
    ): void {
      const cells = flow.read.width / shape[0]
      const length = Math.hypot(speed[0], speed[1]) * cells
      const held = length > MAX_SPEED ? MAX_SPEED / length : 1
      const aim = [speed[0] * cells * held, speed[1] * cells * held, 0]
      stroke(flow, { from, to, width: width * 1.2, weight: grip, aim })
      stroke(ink, { from, to, width, weight: soak, aim: colour })
    },

    /** Empties the liquid: no colour, no movement. */
    clear(): void {
      for (const target of [flow.read, pressure.read, ink.read]) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.buffer)
        gl.clear(gl.COLOR_BUFFER_BIT)
      }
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

    /** Draws the picture. `boxes` and `bounds` describe the text to hold back behind. */
    show(values: Record<string, Value>): void {
      const inkCell = [1 / ink.read.width, 1 / ink.read.height]
      draw(programs.show, null, { ink: ink.read, inkCell, ...values })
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

  const noMotion = matchMedia('(prefers-reduced-motion: reduce)')

  let width = 1
  let height = 1
  let page: Colour = [0, 0, 0]
  let light = false
  const boxes = new Float32Array(MAX_BOXES * 4)
  const bounds = new Float32Array(MAX_BOXES)
  let boxCount = 0

  /** Any CSS colour as red, green, blue and alpha from 0 to 1, as the browser reads it. */
  const parsed = new Map<string, number[]>()
  function parse(css: string): number[] {
    let colour = parsed.get(css)
    if (!colour) {
      probe!.clearRect(0, 0, 1, 1)
      // A value the browser cannot read leaves this in place.
      probe!.fillStyle = '#000000'
      probe!.fillStyle = css
      probe!.fillRect(0, 0, 1, 1)
      colour = [...probe!.getImageData(0, 0, 1, 1).data].map((channel) => channel / 255)
      parsed.set(css, colour)
    }
    return colour
  }

  /** A CSS colour in linear light. */
  function linear(css: string): Colour {
    const [r, g, b] = parse(css)
    return [toLinear(r), toLinear(g), toLinear(b)]
  }

  function readColours(): void {
    const style = getComputedStyle(document.documentElement)
    const property = (name: string, fallback: string) =>
      linear(style.getPropertyValue(name).trim() || fallback)
    page = property('--page', '#000000')
    light = luminance(page) > 0.3
  }

  /** A hue picked at random, at full strength, in linear light. */
  function anyColour(): Colour {
    const hue = Math.random() * 6
    return [5, 3, 1].map((n) => {
      const k = (n + hue) % 6
      return toLinear(1 - Math.max(0, Math.min(k, 4 - k, 1)))
    }) as Colour
  }

  /**
   * Finds the text on the opening screen and in the top bar, and for each
   * piece works out how bright (on the dark page) or how dark (on the light
   * page) the liquid behind it may get before the text stops being readable.
   * It goes by what is on the page, so the words can change without this
   * needing to know.
   */
  function measureText(): void {
    const paper = luminance(page)
    const found: { rect: DOMRect; bound: number }[] = []
    const hero = document.querySelector('#hero')
    for (const root of hero ? [hero, ...document.querySelectorAll('.nav')] : []) {
      for (const element of root.querySelectorAll('*')) {
        const holdsText = [...element.childNodes].some(
          (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
        )
        const rect = element.getBoundingClientRect()
        if (!holdsText || rect.width === 0 || rect.height === 0) continue
        // Text on a solid background of its own, like a filled button, is not read against the liquid.
        let solid = false
        for (let on: Element | null = element; on && on !== root && !solid; on = on.parentElement) {
          solid = parse(getComputedStyle(on).backgroundColor)[3] > 0.99
        }
        if (solid) continue

        const style = getComputedStyle(element)
        const points = parseFloat(style.fontSize)
        const large = points >= 24 || (points >= 18.66 && Number(style.fontWeight) >= 700)
        const contrast = large ? CONTRAST_LARGE : CONTRAST
        const ink = luminance(linear(style.color)) + 0.05
        // With a little in hand either way. Text the bare page already leaves
        // short of the contrast gets the bare page.
        const bound = light
          ? Math.min(paper, (ink * contrast - 0.05) * 1.03)
          : Math.max(0, (ink / contrast - 0.05) * 0.8)
        found.push({ rect, bound })
      }
    }

    if (found.length === 0) {
      // Nothing this recognises as the opening screen: hold back everywhere.
      found.push({ rect: new DOMRect(0, 0, width, height), bound: light ? paper : 0.01 })
    }
    // Strictest first. More pieces than the shader takes share one box with the strictest of their limits.
    found.sort((a, b) => (light ? b.bound - a.bound : a.bound - b.bound))
    while (found.length > MAX_BOXES) {
      const a = found.pop()!.rect
      const b = found[found.length - 1]
      const left = Math.min(a.left, b.rect.left)
      const top = Math.min(a.top, b.rect.top)
      b.rect = new DOMRect(
        left,
        top,
        Math.max(a.right, b.rect.right) - left,
        Math.max(a.bottom, b.rect.bottom) - top,
      )
    }
    boxCount = found.length
    found.forEach(({ rect, bound }, i) => {
      boxes[i * 4] = rect.left + rect.width / 2
      boxes[i * 4 + 1] = rect.top + rect.height / 2
      boxes[i * 4 + 2] = rect.width / 2 + TEXT_MARGIN
      boxes[i * 4 + 3] = rect.height / 2 + TEXT_MARGIN
      bounds[i] = bound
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
    liquid?.show({ size: [width, height], boxes, bounds, boxCount, page, light: light ? 1 : 0 })
  }

  // ----- What moves the liquid -----

  /**
   * Each mouse, pen or finger: where it is and was at the last step, in CSS
   * pixels, the colour it is laying down, the colour that is turning into,
   * and the seconds of movement left before the next.
   */
  type Pointer = { x: number; y: number; fromX: number; fromY: number; ink: Colour; next: Colour; left: number }
  const pointers = new Map<number, Pointer>()
  /** Clicks and taps since the last step. */
  const dabs: { x: number; y: number }[] = []
  /** When the liquid was last touched, in milliseconds. */
  let touched = 0

  function moved(id: number, x: number, y: number): void {
    const pointer = pointers.get(id)
    if (pointer) {
      pointer.x = x
      pointer.y = y
    } else {
      const ink = anyColour()
      pointers.set(id, { x, y, fromX: x, fromY: y, ink, next: ink, left: 0 })
    }
    wake()
  }

  function pressed(x: number, y: number): void {
    dabs.push({ x, y })
    wake()
  }

  /** One step: whatever touched the liquid since the last one, then the flow itself. */
  function advance(elapsed: number): void {
    if (!liquid) return
    const dt = Math.min(elapsed, 1 / 30)
    const short = Math.min(width, height)
    const place = (x: number, y: number) => [x / width, 1 - y / height]

    for (const pointer of pointers.values()) {
      const dx = pointer.x - pointer.fromX
      const dy = pointer.y - pointer.fromY
      const travelled = Math.hypot(dx, dy) / short
      if (travelled === 0) continue
      if (travelled > JUMP) {
        // The pointer came back from somewhere else, or the page stalled: start again from here.
        pointer.fromX = pointer.x
        pointer.fromY = pointer.y
        continue
      }
      pointer.left -= dt
      if (pointer.left <= 0) {
        pointer.next = anyColour()
        pointer.left = INK_SECONDS[0] + Math.random() * (INK_SECONDS[1] - INK_SECONDS[0])
      }
      const turn = 1 - Math.exp(-INK_TURN * dt)
      pointer.ink = pointer.ink.map((channel, i) => channel + (pointer.next[i] - channel) * turn) as Colour
      liquid.stir(
        place(pointer.fromX, pointer.fromY),
        place(pointer.x, pointer.y),
        BRUSH,
        [(dx / short / elapsed) * PUSH, (-dy / short / elapsed) * PUSH],
        // A long stroke takes hold of its whole path at once; a short one builds up over several steps.
        1 - Math.exp(-travelled / (BRUSH * 0.6)),
        pointer.ink,
        1 - Math.exp(-INK_RATE * dt),
      )
      pointer.fromX = pointer.x
      pointer.fromY = pointer.y
    }

    for (const dab of dabs.splice(0)) {
      const at = place(dab.x, dab.y)
      const angle = Math.random() * Math.PI * 2
      liquid.stir(
        at,
        at,
        BRUSH * 1.5,
        [Math.cos(angle) * DAB_PUSH, Math.sin(angle) * DAB_PUSH],
        1,
        anyColour(),
        DAB_INK,
      )
    }

    liquid.step(dt)
  }

  // ----- Running and stopping -----

  let ready = false
  /** True from a touch until the liquid has had time to settle and clear. */
  let awake = false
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
    if (now - touched > REST_AFTER * 1000) {
      // Nothing left to see: empty it, draw the bare page once and stop.
      awake = false
      liquid?.clear()
      show()
      sync()
      return
    }
    // Text can move, and a window can change screens, without the page
    // changing size, so look again now and then.
    if (frames++ % 30 === 0) layout()
    advance(Math.min(elapsed, 0.1))
    show()
  }

  function wake(): void {
    touched = performance.now()
    if (awake) return
    awake = true
    sync()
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
    window.addEventListener(
      'pointerdown',
      (event) => {
        if (event.pointerType !== 'touch') pressed(event.clientX, event.clientY)
      },
      options,
    )
    document.documentElement.addEventListener(
      'pointerleave',
      (event) => pointers.delete(event.pointerId),
      options,
    )
    window.addEventListener(
      'touchstart',
      (event) => {
        for (const touch of event.changedTouches) {
          moved(-1 - touch.identifier, touch.clientX, touch.clientY)
          pressed(touch.clientX, touch.clientY)
        }
      },
      options,
    )
    window.addEventListener(
      'touchmove',
      (event) => {
        for (const touch of event.changedTouches) {
          moved(-1 - touch.identifier, touch.clientX, touch.clientY)
        }
      },
      options,
    )
    const lifted = (event: TouchEvent) => {
      for (const touch of event.changedTouches) pointers.delete(-1 - touch.identifier)
    }
    window.addEventListener('touchend', lifted, options)
    window.addEventListener('touchcancel', lifted, options)
  }

  /**
   * Shows or hides the canvas, listens or not, and runs or stops the
   * animation, to suit the screen, the tab and the visitor's settings.
   */
  function sync(): void {
    const onOpeningScreen = document.body.dataset.mode !== 'camera'
    const shown = ready && liquid !== null && onOpeningScreen && !noMotion.matches
    if (shown && !canvas.classList.contains('is-on')) {
      // The page may have changed size while this was out of sight.
      layout()
      show()
    }
    canvas.classList.toggle('is-on', shown)

    const attend = shown && !document.hidden
    if (attend && !listening) listen()
    if (!attend && listening) {
      listening.abort()
      listening = null
      pointers.clear()
      dabs.length = 0
    }

    const run = attend && awake
    if (run === running) return
    running = run
    if (run) {
      last = performance.now()
      frame = requestAnimationFrame(tick)
    } else {
      cancelAnimationFrame(frame)
    }
  }

  function begin(): void {
    readColours()
    layout()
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

  // main.ts sets data-mode on <body> as it moves between the opening screen and the camera.
  new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ['data-mode'] })
  document.addEventListener('visibilitychange', sync)
  noMotion.addEventListener('change', sync)
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    readColours()
    if (canvas.classList.contains('is-on')) {
      measureText()
      show()
    }
  })

  canvas.addEventListener('webglcontextlost', (event) => {
    // Asks the browser to give the context back when it can.
    event.preventDefault()
    liquid = null
    awake = false
    sync()
  })
  canvas.addEventListener('webglcontextrestored', () => {
    liquid = createLiquid(canvas, gl)
    if (liquid) begin()
  })
}

setupFluid()
