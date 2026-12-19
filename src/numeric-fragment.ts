import {item,parts,matchArms} from "./fragment";
import {groupEnd} from "./rust";
import {unitEnum} from "./unit-enum";
import {projection,upstream,writeFragments} from "./projection";

// The target width is not a property of the host running the transpiler.
// Keep None for isize/usize and normalize only for a selected target.
export async function numericFragment(input?:string){
  const file="rustc_ast_ir/src/lib",t=await upstream(file,input);
  const source:string[]=[],out=['import { lookup as match, u16, str, Option } from "../../../src/token-compat";',""];
  for(const name of ["IntTy","UintTy","FloatTy"]){
    const def=item(t,"enum",name),impl=item(t,"impl",name);
    source.push(def.tokens.join(" "),impl.head.join(" ")+" {");
    const ids=parts(def.body).map(v=>{
      if(v.length!==1)throw SyntaxError(name);
      return {name:v[0],docs:[]};
    });
    out.push(unitEnum(name,ids),"","export const "+name+"Impl = {");
    for(const method of name==="FloatTy"?["name_str","bit_width"]:["name_str","bit_width","normalize",name==="IntTy"?"to_unsigned":"to_signed"]){
      const fn=item(impl.body,"fn",method),b=fn.body,open=b.indexOf("{"),end=groupEnd(b,open);
      source.push(fn.tokens.join(" "));
      const arms=matchArms(b.slice(open+1,end-1));
      if(!["matchself","match*self","Some(match*self"].includes(b.slice(0,open).join("")))throw SyntaxError(name+"."+method);
      if(method==="normalize"){
        const [size,rest]=arms;
        if(size.value.slice(0,3).join("")!=="matchtarget_width{" || rest.tokens.join("")!=="_=>*self,")throw SyntaxError(method);
        out.push("    normalize(self: "+name+", target_width: u16): "+name+" {",
          "        return self === "+size.pattern.join("").replace("::",".")+" ? match(target_width, [");
        for(const row of matchArms(size.value.slice(3,-1))){
          if(row.pattern[0]==="_" && row.value.join("")==="unreachable!()")continue;
          if(row.pattern.length!==1 || row.value[0]!==name || row.value[1]!=="::")throw SyntaxError(method);
          out.push("            "+row.pattern[0]+", "+name+"."+row.value[2]+",");
        }
        out.push("        ]) : self;","    },");
        continue;
      }
      const result=method==="name_str"?"str":method==="bit_width"?(name==="FloatTy"?"number":"Option<number>"):fn.head.at(-1);
      out.push("    "+method+"(self: "+name+"): "+result+" {","        return match(self, [");
      const missing=new Set(ids.map(i=>i.name));
      for(const {pattern,value} of arms){
        if(pattern[0]!==name || pattern[1]!=="::" || !missing.delete(pattern[2]))throw SyntaxError(name);
        const lhs=name+"."+pattern[2];
        if(value.join("")==="returnNone")out.push("            "+lhs+", null,");
        else if(value.length===1 && /^(?:\d+|"\w+")$/.test(value[0]))out.push("            "+lhs+", "+value[0]+",");
        else if(value[1]==="::" && method.startsWith("to_"))out.push("            "+lhs+", "+value[0]+"."+value[2]+",");
        else throw SyntaxError(method);
      }
      if(missing.size)throw SyntaxError(method);
      out.push("        ]);","    },");
    }
    out.push("};","");
    source.push("}");
  }
  const name="Mutability",def=item(t,"enum",name),impl=item(t,"impl",name);
  source.push(def.tokens.join(" "),impl.head.join(" ")+" {");
  out.push(unitEnum(name,parts(def.body).map(([name])=>({name,docs:[]}))),"","export const MutabilityImpl = {");
  for(const method of ["invert","prefix_str","ref_prefix_str"]){
    const fn=item(impl.body,"fn",method);
    source.push(fn.tokens.join(" "));
    out.push("    "+method+"(self: Mutability) {");
    if(fn.body.slice(0,3).join("")!=="matchself{")throw SyntaxError(method);
    out.push("        return match(self, [");
    for(const {pattern,value} of matchArms(fn.body.slice(3,-1))){
      out.push("            "+[pattern,value].map(v=>v.join("").replace("::",".")).join(", ")+",");
    }
    out.push("        ]);");
    out.push("    },");
  }
  source.push("}");
  out.push("};");
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await numericFragment()]);
