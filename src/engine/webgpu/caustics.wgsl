// Project a stratified grid of equal-area sunlight samples to the actual
// basin depth. Overlapping rays add energy at folds instead of cancelling.
struct Pool {
    bounds: vec4f,       // min XZ, span XZ
    sheet: vec4f,        // dx, dz, depth, time
    light: vec4f,        // unit direction towards sun, spectrum count
    detail: vec4f,       // swell, capillary strength, atlas offset, sample rate
    size: vec4f,         // atlas width, height, reciprocal width, reciprocal height
    waves: array<vec4f, 12>,
}
@group(0) @binding(0) var<uniform> pool: Pool;
@group(0) @binding(1) var grid: texture_2d<f32>;
@group(0) @binding(2) var weather: texture_2d<f32>;
@group(0) @binding(3) var linear: sampler;
@group(0) @binding(4) var<storage, read_write> energy: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> density: array<f32>;

// Height and the two partial derivatives of a quadratic B-spline through
// the simulated cells. This removes spurious caustics at mesh diagonals.
fn sheet(xz: vec2f) -> vec3f {
    let point = xz / pool.sheet.xy;
    let centre = vec2i(floor(point + 0.5));
    let f = point - vec2f(centre);
    let left = 0.5 - f;
    let right = 0.5 + f;
    let wx = vec3f(0.5 * left.x * left.x, 0.75 - f.x*f.x, 0.5 * right.x * right.x);
    let wy = vec3f(0.5 * left.y * left.y, 0.75 - f.y*f.y, 0.5 * right.y * right.y);
    let dx = vec3f(-left.x, -2.0 * f.x, right.x);
    let dy = vec3f(-left.y, -2.0 * f.y, right.y);
    let last = vec2i(textureDimensions(grid)) - 1;
    var sample = vec3f(0.0);
    for (var j = 0; j < 3; j++) {
        for (var i = 0; i < 3; i++) {
            let at = clamp(centre + vec2i(i-1,j-1), vec2i(0), last);
            sample += textureLoad(grid, at, 0).r * vec3f(wx[i]*wy[j], dx[i]*wy[j], wx[i]*dy[j]);
        }
    }
    return vec3f(sample.x, sample.yz / pool.sheet.xy);
}

// The same four short wave trains and wind modulation as water.frag.
// The caustic atlas has a fixed world footprint independent of the eye.
fn capillary(p: vec2f) -> vec2f {
    let t = pool.sheet.w;
    let a = textureSampleLevel(weather,linear,p*vec2f(0.051,0.084)+t*vec2f(-0.018,0.007),1.0).rgb-0.5;
    let rotated = vec2f(0.8*p.x-0.6*p.y,0.6*p.x+0.8*p.y);
    let b = textureSampleLevel(weather,linear,rotated*0.158+t*vec2f(0.014,-0.023)+0.06*a.xy,1.0).rgb-0.5;
    let q = p+0.074*a.rg+0.028*b.gr+0.026*sin(p.yx*3.9+p*2.7+t*0.83);
    let kx = vec4f(16.2,9.3,-22.3,38.2);
    let kz = vec4f(-5.1,22.7,24.5,31.9);
    let phase = kx*q.x+kz*q.y-t*vec4f(12.93,15.55,18.12,22.29);
    let gain = pool.detail.y * clamp(0.91+1.6*a.g+0.92*b.r,0.33,1.52);
    let slope = cos(phase)*vec4f(0.047,0.036,0.031,0.023)*inverseSqrt(kx*kx+kz*kz);
    return gain * vec2f(dot(slope,kx),dot(slope,kz));
}

fn add(at: vec2i, weight: f32) {
    if all(at >= vec2i(0)) && all(at < vec2i(pool.size.xy)) {
        let index = u32(at.y)*u32(pool.size.x)+u32(at.x);
        atomicAdd(&energy[index],u32(4096.0*weight+0.5));
    }
}

@compute @workgroup_size(8,8)
fn project(@builtin(global_invocation_id) id: vec3u) {
    let rate = pool.detail.w;
    if any(id.xy >= vec2u(pool.size.xy*rate)) { return; }
    let local = (vec2f(id.xy)+0.5)*pool.size.zw*pool.bounds.zw/rate;
    let p = local+pool.bounds.xy;
    let h = sheet(local);
    var swell = 0.0;
    var slope = vec2f(0.0);
    for(var i=0u;i<u32(pool.light.w);i++){
        let wave = pool.waves[i];
        let phase = dot(wave.xy,p)+wave.w;
        swell += wave.z*sin(phase);
        slope += wave.xy*wave.z*cos(phase);
    }
    let x = swell/max(0.000001,pool.detail.x);
    slope *= 1.36 - 1.08*x*x;
    swell *= 1.36 - 0.36*x*x;
    let gradient = -h.yz - slope + capillary(p);
    let n = normalize(vec3f(gradient.x,1.0,gradient.y));
    let ray = refract(-pool.light.xyz, n, 1.0/1.333);
    if ray.y >= -0.02 { return; }
    let hit = local+ray.xz*(pool.sheet.z+h.x+swell)/(-ray.y);
    let at = hit * pool.size.xy/pool.bounds.zw-0.5;
    let ij = vec2i(floor(at));
    let f = fract(at);
    add(ij,(1.0-f.x)*(1.0-f.y));
    add(ij+vec2i(1,0),f.x*(1.0-f.y));
    add(ij+vec2i(0,1),(1.0-f.x)*f.y);
    add(ij+vec2i(1),f.x*f.y);
}

// A small finite solar footprint removes noise without washing out folds.
// Store relative flux. A flat, uniformly lit sheet should converge to one.
@compute @workgroup_size(8,8)
fn resolve(@builtin(global_invocation_id) id: vec3u) {
    let size = vec2u(pool.size.xy);
    if any(id.xy >= size) { return; }
    var sum = 0.0;
    for(var j=-1;j<=1;j++){
        for(var i=-1;i<=1;i++){
            let at = vec2u(clamp(vec2i(id.xy)+vec2i(i,j),vec2i(0),vec2i(size)-1));
            let w = select(0.19,0.62,i==0) * select(0.19,0.62,j==0);
            sum += f32(atomicLoad(&energy[at.y*size.x+at.x])) * w;
        }
    }
    let base = u32(pool.detail.z);
    density[base+id.y*size.x+id.x] = sum/(4096.0*pool.detail.w*pool.detail.w);
}
