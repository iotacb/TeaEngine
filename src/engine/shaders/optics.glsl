// Sensor-space circle of confusion. The two unused exposure bytes hold
// the focus in reciprocal metres. This works on both HDR and RGBA8 devices.
uniform vec4 uOptics; // scale, focal length in metres, manual dioptres, hold
float readFocus(vec2 p) { return dot(p,vec2(256.,1.))*(255./8191.); }
vec2 writeFocus(float d) {
  float power=floor(clamp(d,0.,8.)*8191.+.5);
  return vec2(floor(power/256.),mod(power,256.))/255.;
}
float limitRadius(vec2 size) { return clamp(max(size.x,size.y)*.0145,2.,48.); }
float discRadius(float inverseZ, float focus) {
  float dioptres=uOptics.z>0.?uOptics.z:focus;
  return uOptics.x*(dioptres-inverseZ)/max(.04,1.-uOptics.y*dioptres);
}
