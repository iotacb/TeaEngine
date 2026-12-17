precision highp float;
uniform mat4 viewMatrix,projectionMatrix;
uniform vec4 uFabric;
in vec3 position,normal;
in vec2 uv;
out vec3 vP,vN;
out vec2 vUV,vLM;
flat out vec4 vPigment,vSurface;
flat out float vRelief;
void main(){
  vP=position;
  vN=normal;
  vUV=uv;
  // Dynamic actor probe lighting, no baked contact or temporal history.
  vLM=vec2(0.,1.);
  vPigment=vec4(uFabric.rgb,0.);
  vSurface=vec4(.84,0.,0.,7.);
  vRelief=-1.;
  gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.);
}
