precision highp float;
precision highp sampler2DArray;
uniform sampler2DArray tAlbedo;
in vec2 vUV;
flat in vec4 vPigment;
out vec4 fragColor;
void main(){
  #ifdef CUTOUT
    if (texture(tAlbedo,vec3(vUV,vPigment.w)).a<.45)discard;
  #endif
  fragColor=vec4(1.-gl_FragCoord.z,0.,0.,1.);
}
