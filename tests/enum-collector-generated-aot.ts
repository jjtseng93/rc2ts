import {GeneratedAttrState} from "../output/rustc_attr_parsing/src/generated";
import type {Span} from "../output/rustc_attr_parsing/src/@generated";
import {type Attribute,DocAttribute,PartialConstStability} from "../output/rustc_attr_parsing/src/generated.imports";
import {impl} from "../output/rustc_attr_ir/src/encode_cross_crate";

const s=new GeneratedAttrState();
let i=0;
for(const tag of ["AutomaticallyDerived","CoverageOff","DocHidden","Inline","PreludeImport",
  "RustcConstUnstableDerived","RustcMain","RustcTrivialFieldReads"] as const){
  s.accept_generated_attr(++i as unknown as Span,{tag,data:undefined});
}
s.accept_generated_attr(++i as unknown as Span,{tag:"RustcTestMarker",data:"💡"});
const v:Attribute[]=[];
s.finalize_generated_attrs(v);
for(const row of v){
  const t=row.payload;
  console.log(typeof t==="number"?t:t.tag,impl(t).encode_cross_crate());
  if(typeof t!=="number"&&t.tag===20&&t.v0 instanceof DocAttribute)console.log(t.v0.hidden);
  if(typeof t!=="number"&&t.tag===111){
    const record=t.v0;
    if(typeof record==="object"&&"stability" in record){
      const stability=record.stability as unknown as ReturnType<typeof PartialConstStability>;
      if("issue" in stability.level)console.log(stability.feature,stability.level.issue?.get());
    }
  }
  if(typeof t!=="number"&&t.tag===179)console.log(t.v0);
}
