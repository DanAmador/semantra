import { DataTexture, DoubleSide, FloatType, NearestFilter, RGBAFormat, ShaderMaterial } from "three";

import { SLOT_RGB_ENCODE_GLSL } from "../Nodes/InstancedNodesPickingMaterial";

import { DEFAULT_EDGE_STYLES, edgeStateToShaderIndex, ROUTE_FLOOR_PX, ROUTE_OUTLINE_PX } from "./edgeConstants";
import { EDGE_CURVE_GLSL } from "./edgeCurve";
import { GROUP_TABLE_ROWS, GROUP_TABLE_WIDTH, groupTableData } from "./edgeGroups";
import { ROUTE_RIBBON_GLSL } from "./routeRibbon";

const emptyGroupTable = () => {
    const texture = new DataTexture(groupTableData([]), GROUP_TABLE_WIDTH, GROUP_TABLE_ROWS, RGBAFormat, FloatType);
    texture.magFilter = NearestFilter;
    texture.minFilter = NearestFilter;
    texture.needsUpdate = true;
    return texture;
};

export class BatchedEdgesPickingMaterial extends ShaderMaterial {
    constructor() {
        super({
            uniforms: {
                nodePositionTexture: { value: null },
                nodeTextureSize: { value: 1 },
                // The links' bundling, as the visible material has it (`syncBundling`)
                groupTable: { value: emptyGroupTable() },
                bundling: { value: 0 },
                groupedLinks: { value: 0 },
                // A route's floor and paper band, as the visible material has them (`setViewport`)
                viewportHeight: { value: 0 },
                routeFloorPx: { value: ROUTE_FLOOR_PX },
                routeOutlinePx: { value: ROUTE_OUTLINE_PX },
                // The pick buffer's height, to draw each link a few pixels wide on screen at any zoom;
                // 0 draws it `PICK_WIDTH` world units wide
                screenHeight: { value: 0 },
            },
            vertexShader: /* glsl */`
                attribute float state;
                attribute float curvature;
                attribute float startIndex;
                attribute float endIndex;
                attribute float slotIndex;
                attribute float srcGroup;
                attribute float dstGroup;

                varying float vSlotIndex;
                varying float vState;

                uniform sampler2D nodePositionTexture;
                uniform float nodeTextureSize;

                const int STATE_HIDDEN = 0;
                const int STATE_DEFAULT = 1;
                const int STATE_DIMMED = 5;
                const int STATE_PATH = ${edgeStateToShaderIndex("path")};
                // Pick width: render edges wider so they are easier to hit
                const float PICK_WIDTH = 8.0;
                // Pick width on screen: thin, so the nearest pixel says how near the drawn line is
                const float SCREEN_PICK_PX = 2.0;
                uniform float screenHeight;
                // A route's own world width, which the look never scales (#236)
                const float ROUTE_WIDTH = ${DEFAULT_EDGE_STYLES.path.width.toFixed(4)};

                uniform float viewportHeight;
                uniform float routeFloorPx;
                uniform float routeOutlinePx;

                ${ROUTE_RIBBON_GLSL}

                ${EDGE_CURVE_GLSL}

                uniform float bundling;
                uniform float groupedLinks;

                vec2 indexToUV(float indexValue) {
                    float size = nodeTextureSize;
                    float y = floor(indexValue / size);
                    float x = mod(indexValue, size);
                    return vec2((x + 0.5) / size, (y + 0.5) / size);
                }

                vec4 fetchNodeData(float indexValue) {
                    vec2 uv = indexToUV(indexValue);
                    return texture2D(nodePositionTexture, uv);
                }

                void main() {
                    vState = state;

                    float t = position.x;
                    float localWidth = position.y;

                    vec4 startData = fetchNodeData(startIndex);
                    vec4 endData = fetchNodeData(endIndex);

                    vec3 startPosition = startData.xyz;
                    vec3 endPosition = endData.xyz;

                    float nodeOpacity = min(startData.w, endData.w);

                    int s = int(state);
                    if (s == STATE_DEFAULT && nodeOpacity < 0.99) {
                        s = STATE_DIMMED;
                    }
                    if (nodeOpacity < 0.001) {
                        s = STATE_HIDDEN;
                    }

                    // Zero out the slot index for invisible states so the fragment shader discards them
                    vSlotIndex = (s == STATE_HIDDEN || s == STATE_DIMMED) ? 0.0 : slotIndex;

                    // Only a link at rest bundles (the visible shader's rule): it is picked where it is drawn.
                    float strength = bundling * groupedLinks * (s == STATE_DEFAULT ? 1.0 : 0.0);
                    vec3 c1;
                    vec3 c2;
                    linkControlPoints(startPosition, endPosition, curvature, srcGroup, dstGroup, strength, c1, c2);
                    vec3 curvePos = cubicPoint(startPosition, c1, c2, endPosition, t);
                    vec3 rawTangent = cubicTangent(startPosition, c1, c2, endPosition, t);
                    if (dot(rawTangent, rawTangent) < 1e-12) rawTangent = endPosition - startPosition;
                    vec3 tangent = normalize(rawTangent);

                    vec4 viewPos = modelViewMatrix * vec4(curvePos, 1.0);
                    vec3 viewTangent = normalize((modelViewMatrix * vec4(tangent, 0.0)).xyz);
                    vec3 viewDir = normalize(-viewPos.xyz);
                    vec3 expansionDir = normalize(cross(viewTangent, viewDir));
                    if (length(expansionDir) < 0.001) {
                        expansionDir = normalize(cross(viewTangent, vec3(0.0, 1.0, 0.0)));
                    }

                    // A route is hit wherever it draws, its floor and paper band included.
                    float pickWidth = PICK_WIDTH;
                    if (s == STATE_PATH) {
                        float worldPerPx = routeWorldPerPixel(viewPos, viewportHeight);
                        pickWidth = max(PICK_WIDTH, routeRibbonWidth(ROUTE_WIDTH, worldPerPx, routeFloorPx, routeOutlinePx));
                    } else if (screenHeight > 0.0) {
                        // Asked how near the point is, every other link is as thin here as it looks.
                        pickWidth = SCREEN_PICK_PX * routeWorldPerPixel(viewPos, screenHeight);
                    }

                    vec3 finalView = viewPos.xyz + expansionDir * (localWidth * pickWidth);
                    gl_Position = projectionMatrix * vec4(finalView, 1.0);
                }
            `,
            fragmentShader: /* glsl */`
                precision highp float;
                varying float vSlotIndex;

                void main() {
                    if (vSlotIndex < 0.5) discard;
                    ${SLOT_RGB_ENCODE_GLSL}
                }
            `,
            transparent: false,
            depthWrite: true,
            side: DoubleSide,
        });
    }
}
