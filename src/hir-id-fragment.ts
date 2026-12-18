import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {rustTokens} from "./rust";
import {modulePath} from "./modules";
import {macroUses} from "./mbe-fragment";
import {checkSimilarity} from "./similarity";

export async function hirIdFragment(input?:string){
  const path="rustc_hir_id/src/lib",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const source=macroUses(t,["LocalDefId","CRATE_DEF_ID"]);
  const out=['import { CRATE_DEF_ID, LocalDefId, ItemLocalId, assert_eq, Option, Some, None, bool } from "'+modulePath(target,resolve(import.meta.dir,"hir-id"))+'";',""];
  for(const name of ["OwnerId","HirId"]){
    const def=item(t,"struct",name);
    source.push(def.tokens.join(" "));
    out.push("export type "+name+" = {");
    for(const field of parts(def.body)){
      if(field[0]!=="pub" || field[2]!==":")throw SyntaxError(name);
      out.push("    "+field.slice(1).join("").replace(":",": ")+",");
    }
    out.push("}","");
  }
  const impl=item(t,"impl","HirId");
  source.push(impl.head.join(" ")+" {");
  out.push("export const HirId = {");
  const translate=(s:string)=>s.replaceAll("::",".").replace("==","===")
    .replaceAll(":",": ").replaceAll(",",", ").replaceAll(/(HirId|OwnerId|Self)\{/g,"{");
  const invalid=impl.body.slice(0,top(impl.body,";")+1);
  if(invalid.join("")!=="pubconstINVALID:HirId=HirId{owner:OwnerId{def_id:CRATE_DEF_ID},local_id:ItemLocalId::INVALID};")throw SyntaxError("HirId::INVALID");
  source.push(invalid.join(" "));
  out.push("    INVALID: "+translate(invalid.slice(6,-1).join(""))+",");
  for(const name of ["expect_owner","as_owner","is_owner","make_owner"]){
    const fn=item(impl.body,"fn",name),body=fn.body.join("");
    source.push(fn.tokens.join(" "));
    let text=translate(body);
    if(body==="assert_eq!(self.local_id.index(),0);self.owner")text=text.replace("!","").replace(";","; return ");
    else if(body==="ifself.local_id.index()==0{Some(self.owner)}else{None}")text="return self.local_id.index() === 0 ? Some(self.owner) : None";
    else if(body==="self.local_id.index()==0" || body==="Self{owner:OwnerId{def_id:owner},local_id:ItemLocalId::ZERO}")text="return "+text;
    else throw SyntaxError(body);
    const sig=fn.head.slice(2).join("").replace("(self)","(self: HirId)").replace("owner:LocalDefId","owner: LocalDefId").replace("->",": ").replace("Self","HirId");
    out.push("    "+sig+" { "+text+"; },");
  }
  source.push("}");
  out.push("};","");
  for(const name of ["CRATE_HIR_ID","CRATE_OWNER_ID"]){
    const i=top(t,name);
    if(t[i-1]!=="const" || t[i-2]!=="pub")throw SyntaxError(name);
    const decl=t.slice(i-2,top(t,";",i)+1);
    source.push(decl.join(" "));
    out.push("export const "+translate(decl.slice(2).join("")).replace("="," = ") );
  }
  const ts=[...out,""].join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,report,ts};
}
if(import.meta.main){
  const {target,report,ts}=await hirIdFragment();
  console.log(report);
  await Bun.write(target,ts);
}
