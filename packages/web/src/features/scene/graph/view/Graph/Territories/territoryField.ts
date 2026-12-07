import {
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  DynamicDrawUsage,
  FloatType,
  HalfFloatType,
  Mesh,
  NearestFilter,
  NoBlending,
  NormalBlending,
  OrthographicCamera,
  PlaneGeometry,
  Points,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  WebGLRenderTarget,
  type Camera,
  type Matrix4,
  type Texture,
  type WebGLRenderer,
} from "three";

import { TERRITORY_MARK, TERRITORY_MIN_SEED_OPACITY } from "./territoryLook";
import {
  DISPLAY_FRAGMENT_SHADER,
  DISPLAY_VERTEX_SHADER,
  FULLSCREEN_VERTEX_SHADER,
  JFA_FRAGMENT_SHADER,
  SEED_FRAGMENT_SHADER,
  SEED_VERTEX_SHADER,
  territoryThemeUniforms,
} from "./territoryShaders";

/**
 * Off-screen margin the field covers on every side, as a share of the screen,
 * so a node just outside the view still casts its territory into it.
 */
export const TERRITORY_FIELD_GUARD = 0.12;

/** The field runs at half the canvas resolution; the display pass restores full-resolution edges. */
const FIELD_SCALE = 0.5;
const FIELD_MAX_SIDE = 1024;

/**
 * Group indices ride in a half-float channel, exact up to 2048. Groups come
 * largest first, so past this only the smallest groups go without a territory.
 */
export const TERRITORY_MAX_GROUPS = 2048;

/** Draw order among transparent objects: before the edges (-1), so they draw over it. */
const DISPLAY_RENDER_ORDER = -100;

export interface TerritoryFieldSize {
  width: number;
  height: number;
}

/** The distance field's size for a canvas of `cssWidth x cssHeight` CSS pixels. */
export const territoryFieldSize = (cssWidth: number, cssHeight: number): TerritoryFieldSize => {
  let width = Math.max(0, cssWidth) * FIELD_SCALE * (1 + TERRITORY_FIELD_GUARD);
  let height = Math.max(0, cssHeight) * FIELD_SCALE * (1 + TERRITORY_FIELD_GUARD);
  const longest = Math.max(width, height);
  if (longest > FIELD_MAX_SIDE) {
    width *= FIELD_MAX_SIDE / longest;
    height *= FIELD_MAX_SIDE / longest;
  }
  return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
};

const nextPowerOfTwo = (value: number): number => 2 ** Math.ceil(Math.log2(Math.max(1, value)));

/**
 * Jump sizes for the flood, largest first. The first jump only has to cover
 * the widest projected reach (nothing beyond a reach is drawn), so the pass
 * count follows log2(reach), not log2(screen). One extra 1-texel pass at the
 * end ("JFA+1") mops up the flood's rare misses.
 */
export const territoryJfaSteps = (fieldWidth: number, fieldHeight: number, maxReachPx: number): number[] => {
  const ceiling = Math.max(1, nextPowerOfTwo(Math.max(fieldWidth, fieldHeight)) / 2);
  const reach = Number.isFinite(maxReachPx) && maxReachPx > 1 ? maxReachPx : 1;
  const start = Math.min(ceiling, nextPowerOfTwo(reach));
  const steps: number[] = [];
  for (let step = start; step >= 1; step /= 2) steps.push(step);
  steps.push(1);
  return steps;
};

export interface TerritoryFrameInput {
  /** The node pool's position texture (x, y, z, opacity per slot). */
  positions: Texture;
  /** The pool texture's side length. */
  poolSize: number;
  /** The node mesh's world matrix (pool positions are in its space). */
  modelMatrix: Matrix4;
  /** Territory reach in world units. */
  radius: number;
  /** Widest reach any node gets, in field pixels. */
  maxReachPx: number;
  steps: readonly number[];
}

export interface TerritoryDisplayInput {
  /** Hovered region index, or -1. */
  hoverGroup: number;
  /** Hovered family index (a whole family lights up), or -1. */
  hoverFamily: number;
  /** The regions marked in the palette light up (a legend row points at them). */
  hoverMarked: boolean;
  /** A nested Grouping: two weights of boundary, between families and inside one. */
  nested: boolean;
  /** 0 to 1: how far the hover highlight has faded in. */
  hoverMix: number;
  /** Line width in device pixels. */
  lineWidthPx: number;
  /** 0 to 1: the whole layer's fade-in. */
  opacity: number;
}

const makeTarget = () =>
  new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    format: RGBAFormat,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
    wrapS: ClampToEdgeWrapping,
    wrapT: ClampToEdgeWrapping,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  });

const makePalette = (size: number, data?: Float32Array): DataTexture => {
  const texture = new DataTexture(data ?? new Float32Array(size * size * 4), size, size, RGBAFormat, FloatType);
  texture.minFilter = NearestFilter;
  texture.magFilter = NearestFilter;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
};

/** One seed per pool slot: its slot index and its group (-1 for none), the position attribute the seed pass draws. */
const makeSeedAttribute = (capacity: number): BufferAttribute => {
  const seeds = new Float32Array(capacity * 3);
  for (let slot = 0; slot < capacity; slot += 1) {
    seeds[slot * 3] = slot;
    seeds[slot * 3 + 1] = -1;
  }
  const attribute = new BufferAttribute(seeds, 3);
  attribute.setUsage(DynamicDrawUsage);
  return attribute;
};

/**
 * The GPU side of territories: a seed splat, a jump flood between two
 * half-float render targets, and a display quad for the main scene. Owns every
 * GPU object it creates; `dispose()` releases them all. Building one needs no
 * GL context (three allocates lazily on first render).
 */
export class TerritoryField {
  /** Mount this in the main scene; it draws the territories behind the graph. */
  readonly displayMesh: Mesh<PlaneGeometry, ShaderMaterial>;
  /** Group per node-pool slot (-1 = no territory), shared with the CPU hover pick. */
  slotGroups: Float32Array;
  /**
   * 1 for a slot whose node a fold hides behind its hub: it seeds its Group's territory although
   * it is not drawn (`seedsTerritory`), so a folded Group keeps its full territory. Replaced with
   * `slotGroups` when the pool grows.
   */
  slotKeeps: Uint8Array;
  fieldSize: TerritoryFieldSize = { width: 1, height: 1 };

  private seedAttribute: BufferAttribute;
  private readonly seedGeometry: BufferGeometry;
  private readonly seedMaterial: ShaderMaterial;
  private readonly seedPoints: Points<BufferGeometry, ShaderMaterial>;
  private readonly seedScene = new Scene();
  private readonly quadGeometry = new PlaneGeometry(2, 2);
  private readonly jfaMaterial: ShaderMaterial;
  private readonly jfaScene = new Scene();
  private readonly quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly targets: [WebGLRenderTarget, WebGLRenderTarget] = [makeTarget(), makeTarget()];
  private palette: DataTexture = makePalette(1);
  private slotCount = 0;
  private readonly clearColor = new Color();

  constructor(capacity: number) {
    this.slotGroups = new Float32Array(capacity).fill(-1);
    this.slotKeeps = new Uint8Array(capacity);
    this.seedAttribute = makeSeedAttribute(capacity);
    this.seedGeometry = new BufferGeometry();
    this.seedGeometry.setAttribute("position", this.seedAttribute);
    this.seedGeometry.setDrawRange(0, 0);

    this.seedMaterial = new ShaderMaterial({
      vertexShader: SEED_VERTEX_SHADER,
      fragmentShader: SEED_FRAGMENT_SHADER,
      uniforms: {
        uPositions: { value: null },
        uPoolSize: { value: 1 },
        uRadius: { value: 1 },
        uPxPerNdc: { value: 1 },
        uGuardScale: { value: 1 / (1 + TERRITORY_FIELD_GUARD) },
        uMaxReachPx: { value: 1 },
        uMinOpacity: { value: TERRITORY_MIN_SEED_OPACITY },
        uFieldSize: { value: [1, 1] },
      },
      blending: NoBlending,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.seedPoints = new Points(this.seedGeometry, this.seedMaterial);
    this.seedPoints.frustumCulled = false;
    this.seedPoints.matrixAutoUpdate = false;
    this.seedScene.add(this.seedPoints);

    this.jfaMaterial = new ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: JFA_FRAGMENT_SHADER,
      uniforms: {
        uField: { value: null },
        uFieldSize: { value: [1, 1] },
        uStep: { value: 1 },
      },
      blending: NoBlending,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const jfaQuad = new Mesh(this.quadGeometry, this.jfaMaterial);
    jfaQuad.frustumCulled = false;
    this.jfaScene.add(jfaQuad);

    const displayMaterial = new ShaderMaterial({
      vertexShader: DISPLAY_VERTEX_SHADER,
      fragmentShader: DISPLAY_FRAGMENT_SHADER,
      uniforms: {
        ...territoryThemeUniforms(),
        uField: { value: this.targets[0].texture },
        uFieldSize: { value: [1, 1] },
        uGuardScale: { value: 1 / (1 + TERRITORY_FIELD_GUARD) },
        uPalette: { value: this.palette },
        uPaletteSize: { value: 1 },
        uHoverGroup: { value: -1 },
        uHoverFamily: { value: -1 },
        uHoverMarked: { value: 0 },
        uHoverMix: { value: 0 },
        uLineWidthPx: { value: 1 },
        uOpacity: { value: 0 },
        uNested: { value: 0 },
      },
      transparent: true,
      blending: NormalBlending,
      depthTest: true,
      depthWrite: false,
      toneMapped: false,
    });
    this.displayMesh = new Mesh(this.quadGeometry, displayMaterial);
    this.displayMesh.frustumCulled = false;
    this.displayMesh.renderOrder = DISPLAY_RENDER_ORDER;
    // Hidden until the first field exists, so no full-screen pass samples an empty target.
    this.displayMesh.visible = false;
    // Screen furniture, never a pick target.
    this.displayMesh.raycast = () => undefined;
    this.displayMesh.name = "territories";
  }

  /** Resize the field for a canvas of `cssWidth x cssHeight` CSS pixels. */
  setCanvasSize(cssWidth: number, cssHeight: number): void {
    const next = territoryFieldSize(cssWidth, cssHeight);
    if (next.width === this.fieldSize.width && next.height === this.fieldSize.height) return;
    this.fieldSize = next;
    for (const target of this.targets) target.setSize(next.width, next.height);
    const size = [next.width, next.height];
    this.seedMaterial.uniforms.uFieldSize!.value = size;
    this.jfaMaterial.uniforms.uFieldSize!.value = size;
    this.displayMesh.material.uniforms.uFieldSize!.value = size;
  }

  /** Field pixels per NDC unit, vertically (the screen spans 2 NDC units plus the guard band). */
  get pxPerNdc(): number {
    return this.fieldSize.height / (2 * (1 + TERRITORY_FIELD_GUARD));
  }

  /** How many pool slots the field holds. */
  get capacity(): number {
    return this.slotGroups.length;
  }

  /**
   * Makes room for a node pool that grew to `capacity` slots (`NodeGpuPool.generation`). Groups
   * written so far are kept; `slotGroups` is a NEW array, so read it from the field each time. The
   * caller writes the slot groups again. Never shrinks; a no-op while the pool did not grow.
   */
  ensureCapacity(capacity: number): void {
    if (capacity <= this.slotGroups.length) return;
    const groups = new Float32Array(capacity).fill(-1);
    groups.set(this.slotGroups);
    const keeps = new Uint8Array(capacity);
    keeps.set(this.slotKeeps);
    const seeds = makeSeedAttribute(capacity);
    (seeds.array as Float32Array).set(this.seedAttribute.array as Float32Array);
    this.slotGroups = groups;
    this.slotKeeps = keeps;
    this.seedAttribute = seeds;
    // Frees the old buffer on the GPU; the new attribute uploads on the next render.
    this.seedGeometry.dispose();
    this.seedGeometry.setAttribute("position", seeds);
  }

  /**
   * Write the group of every pool slot below `count`; slots past it seed nothing. `keepOfSlot`
   * says which slots seed although their node is hidden (a member a fold hides behind its hub).
   */
  writeSlotGroups(count: number, groupOfSlot: (slot: number) => number, keepOfSlot?: (slot: number) => boolean): void {
    const capacity = this.slotGroups.length;
    const nextCount = Math.min(capacity, Math.max(0, count));
    const seeds = this.seedAttribute.array as Float32Array;
    for (let slot = 0; slot < Math.max(nextCount, this.slotCount); slot += 1) {
      const raw = slot < nextCount ? groupOfSlot(slot) : -1;
      const group = raw >= 0 && raw < TERRITORY_MAX_GROUPS ? raw : -1;
      const keep = group >= 0 && slot < nextCount && keepOfSlot !== undefined && keepOfSlot(slot) ? 1 : 0;
      this.slotGroups[slot] = group;
      this.slotKeeps[slot] = keep;
      seeds[slot * 3 + 1] = group;
      seeds[slot * 3 + 2] = keep;
    }
    this.seedAttribute.clearUpdateRanges();
    this.seedAttribute.addUpdateRange(0, Math.max(nextCount, this.slotCount) * 3);
    this.seedAttribute.needsUpdate = true;
    this.slotCount = nextCount;
    this.seedGeometry.setDrawRange(0, nextCount);
  }

  /**
   * Upload one linear RGB colour per region index, with the region's family in the alpha
   * channel (float, exact past any group count) for the family boundaries and family hover,
   * plus {@link TERRITORY_MARK} on the `marked` regions. Without families every region is its own.
   */
  setGroupColors(colors: readonly Color[], families?: ArrayLike<number>, marked?: ReadonlySet<number>): void {
    const size = Math.max(1, Math.ceil(Math.sqrt(colors.length)));
    const data = new Float32Array(size * size * 4);
    colors.forEach((color, index) => {
      const family = families ? (families[index] ?? index) : index;
      data.set([color.r, color.g, color.b, family + (marked?.has(index) ? TERRITORY_MARK : 0)], index * 4);
    });
    const previous = this.palette;
    this.palette = makePalette(size, data);
    previous.dispose();
    const uniforms = this.displayMesh.material.uniforms;
    uniforms.uPalette!.value = this.palette;
    uniforms.uPaletteSize!.value = size;
  }

  /** Build the distance field for this frame. Leaves the renderer's target, clear colour and autoClear as it found them. */
  render(gl: WebGLRenderer, camera: Camera, frame: TerritoryFrameInput): void {
    const seedUniforms = this.seedMaterial.uniforms;
    seedUniforms.uPositions!.value = frame.positions;
    seedUniforms.uPoolSize!.value = frame.poolSize;
    seedUniforms.uRadius!.value = frame.radius;
    seedUniforms.uPxPerNdc!.value = this.pxPerNdc;
    seedUniforms.uMaxReachPx!.value = frame.maxReachPx;
    this.seedPoints.matrix.copy(frame.modelMatrix);
    this.seedPoints.matrixWorldNeedsUpdate = true;

    const previousTarget = gl.getRenderTarget();
    const previousAutoClear = gl.autoClear;
    gl.getClearColor(this.clearColor);
    const previousClearAlpha = gl.getClearAlpha();
    try {
      gl.autoClear = false;
      gl.setClearColor(0x000000, 0);
      gl.setRenderTarget(this.targets[0]);
      gl.clear(true, false, false);
      gl.render(this.seedScene, camera);

      let read = 0;
      for (const step of frame.steps) {
        this.jfaMaterial.uniforms.uField!.value = this.targets[read]!.texture;
        this.jfaMaterial.uniforms.uStep!.value = step;
        gl.setRenderTarget(this.targets[1 - read]!);
        gl.render(this.jfaScene, this.quadCamera);
        read = 1 - read;
      }
      this.displayMesh.material.uniforms.uField!.value = this.targets[read]!.texture;
      this.displayMesh.visible = true;
    } finally {
      gl.setRenderTarget(previousTarget);
      gl.setClearColor(this.clearColor, previousClearAlpha);
      gl.autoClear = previousAutoClear;
    }
  }

  setDisplay(display: TerritoryDisplayInput): void {
    const uniforms = this.displayMesh.material.uniforms;
    uniforms.uHoverGroup!.value = display.hoverGroup;
    uniforms.uHoverFamily!.value = display.hoverFamily;
    uniforms.uHoverMarked!.value = display.hoverMarked ? 1 : 0;
    uniforms.uNested!.value = display.nested ? 1 : 0;
    uniforms.uHoverMix!.value = display.hoverMix;
    uniforms.uLineWidthPx!.value = display.lineWidthPx;
    uniforms.uOpacity!.value = display.opacity;
  }

  dispose(): void {
    for (const target of this.targets) target.dispose();
    this.palette.dispose();
    this.seedGeometry.dispose();
    this.seedMaterial.dispose();
    this.quadGeometry.dispose();
    this.jfaMaterial.dispose();
    this.displayMesh.material.dispose();
  }
}
