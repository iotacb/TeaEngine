// Gather one short diffuse bounce from the visible scene. Texture rows
// are bottom up, like Tea's projection and the rest of the frame graph.
struct View {
    camera: mat4x4f,
    lens: vec2f,
    clip: vec2f,
    jitter: vec2f,
    phase: f32,
    taps: f32,
}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var scene: texture_2d<f32>;
@group(0) @binding(2) var depth: texture_depth_2d;
@group(0) @binding(3) var surface: texture_2d<f32>;
@group(0) @binding(4) var material: texture_2d<f32>;
@group(0) @binding(5) var result: texture_storage_2d<rgba16float, write>;

fn eyeDepth(pixel: vec2i) -> f32 {
    let d = textureLoad(depth, pixel, 0);
    return view.clip.x * view.clip.y / mix(view.clip.y, view.clip.x, d);
}
fn position(pixel: vec2i, size: vec2f, z: f32) -> vec3f {
    let uv = (vec2f(pixel) + 0.5) / size + view.jitter;
    return vec3f((uv * 2.0 - 1.0) * view.lens, -1.0) * z;
}
fn normal(encoded: vec2f) -> vec3f {
    let f = encoded * 2.0 - 1.0;
    let z = 1.0 - dot(abs(f), vec2f(1.0));
    let n = vec3f(f - sign(f) * max(-z, 0.0), z);
    return normalize((vec4f(n, 0.0) * view.camera).xyz);
}
fn solid(info: vec4f) -> bool {
    // The hybrid receiver distinguishes glass from opaque geometry.
    return info.a > 0.0 && info.a < 0.95;
}

@compute @workgroup_size(8, 8)
fn indirect(@builtin(global_invocation_id) id: vec3u) {
    if any(id.xy >= textureDimensions(result)) { return; }
    let size = vec2i(textureDimensions(depth));
    let pixel = min(vec2i(id.xy) * 2 + 1, size - 1);
    let z = eyeDepth(pixel);
    let info = textureLoad(surface, pixel, 0);
    if !solid(info) || z > 26.0 {
        textureStore(result, id.xy, vec4f(0.0));
        return;
    }
    let n = normal(info.rg);
    let p = position(pixel, vec2f(size), z);
    let phase = fract(view.phase + 52.982 * fract(dot(vec2f(id.xy), vec2f(0.06711056, 0.00583715))));
    let angle = phase * 6.2831853;
    var axis = vec2f(cos(angle), sin(angle));
    let radius = clamp(0.78 * f32(size.y) / (z * view.lens.y), 4.0, 144.0);
    var sum = vec3f(0.0);
    for (var k = 0u; k < u32(view.taps); k++) {
        // A rotating spiral allocates extra samples to contact distances.
        let t = (f32(k) + 0.3 + phase * 0.65) / view.taps;
        let offset = axis * (1.65 + radius * t * t);
        axis = vec2f(-0.73737 * axis.x - 0.67549 * axis.y, 0.67549 * axis.x - 0.73737 * axis.y);
        let hit = pixel + vec2i(round(offset));
        if any(hit < vec2i(0)) || any(hit >= size) { continue; }
        let other = textureLoad(surface, hit, 0);
        let water = other.a == 0.0 && other.b == 0.0 && any(other.rg > vec2f(0.0));
        if !solid(other) && !water { continue; }
        let d = eyeDepth(hit);
        let delta = position(hit, vec2f(size), d) - p;
        let d2 = dot(delta, delta);
        if d2 > 3.24 || d2 < 0.00004 { continue; }
        let ray = delta * inverseSqrt(d2);
        // Multiply the two projected areas. A tangent bias suppresses
        // self-lighting from relief and quantized normals on a flat wall.
        let receive = max(0.0, dot(n, ray) - 0.062);
        let sourceNormal = normal(other.rg);
        let send = max(0.0, dot(sourceNormal, -ray) - 0.032);
        if receive * send <= 0.0 { continue; }
        // Reject light travelling behind a foreground silhouette. The
        // halfway screen coordinate maps to the harmonic mean of depths.
        if eyeDepth((pixel + hit) / 2) + 0.055 < 2.0 * z * d / (z + d) { continue; }
        let light = max(vec3f(0.0), textureLoad(scene, hit, 0).rgb);
        let energy = dot(light, vec3f(0.2126, 0.7152, 0.0722));
        let diffuse = select(textureLoad(material, hit, 0).a, 0.36, water);
        // Foreshortened surfaces occupy fewer screen pixels. Bound the
        // area correction at grazing incidence and across depth edges.
        let area = min(3.0, 1.0 / max(0.12, abs(dot(sourceNormal, normalize(p + delta)))));
        let weight = area * receive * send * (1.0 - smoothstep(0.08, 3.24, d2));
        sum += light * (weight * diffuse / (1.0 + energy * 0.27));
    }
    textureStore(result, id.xy, vec4f(sum * (4.0 / view.taps), z));
}
