precision highp float;
uniform mat4 viewMatrix,projectionMatrix;
uniform vec4 uFabric;
in vec3 position,normal;
in vec2 uv;
out vec3 vP,vN;
out vec2 vUV,vLM;
flat out vec4 vPigment,vSurface;
flat out vec4 vMaps,vMicro,vCoat,vFilm,vPane;
void main(){
  vP=position;
  vN=normal;
  vUV=uv;
  // Dynamic actor probe lighting, no baked contact or temporal history.
  vLM=vec2(0.,1.);
  vPigment=vec4(uFabric.rgb,0.);
  vSurface=vec4(.84,0.,0.,7.);
  vMaps=vec4(-1.,-1.,1.,0.);
  vMicro=vec4(1.,0.,1.,1.);
  vCoat=vec4(0.,.13,0.,1.5);
  vFilm=vec4(0.,0.,.22,.09);
  vPane=vec4(0.,0.,1.,0.);
  gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.);
}
