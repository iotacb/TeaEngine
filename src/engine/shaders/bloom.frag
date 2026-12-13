precision highp float;
precision highp sampler2D;
in vec2 coord;
uniform sampler2D tScene;
uniform vec2 uSize;
out vec4 fragColor;
void main(){
  vec2 p=1./uSize;
  vec3 c=(unpackLight(texture(tScene,coord+vec2(-p.x,p.y)).rgb)+
    unpackLight(texture(tScene,coord+p).rgb)+
    unpackLight(texture(tScene,coord-p).rgb)+
    unpackLight(texture(tScene,coord+vec2(p.x,-p.y)).rgb))*.25;
  float lum=dot(c,vec3(.2126,.7152,.0722));
  float mask=smoothstep(.35,2.4,lum);
  fragColor=vec4(min(c*mask*.092,vec3(1.)),clamp((log2(.005+lum)+8.)*.09375,0.,1.));
}
