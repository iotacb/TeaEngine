// A 2D array view also covers all six faces of a reflection capture.
// Dispatch one slice per layer and write only the next level.
@group(0) @binding(0) var source: texture_2d_array<f32>;
@group(0) @binding(1) var linear: sampler;
@group(0) @binding(2) var result: texture_storage_2d_array<FORMAT, write>;

// -1 selects base colour. A positive value counts relief slices followed
// by linear masks. Zero selects the regular filter for data and light.
override material: i32 = 0;

fn radiance(texel: vec4f) -> vec3f {
    // Match the albedo conversion in the surface shader. Transparent
    // borders contribute coverage but cannot blacken a thin leaf.
    return pow(texel.rgb, vec3f(2.2)) * texel.a;
}
fn slopes(texel: vec4f) -> vec3f {
    let n = 2.0 * texel.xy - 1.0;
    return vec3f(n, dot(n,n));
}
fn roughness4(texel: vec4f) -> f32 {
    let r = clamp((255.0 * texel.a - 128.0) / 120.0, 0.0, 1.0);
    return r * r * r * r;
}
fn surface(id: vec3u) -> vec4f {
    // Materials have power-of-two dimensions. Other resources use the
    // centred linear path below, including odd-sized bloom pyramids.
    let p = vec2i(id.xy * 2u);
    let a = textureLoad(source, p, id.z, 0);
    let b = textureLoad(source, p + vec2i(1, 0), id.z, 0);
    let c = textureLoad(source, p + vec2i(0, 1), id.z, 0);
    let d = textureLoad(source, p + vec2i(1, 1), id.z, 0);
    let mean = (a + b + c + d) * 0.25;
    if material == -1 {
        let light = (radiance(a) + radiance(b) + radiance(c) + radiance(d)) / max(0.0001, 4.0 * mean.a);
        return vec4f(pow(light, vec3f(1.0 / 2.2)), mean.a);
    }
    // Preserve the scalar roughness sentinel. For mapped GGX surfaces
    // add the subpixel slope variance to the mean squared lobe width.
    if mean.a >= 0.986 { return mean; }
    let distribution = (slopes(a) + slopes(b) + slopes(c) + slopes(d)) * 0.25;
    let variance = max(0.0, distribution.z - dot(distribution.xy, distribution.xy));
    let width2 = (roughness4(a) + roughness4(b) + roughness4(c) + roughness4(d)) * 0.25;
    let r = sqrt(sqrt(min(1.0, width2 + 0.25 * variance)));
    return vec4f(mean.rgb, (128.0 + 120.0 * r) / 255.0);
}

@compute @workgroup_size(8, 8)
fn downsample(@builtin(global_invocation_id) id: vec3u) {
    let dst = textureDimensions(result);
    if any(id.xy >= dst) { return; }
    if material == -1 || i32(id.z) < material {
        textureStore(result, id.xy, id.z, surface(id));
    } else {
        let uv = (vec2f(id.xy) + 0.5) / vec2f(dst);
        let filtered = textureSampleLevel(source, linear, uv, id.z, 0.0);
        textureStore(result, id.xy, id.z, filtered);
    }
}
