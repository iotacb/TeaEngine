// Tea offline diffuse transport. Units are radiance and irradiance / pi.
// Build with a C++17 compiler. The browser only needs the baked textures.
#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

using std::vector;
constexpr float pi = 3.14159265358979f, farT = 1000.f;
struct Vec {
    float x = 0, y = 0, z = 0;
    float operator[](int a) const { return a == 0 ? x : a == 1 ? y : z; }
    Vec operator+(Vec b) const { return {x + b.x, y + b.y, z + b.z}; }
    Vec operator-(Vec b) const { return {x - b.x, y - b.y, z - b.z}; }
    Vec operator*(Vec b) const { return {x * b.x, y * b.y, z * b.z}; }
    Vec operator*(float f) const { return {x * f, y * f, z * f}; }
    Vec inv() const { return {1.f / (x + 1e-20f), 1.f / (y + 1e-20f), 1.f / (z + 1e-20f)}; }
};
Vec minv(Vec a, Vec b) { return {std::min(a.x, b.x), std::min(a.y, b.y), std::min(a.z, b.z)}; }
Vec maxv(Vec a, Vec b) { return {std::max(a.x, b.x), std::max(a.y, b.y), std::max(a.z, b.z)}; }
float dot(Vec a, Vec b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
Vec cross(Vec a, Vec b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
Vec unit(Vec a) { return a * (1.f / std::sqrt(std::max(1e-20f, dot(a, a)))); }
float sat(float v) { return std::max(0.f, std::min(1.f, v)); }
uint32_t mixbits(uint32_t x) {
    x ^= x >> 16;
    x *= 0x7feb352d;
    x ^= x >> 15;
    x *= 0x846ca68b;
    x ^= x >> 16;
    return x;
}
struct RNG {
    uint32_t seed;
    float sample() { return (mixbits(seed += 0x9e3779b9) >> 8) * (1.f / 16777216.f); }
};
struct Basis {
    Vec n, x, y;
    Basis(Vec a) : n(a) {
        x = unit(std::abs(a.y) > .9f ? Vec{0, a.z, -a.y} : Vec{a.z, 0, -a.x});
        y = cross(a, x);
    }
    Vec cosine(float u, float v) const {
        float phi = v * 2 * pi, r = std::sqrt(u);
        return (x * std::cos(phi) + y * std::sin(phi)) * r + n * std::sqrt(1.f - u);
    }
};
struct Box {
    Vec lo = {farT, farT, farT}, hi = {-farT, -farT, -farT};
    void add(Vec p) {
        lo = minv(lo, p);
        hi = maxv(hi, p);
    }
    void include(const Box &b) {
        lo = minv(lo, b.lo);
        hi = maxv(hi, b.hi);
    }
    float cost() const {
        Vec d = hi - lo;
        return d.x * d.y + d.y * d.z + d.x * d.z;
    }
    bool hit(Vec o, Vec inv, float t) const {
        Vec l = (lo - o) * inv, h = (hi - o) * inv, a = minv(l, h), b = maxv(l, h);
        return std::max(std::max(0.f, a.x), std::max(a.y, a.z)) <=
               std::min(std::min(t, b.x), std::min(b.y, b.z));
    }
};
struct Tri {
    Vec p, e1, e2, n, albedo;
    float intersect(Vec o, Vec d) const {
        Vec h = cross(d, e2);
        float det = dot(e1, h);
        if (std::abs(det) < 1e-9f)
            return farT;
        float id = 1.f / det;
        Vec f = o - p;
        float u = id * dot(f, h);
        if (u < 0.f || u > 1.f)
            return farT;
        Vec q = cross(f, e1);
        float v = id * dot(d, q);
        if (v < 0.f || v + u > 1.f)
            return farT;
        float t = dot(e2, q) * id;
        return t > .0006f ? t : farT;
    }
};
struct Ref {
    Box box;
    Vec center;
    int tri;
};
struct Node {
    Box box;
    int first = 0, count = 0, axis = 0;
};
struct Hit {
    const Tri *tri = nullptr;
    float t = farT;
};
struct Lamp {
    Vec position, color;
    float range, radius;
};
struct Scene {
    vector<Lamp> lamps;
    vector<Tri> tris;
    vector<Node> nodes;
    Vec sun, sunRGB, sky;
    // Binned surface area heuristic. Siblings are adjacent in memory.
    void build(vector<Ref> &refs, int idx, int start, int count, int depth = 0) {
        Box bounds, centers;
        for (int i = start; i < start + count; i++) {
            bounds.include(refs[i].box);
            centers.add(refs[i].center);
        }
        nodes[idx] = {bounds, start, count, 0};
        if (count <= 4 || depth >= 56)
            return;
        constexpr int N = 12;
        float best = static_cast<float>(count - 1) * bounds.cost();
        int axis = -1;
        float split = 0;
        for (int a = 0; a < 3; a++) {
            float extent = centers.hi[a] - centers.lo[a];
            if (extent < .0001f)
                continue;
            Box bins[N];
            int sizes[N] = {};
            for (int i = start; i < start + count; i++) {
                int k = std::clamp(int((refs[i].center[a] - centers.lo[a]) * N / extent), 0, N - 1);
                sizes[k]++;
                bins[k].include(refs[i].box);
            }
            Box right, left;
            float cost[N];
            int nr = 0, nl = 0;
            for (int i = N - 1; i > 0; i--) {
                right.include(bins[i]);
                nr += sizes[i];
                cost[i] = right.cost() * nr;
            }
            for (int i = 1; i < N; i++) {
                left.include(bins[i - 1]);
                nl += sizes[i - 1];
                float c = cost[i] + left.cost() * nl;
                if (nl && nl < count && c < best) {
                    best = c;
                    axis = a;
                    split = centers.lo[a] + extent * (float(i) / N);
                }
            }
        }
        if (axis < 0)
            return;
        auto it = std::partition(refs.begin() + start, refs.begin() + start + count,
                                 [&](const Ref &r) { return r.center[axis] < split; });
        int n = int(it - refs.begin()) - start;
        if (!n || n == count)
            return;
        int child = int(nodes.size());
        nodes[idx] = {bounds, child, 0, axis};
        nodes.resize(child + 2);
        build(refs, child, start, n, depth + 1);
        build(refs, child + 1, start + n, count - n, depth + 1);
    }
    void prepare() {
        vector<Ref> refs;
        int i = 0;
        for (auto &t : tris) {
            Box b;
            b.add(t.p);
            b.add(t.e1);
            b.add(t.e2);
            refs.push_back({b, (b.lo + b.hi) * .5f, i++});
            t.e1 = t.e1 - t.p;
            t.e2 = t.e2 - t.p;
            t.n = unit(cross(t.e1, t.e2));
        }
        nodes.resize(1);
        if (refs.empty())
            return;
        build(refs, 0, 0, int(refs.size()));
        vector<Tri> sorted;
        sorted.reserve(tris.size());
        for (auto &r : refs)
            sorted.push_back(tris[r.tri]);
        tris.swap(sorted);
    }
    template <bool shadow = false> Hit trace(Vec p, Vec d, float limit = farT) const {
        Hit hit = {nullptr, limit};
        Vec inv = d.inv();
        int stack[64] = {0}, top = 1;
        if (tris.empty())
            return hit;
        while (top) {
            const Node &n = nodes[stack[--top]];
            if (!n.box.hit(p, inv, hit.t))
                continue;
            if (n.count) {
                for (int i = n.first; i < n.first + n.count; i++) {
                    const Tri &tri = tris[i];
                    float t = tri.intersect(p, d);
                    if (t < hit.t) {
                        hit = {&tri, t};
                        if (shadow)
                            return hit;
                    }
                }
            } else {
                int flip = d[n.axis] < 0;
                stack[top++] = n.first + 1 - flip;
                stack[top++] = n.first + flip;
            }
        }
        return hit;
    }
    // Sample the projected disc of a small spherical emitter. A shadow
    // segment ends at the emitter, so a wall behind it cannot occlude it.
    Vec illuminate(Vec p, const Lamp &lamp, Vec &wi, RNG &rng) const {
        Vec d = lamp.position - p;
        float d2 = dot(d, d), r2 = lamp.range * lamp.range;
        wi = {};
        if (d2 >= r2 || d2 < 1.e-9f)
            return {};
        if (lamp.radius > 0.f) {
            Basis b(unit(d));
            const float rho = std::sqrt(rng.sample()) * lamp.radius, a = rng.sample() * 2 * pi;
            d = d + (b.x * std::cos(a) + b.y * std::sin(a)) * rho;
        }
        const float distance = std::sqrt(dot(d, d));
        wi = d * (1.f / distance);
        if (trace<true>(p, wi, distance - .001f).tri)
            return {};
        const float attenuation = 1.f - d2 / r2;
        return lamp.color * (attenuation * attenuation / std::max(.0001f, d2 + lamp.radius * lamp.radius));
    }
    Vec direct(Vec p, Vec n, RNG &rng, Vec *moment = nullptr) const {
        Vec sum = {};
        for (const Lamp &lamp : lamps) {
            if (dot(lamp.position - p, n) < -lamp.radius)
                continue;
            Vec wi;
            Vec intensity = illuminate(p, lamp, wi, rng);
            Vec incident = intensity * std::max(0.f, dot(n, wi));
            if (moment) *moment = *moment + wi * dot(incident, {.2126f,.7152f,.0722f});
            sum = sum + incident;
        }
        return sum;
    }
    Vec radiance(Vec origin, Vec dir, RNG &rnd, int bounces, float &visibility) const {
        Vec energy = {1, 1, 1}, sum = {};
        for (int i = 0; i <= bounces; i++) {
            auto hit = trace(origin, dir);
            if (i == 0)
                visibility += sat(hit.t * 1.65f);
            if (!hit.tri) {
                // Sky illumination belongs in the bake. The solar disc on the
                // receiver is evaluated by the fragment shader, exactly once.
                sum = sum + energy * sky * (.58f + .62f * sat(dir.y));
                break;
            }
            if (i == bounces)
                break;
            const auto &t = *hit.tri;
            Vec n = dot(t.n, dir) < 0 ? t.n : t.n * (-1);
            origin = origin + dir * hit.t + n * .0014f;
            energy = energy * t.albedo;
            float NoL = dot(n, sun);
            if (NoL > 0 && !trace<true>(origin, sun).tri)
                sum = sum + energy * sunRGB * NoL;
            if (!lamps.empty())
                sum = sum + energy * direct(origin, n, rnd);
            float u = rnd.sample(), v = rnd.sample();
            dir = Basis(n).cosine(u, v);
        }
        return sum;
    }
};
struct Chart {
    Vec p, u, v;
    float width, height, x, y;
};
struct Sample {
    Vec color;
    float ao = 0;
    Vec moment;
};
struct Pixel {
    uint8_t r, g, b, a;
};
Pixel encode(Vec c, float a = 1.f) {
    auto byte = [](float x) { return uint8_t(std::round(sat(std::sqrt(std::max(0.f, x)) * .5f) * 255)); };
    return {byte(c.x), byte(c.y), byte(c.z), uint8_t(std::round(sat(a) * 255))};
}
template <class F> void parallel(int count, int workers, F fn) {
    std::atomic<int> next(0);
    vector<std::thread> pool;
    for (int i = 0; i < workers; i++)
        pool.emplace_back([&] {
            while (true) {
                int id = next.fetch_add(1, std::memory_order_relaxed);
                if (id >= count)
                    return;
                fn(id);
            }
        });
    for (auto &t : pool)
        t.join();
}
struct Baker {
    Scene scene;
    vector<Chart> charts;
    Vec origin, dimensions;
    float cell = 0;
    int side = 0, spp = 0, depth = 0, threads = 0;
    struct Site {
        Vec p, n;
        float weight;
    };
    float radius = 0;
    vector<Site> sites;
    void read(const char *path, bool detail = false) {
        std::ifstream in(path, std::ios::binary);
        in.exceptions(std::ios::failbit | std::ios::badbit);
        // All input fields are IEEE floats, including the integer counts.
        // Check the exponent bits directly, even with fast-math enabled.
        auto load = [&](auto &a) {
            static_assert(sizeof(a) % 4 == 0);
            auto bytes = reinterpret_cast<char *>(&a);
            in.read(bytes, sizeof(a));
            for (size_t offset = 0; offset < sizeof(a); offset += 4) {
                uint32_t bits;
                std::memcpy(&bits, bytes + offset, sizeof(bits));
                if ((bits & 0x7f800000u) == 0x7f800000u)
                    throw std::runtime_error("non-finite field in scene");
            }
        };
        auto count = [](float x, int lo, int hi) { return x >= lo && x <= hi && int(x) == x; };
        load(scene.sun);
        load(scene.sunRGB);
        load(scene.sky);
        load(origin);
        load(cell);
        load(dimensions);
        float size, ncharts, ntris;
        load(size);
        load(ncharts);
        load(ntris);
        if (!count(size, 1, 4096) || !count(ncharts, 0, 500000) || !count(ntris, 0, 10000000))
            throw std::runtime_error("invalid scene size");
        if (!count(dimensions.x, 1, 256) || !count(dimensions.y, 1, 42) || !count(dimensions.z, 1, 256) ||
            cell <= 0)
            throw std::runtime_error("invalid probe grid");
        side = int(size);
        charts.resize(int(ncharts));
        vector<uint8_t> allocated(side * side);
        for (auto &c : charts) {
            load(c);
            if (!count(c.width, 2, side) || !count(c.height, 2, side) || !count(c.x, 1, side) ||
                !count(c.y, 1, side) || c.x + c.width >= side || c.y + c.height >= side)
                throw std::runtime_error("invalid light chart");
            for (int y = int(c.y) - 1; y <= c.y + c.height; y++)
                for (int x = int(c.x) - 1; x <= c.x + c.width; x++) {
                    if (allocated[y * side + x]++)
                        throw std::runtime_error("overlapping light charts");
                }
        }
        scene.tris.resize(int(ntris));
        for (auto &t : scene.tris) {
            load(t.p);
            load(t.e1);
            load(t.e2);
            load(t.albedo);
        }
        if (detail) {
            float nsites;
            load(nsites);
            load(radius);
            if (!count(nsites, 0, 10000000) || radius <= 0 || radius > 4 || (side & (side - 1)) != 0)
                throw std::runtime_error("invalid contact input");
            sites.resize(int(nsites));
            for (auto &s : sites) {
                load(s);
                if (s.weight < 0 || s.weight > 1 || (s.weight > 0 && dot(s.n, s.n) < 1e-6f))
                    throw std::runtime_error("invalid contact sample");
            }
            if (in.peek() != std::char_traits<char>::eof())
                throw std::runtime_error("unexpected data after contact sites");
        } else if (in.peek() != std::char_traits<char>::eof()) {
            float nlights;
            load(nlights);
            if (!count(nlights, 0, 64))
                throw std::runtime_error("invalid lamp count");
            scene.lamps.resize(int(nlights));
            for (auto &lamp : scene.lamps) {
                load(lamp.position);
                load(lamp.color);
                load(lamp.range);
                load(lamp.radius);
                if (lamp.range <= 0 || lamp.radius < 0 || lamp.radius >= lamp.range || lamp.color.x < 0 ||
                    lamp.color.y < 0 || lamp.color.z < 0)
                    throw std::runtime_error("invalid baked lamp");
            }
            if (in.peek() != std::char_traits<char>::eof())
                throw std::runtime_error("unexpected data after lamps");
        }
        scene.prepare();
    }
    // Integrate near-field accessibility over the projected hemisphere.
    // The falloff reaches zero with zero slope at the finite ray limit.
    // Store occlusion so untouched texels compress to simple runs of zero.
    float localVisibility(Vec p, const Basis &frame, Vec du, Vec dv, uint32_t site) const {
        RNG rng = {mixbits(site)};
        float rotation = rng.sample(), darkness = 0;
        p = p + frame.n * .00165f;
        for (int k = 0; k < spp; k++) {
            Vec ray = frame.cosine((k + rng.sample()) / spp, rotation + k * .61803398875f);
            Vec from = p + du * (rng.sample() - .5f) + dv * (rng.sample() - .5f);
            auto hit = scene.trace(from, ray, radius);
            if (!hit.tri)
                continue;
            float t = hit.t / radius;
            float d = t * t;
            darkness += (1 - d) * (1 - d) / (1 + 8 * d);
        }
        return darkness / spp;
    }
    vector<uint8_t> contacts() const {
        // A fourfold increase along each axis resolves contact patches much
        // smaller than a diffuse texel. Keep the same normalized UV mapping.
        const int stride = std::min(side * 4, 4096), scale = stride / side;
        vector<uint8_t> pixels(stride * stride + sites.size());
        auto quantize = [](float x) {
            return uint8_t(std::round(sat(x) * 63.f) * 4);
        };
        struct Row {
            int chart, y;
        };
        vector<Row> rows;
        for (int i = 0; i < int(charts.size()); i++)
            for (int y = 0; y < charts[i].height * scale; y++)
                rows.push_back({i, y});
        parallel(int(rows.size()), threads, [&](int row) {
            auto [i, y] = rows[row];
            auto &c = charts[i];
            Basis frame(unit(cross(c.u, c.v)));
            const int nx = scale * int(c.width - 1), ny = scale * int(c.height - 1);
            // The first and last lightmap samples sit on the boundaries of
            // the chart. Inset the stochastic footprint at those boundaries.
            const float edge = .5f * (scale - 1);
            const float v = std::clamp(y - edge, .39f, ny - .39f) / ny;
            Vec du = c.u * (.76f / nx), dv = c.v * (.76f / ny);
            for (int x = 0; x < c.width * scale; x++) {
                const float u = std::clamp(x - edge, .39f, nx - .39f) / nx;
                const int dest = (scale * int(c.y) + y) * stride + scale * int(c.x) + x;
                pixels[dest] = quantize(localVisibility(c.p + c.u * u + c.v * v, frame, du, dv, dest));
            }
        });
        // Share chart guards with the diffuse atlas, including for the
        // smaller mobile texture derived from this one.
        for (const Chart &c : charts) {
            int w = int(c.width * scale), h = int(c.height * scale);
            int start = int(c.x * scale) + int(c.y * scale) * stride;
            for (int y = -scale; y < h + scale; y++) {
                for (int x = -scale; x < w + scale; x++) {
                    if (y >= 0 && y < h && x >= 0 && x < w)
                        continue;
                    pixels[start + y * stride + x] =
                        pixels[start + std::clamp(y, 0, h - 1) * stride + std::clamp(x, 0, w - 1)];
                }
            }
        }
        // Uncharted objects use vertex interpolation, with no second UV
        // chart or runtime lookup. Small batches reduce scheduling overhead.
        parallel(int((sites.size() + 63) / 64), threads, [&](int batch) {
            for (int i = batch * 64; i < std::min(batch * 64 + 64, int(sites.size())); i++) {
                auto &s = sites[i];
                if (s.weight > 0) {
                    const int dest = stride * stride + i;
                    pixels[dest] = quantize(s.weight * localVisibility(s.p, Basis(unit(s.n)), {}, {}, dest));
                }
            }
        });
        return pixels;
    }
    vector<Pixel> lightmap(vector<Pixel> &directions) const {
        vector<Sample> samples(side * side), scratch(samples.size());
        vector<Pixel> out(samples.size());
        directions.resize(samples.size(), {128,128,128,255});
        struct Row {
            int chart, y;
        };
        vector<Row> rows;
        for (int i = 0; i < int(charts.size()); i++)
            for (int y = 0; y < charts[i].height; y++)
                rows.push_back({i, y});
        parallel(int(rows.size()), threads, [&](int row) {
            auto [i, y] = rows[row];
            auto &c = charts[i];
            Basis frame(unit(cross(c.u, c.v)));
            for (int x = 0; x < c.width; x++) {
                int dest = (int(c.y) + y) * side + int(c.x) + x;
                RNG rnd = {mixbits(uint32_t(dest))};
                Vec sum = {}, moment = {};
                float ao = 0, rotation = rnd.sample();
                for (int k = 0; k < spp; k++) {
                    // Stratify the primary cosine hemisphere and jitter the
                    // receiver inside its chart to integrate small occluders.
                    float u = std::clamp((x + .85f * (rnd.sample() - .5f)) / (c.width - 1), .00065f, .99935f);
                    float v =
                        std::clamp((y + .85f * (rnd.sample() - .5f)) / (c.height - 1), .00065f, .99935f);
                    Vec p = c.p + c.u * u + c.v * v + frame.n * .0025f;
                    Vec ray = frame.cosine((k + rnd.sample()) / spp, rotation + k * .61803398875f);
                    Vec indirect = scene.radiance(p, ray, rnd, depth, ao);
                    sum = sum + indirect;
                    moment = moment + ray * dot(indirect, {.2126f,.7152f,.0722f});
                    if (!scene.lamps.empty())
                        sum = sum + scene.direct(p, frame.n, rnd, &moment);
                }
                samples[dest] = {sum * (1.f / spp), ao / spp, moment * (1.f / spp)};
            }
        });
        // Edge-aware a trous reconstruction. The support never crosses UV
        // islands and the near-field visibility term protects contact edges.
        for (int step = 1; step <= (spp >= 96 ? 2 : 4); step *= 2) {
            parallel(int(rows.size()), threads, [&](int row) {
                auto [i, y] = rows[row];
                auto &c = charts[i];
                int base = int(c.y) * side + int(c.x);
                for (int x = 0; x < c.width; x++) {
                    int id = base + y * side + x;
                    float a = samples[id].ao, w = 0;
                    Vec result = {}, direction = {};
                    for (int j = -1; j <= 1; j++)
                        for (int k = -1; k <= 1; k++) {
                            int tx = x + k * step, ty = y + j * step;
                            if (tx < 0 || ty < 0 || tx >= c.width || ty >= c.height)
                                continue;
                            const Sample &s = samples[base + ty * side + tx];
                            float da = a - s.ao;
                            float weight =
                                float((2 - std::abs(j)) * (2 - std::abs(k))) / (1.f + da * da * 65);
                            result = result + s.color * weight;
                            direction = direction + s.moment * weight;
                            w += weight;
                        }
                    scratch[id] = {result * (1.f / w), a, direction * (1.f / w)};
                }
            });
            scratch.swap(samples);
        }
        for (const Chart &c : charts) {
            int b = int(c.y) * side + int(c.x);
            for (int y = -1; y <= c.height; y++)
                for (int x = -1; x <= c.width; x++) {
                    int id =
                        b + std::clamp(y, 0, int(c.height) - 1) * side + std::clamp(x, 0, int(c.width) - 1);
                    int to = b + y * side + x;
                    const Sample &s = samples[id];
                    out[to] = encode(s.color, s.ao);
                    // Filter energy and first moment with identical support, then
                    // normalize. A dark sample must not overpower a bright one.
                    float y0 = dot(s.color, {.2126f,.7152f,.0722f});
                    Vec d = s.moment * (1.f / std::max(.0001f, y0));
                    auto byte = [](float k){return uint8_t(128 + std::round(126 * std::clamp(k,-1.f,1.f)));};
                    directions[to] = {byte(d.x),byte(d.y),byte(d.z),255};
                }
        }
        return out;
    }
    vector<Pixel> probes() const {
        const int nx = int(dimensions.x), ny = int(dimensions.y), nz = int(dimensions.z), size = nx * ny * nz;
        const int rays = std::max(48, spp * 3);
        vector<Pixel> out(size * 6);
        parallel(size, threads, [&](int id) {
            Vec p = origin + Vec{float(id % nx), float(id / nx % ny), float(id / nx / ny)} * cell;
            RNG rng = {mixbits(uint32_t(id) + 98657)};
            float phi = rng.sample(), ao = 0;
            Vec sum[6] = {};
            float weight[6] = {};
            for (int k = 0; k < rays; k++) {
                float h = 2.f * (k + rng.sample()) / rays - 1, r = std::sqrt(1.f - h * h);
                float t = 2 * pi * (phi + k * .61803398875f);
                Vec dir = {std::cos(t) * r, h, std::sin(t) * r};
                Vec lum = scene.radiance(p, dir, rng, depth, ao);
                for (int axis = 0; axis < 3; axis++) {
                    int face = 2 * axis + (dir[axis] < 0);
                    float w = std::abs(dir[axis]);
                    sum[face] = sum[face] + lum * w;
                    weight[face] += w;
                }
            }
            // Accumulate direct sources analytically per signed axis so
            // small lamps cannot fall between spherical probe directions.
            Vec local[6] = {};
            const int count = std::clamp(spp, 12, 128);
            for (const Lamp &lamp : scene.lamps) {
                Vec to = lamp.position - p;
                if (dot(to, to) >= lamp.range * lamp.range)
                    continue;
                for (int s = 0; s < count; s++) {
                    Vec wi;
                    const Vec intensity = scene.illuminate(p, lamp, wi, rng);
                    for (int axis = 0; axis < 3; axis++) {
                        int f = axis * 2 + (wi[axis] < 0);
                        local[f] = local[f] + intensity * std::abs(wi[axis]);
                    }
                }
            }
            for (int f = 0; f < 6; f++)
                out[id + size * f] = encode(
                    sum[f] * (1.f / std::max(.0001f, weight[f])) + local[f] * (1.f / count), ao / rays);
        });
        return out;
    }
};
template <class T> void save(const std::string &path, const vector<T> &pixels) {
    std::ofstream file(path, std::ios::binary);
    file.exceptions(std::ios::failbit | std::ios::badbit);
    file.write(reinterpret_cast<const char *>(pixels.data()), pixels.size() * sizeof(T));
}
int main(int argc, char **argv) {
    if (argc != 6) {
        std::fprintf(stderr, "usage: baker scene prefix samples bounces|contacts threads\n");
        return 2;
    }
    try {
        auto start = std::chrono::steady_clock::now();
        auto elapsed = [&] {
            return std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
        };
        Baker b;
        b.spp = std::stoi(argv[3]);
        const bool detail = std::string(argv[4]) == "contacts";
        b.depth = detail ? 0 : std::stoi(argv[4]);
        b.threads = std::stoi(argv[5]);
        if (b.spp < 1 || b.spp > 65536 || b.depth < 0 || b.depth > 16 || b.threads < 1 || b.threads > 128)
            throw std::runtime_error("invalid sample, bounce or thread count");
        b.read(argv[1], detail);
        std::printf("%d tris, %d charts, %d spp, %d bounces, %d threads (%.2fs BVH)\n",
                    int(b.scene.tris.size()), int(b.charts.size()), b.spp, b.depth, b.threads, elapsed());
        std::fflush(stdout);
        if (detail) {
            save(std::string(argv[2]) + ".occlusion", b.contacts());
            std::printf("Contacts in %.2fs\n", elapsed());
            return 0;
        }
        vector<Pixel> directions;
        save(std::string(argv[2]) + ".map", b.lightmap(directions));
        save(std::string(argv[2]) + ".direction", directions);
        std::printf("Atlas %.2fs\n", elapsed());
        std::fflush(stdout);
        save(std::string(argv[2]) + ".probes", b.probes());
        std::printf("Completed in %.2fs\n", elapsed());
    } catch (const std::exception &e) {
        std::fprintf(stderr, "%s\n", e.what());
        return 1;
    }
}
