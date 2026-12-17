precision highp float;
uniform mat4 projectionMatrix,viewMatrix;
uniform float uWaterTime;
in vec3 position,aCenter,aMotion,aLife;
out vec3 vP;
out vec2 vSlope,vFilm;
out float vSeed;

// Each column is a fan of ballistic paths. The leading fluid leaves
// fastest, followed by a slower, wider foot. A velocity variation
// across the rim stretches fingers out of the thinning sheet.
void main(){
  float age=max(0.,uWaterTime-aLife.x),width=aLife.y,phase=aLife.z;
  float u=position.x*2.,v=position.y+.5;
  vec2 aim=aMotion.xz/max(.01,length(aMotion.xz));
  vec2 side=vec2(aim.y,-aim.x);
  float wave=sin(4.3*u+phase)+.61*sin(8.7*u-2.7*phase)+.29*sin(18.9*u+3.1*phase);
  float speed=.92+.18*wave-.22*u*u;
  float span=.08+.21*width;
  float lag=(1.-v)*span;
  float t=max(0.,age-lag);
  float fold=sin(u*3.3+phase+v*5.);
  float across=u*(1.+t*(2.25-1.6*v))+.42*fold*v+.8*sin(phase)*t;
  vec2 drift=aMotion.xz*(.48+.6*v*v+.085*wave+.06*fold);
  vec2 p=aCenter.xz+side*width*across+drift*t+aMotion.xz*lag*.27;
  float rise=aMotion.y*(.18+.82*v)*speed;
  float y=aCenter.y-.032+(rise-4.905*t)*t;
  vP=vec3(p.x,y,p.y);
  vSlope=vec2(u,v);
  vFilm=vec2(age,age/min(.85,.13*aMotion.y+.06));
  vSeed=phase;
  gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.);
}
