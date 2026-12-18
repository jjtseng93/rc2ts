import {resolve} from "node:path";
import {item,parts} from "./fragment";
import {rustTokens} from "./rust";
import {unitEnum} from "./unit-enum";
import {checkSimilarity} from "./similarity";

export async function hygieneFragment(input?:string){
  const path="rustc_span/src/hygiene";
  const file=resolve(import.meta.dir,"../compiler",path+".rs");
  const target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const tokens=rustTokens(input??await Bun.file(file).text());
  const def=item(tokens,"enum","Transparency"),impl=item(tokens,"impl","Transparency");
  const fallback=item(impl.body,"fn","fallback");
  const variants=parts(def.body).map(v=>{
    if(v.length!==1)throw Error("不支援的 Transparency 成員");
    return {name:v[0],docs:[]};
  });
  const cond=fallback.body.join("").match(/^ifmacro_rules\{Transparency::(\w+)\}else\{Transparency::(\w+)\}$/);
  if(!cond || !cond.slice(1).every(name=>variants.some(v=>v.name===name)))throw Error("不支援的 Transparency::fallback");
  const ts=unitEnum("Transparency",variants)+"\n\n"+`export function fallback(macro_rules: boolean): Transparency {
    return macro_rules ? Transparency.${cond[1]} : Transparency.${cond[2]};
}
`;
  const report=checkSimilarity(path+".rs 片段",def.tokens.join(" ")+"\n"+impl.tokens.join(" "),ts);
  return {target,ts,report};
}
if(import.meta.main){
  const {target,ts,report}=await hygieneFragment();
  console.log(report);
  await Bun.write(target,ts);
}
