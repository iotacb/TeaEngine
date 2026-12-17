// Inverse-transpose of the section taper and the two shears. Reuse this
// at the mesh vertices and at each ray intersection on the back surface.
// Outside the original poles, ease the bend towards a finite limit
// without a kink at y = +/-1. The derivative here is t*t.
highp vec2 dropHeight(highp float h){
  highp float e=max(0.,abs(h)-1.);
  highp float t=1./(1.+4.*e);
  return vec2(clamp(h,-1.,1.)+sign(h)*e*t,t*t);
}
highp vec3 dropNormal(highp vec3 p,highp vec4 b){
  highp vec2 h=dropHeight(p.y);
  highp float s=1.+b.w*h.x;
  highp vec3 n=p;
  n.x/=s;
  n.z=s*(p.z-2.*b.z*p.z*n.x);
  n.y-=h.y*dot(n.xz,2.*h.x*b.xy+b.w*vec2(p.x,-p.z/(s*s)));
  return n;
}
