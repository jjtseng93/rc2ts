import {item,parts,matchArms} from "./fragment";
import {projection,select,upstream,writeFragments} from "./projection";

// Reuse the existing Integer discriminants. Size is measured in bytes.
export async function abiIntegerFragment(input?:string){
  const file="rustc_abi/src/lib",t=await upstream(file,input);
  const impl=item(t,"impl","Integer"),def=item(t,"enum","Integer");
  const names=parts(def.body).map(p=>p[0]);
  const source=[impl.head.join(" ")+" {"];
  const out=['import { Integer, match, match_range, Size, str, i8, i16, i32, i64, i128, u128 } from "../../../src/abi-integer";',"",
    "const { "+names.join(", ")+" } = Integer;","export const IntegerImpl = {"];
  for(const name of ["int_ty_str","uint_ty_str","size","signed_max","signed_min","fit_signed","fit_unsigned"]){
    const f=item(impl.body,"fn",name),b=f.body;
    source.push(f.tokens.join(" "));
    const fits=name.startsWith("fit_"),arg=fits?"x":"self";
    select(b,"use Integer::*;match "+arg+"{");
    const arms=matchArms(b.slice(b.indexOf("{")+1,-1));
    if(fits){
      out.push("    "+name+"(x: "+(name==="fit_signed"?"i128":"u128")+"): Integer {","        return match_range(x, [");
      for(const {pattern,value} of arms){
        const p=pattern.join("");
        if(value.length!==1 || !names.includes(value[0]))throw SyntaxError(name);
        if(p==="_"){out.push("        ], "+value[0]+");");continue;}
        const range=/^(-0x[0-9a-f_]+|0)\.\.=(0x[0-9a-f_]+)$/.exec(p);
        if(!range)throw SyntaxError(name+" range "+p);
        out.push("            "+range[1]+"n, "+range[2]+"n, "+value[0]+",");
      }
      out.push("    },");
    }else{
      const ty=name==="size"?"Size":name.startsWith("signed_")?"i128":"str";
      out.push("    "+name+"(self: Integer): "+ty+" {","        return match<"+ty+">(self, [");
      for(const {pattern,value} of arms){
        const v=value.join("").replaceAll("::",".").replace("asi128"," as i128");
        if(pattern.length!==1 || !names.includes(pattern[0]) || !/^(Size\.from_bytes\(\d+\)|i[0-9]+[.](MIN|MAX)( as i128)?|"[iu]\d+")$/.test(v))throw SyntaxError(name);
        out.push("            "+pattern[0]+", "+v+",");
      }
      out.push("        ]);","    },");
    }
  }
  source.push("}");out.push("};");
  return projection(file,source,out);
}
if(import.meta.main)await writeFragments([await abiIntegerFragment()]);
