import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {macroUses} from "./mbe-fragment";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok{
  if(!ok)throw SyntaxError("不支援的 THIR 定義 "+t.slice(0,50).join(" "));
}
function ty(t:Tokens){
  if(!t.length)return "";
  const value=t.join("").replaceAll("'tcx","tcx").replaceAll("::",".").replaceAll(",",", ");
  check(/^[\w., <>[\]]+$/.test(value),t);
  return value;
}
function fields(t:Tokens){
  let start=0,depth=0;
  const fields:string[]=[];
  for(let i=0;i<=t.length;i++){
    if(t[i]==="<")depth++;
    if(t[i]===">")depth--;
    if(!depth && (t[i]==="," || i===t.length)){
      if(t[start]==="pub")start++;
      if(i>start){
        check(t[start+1]===":",t.slice(start,i));
        fields.push(t[start]+": "+ty(t.slice(start+2,i)));
      }
      start=i+1;
    }
  }
  check(!depth,t);
  return fields;
}

export async function thirFragment(input?:string){
  const path="rustc_middle/src/thir",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text());
  const source=macroUses(t,["hir","IndexVec","UnrollAttr","HirId","Span","region","FnSig","Ty","FxIndexMap","ThinVec","CanonicalUserType"]);
  const out=['import { hir, ExprVec, IndexVec, UnrollAttr, HirId, Span, region, FnSig, Ty, FxIndexMap, ThinVec, CanonicalUserType, Option, Box, Pat, bool, Id } from "'+modulePath(target,resolve(import.meta.dir,"thir"))+'";',""];
  const macro=item(t,"macro_rules","!"),rule=macro.body;
  check(macro.head.includes("thir_with_elements"),macro.head);
  const expansion=rule.slice(rule.indexOf("=>",groupEnd(rule,0))+2,-1);
  const args=parts(item(t,"thir_with_elements","!").body);
  const entries=args.map(a=>{
    check(a[1]===":" && a[3]==="=>" && a.at(-2)==="=>",a);
    return {name:a[0],id:a[2],value:a.slice(4,-2)};
  });
  // Expand the two repetitions used in the struct and its constructor.
  function expand(body:Tokens){
    const at=body.indexOf("$"),end=groupEnd(body,at+1);
    check(at>=0 && body[end]==="*",body);
    const pattern=body.slice(at+2,end-1);
    const expanded=entries.flatMap(({name,id,value})=>pattern.flatMap((token,i)=>{
      if(token==="$")return [];
      if(pattern[i-1]!=="$")return [token];
      if(token==="name")return [name];
      if(token==="id")return [id];
      check(token==="value",pattern);
      return value;
    }));
    return [...body.slice(0,at),...expanded,...body.slice(end+1)];
  }
  for(const {id} of entries){
    source.push("pub struct "+id+" {}");
    out.push("export type "+id+' = Id<"'+id+'">;');
  }
  const def=item(expansion,"struct","Thir"),impl=item(expansion,"impl","Thir"),init=item(impl.body,"fn","new");
  const data=expand(def.body),newBody=expand(init.body);
  source.push([...def.head,"{",...data,"}",...impl.head,"{",...init.head,"{",...newBody,"} }"].join(" "));
  const values=parts(newBody.slice(2,-1));
  check(values.length===entries.length+2 && values[0].join("")==="body_type",newBody);
  out.push("","export interface Thir<tcx> {",...fields(data).map(f=>"    "+f+","),"}","",
    "export const Thir = {","    new<tcx>(body_type: BodyTy<tcx>): Thir<tcx> {","        return {");
  for(const value of values){
    check(value.length===1 || /^\w+:(FxIndexMap::default|IndexVec::new)\(\)$/.test(value.join("")),value);
    const init=value.join("").replace(":",": ").replace("::",".");
    out.push("            "+(value[0]==="exprs"?init.replace("IndexVec.new","ExprVec.new"):init)+",");
  }
  out.push("        };","    }","};","");
  function record(name:string){
    const def=item(t,"struct",name);
    source.push(def.tokens.join(" "));
    out.push("export interface "+name+ty(def.head.slice(3))+" {",...fields(def.body).map(f=>"    "+f+","),"}","");
  }
  function enumeration(name:string,tags:string[]){
    const def=item(t,"enum",name),wanted=new Set(tags);
    const selected=parts(def.body).filter(v=>wanted.delete(v[0]));
    check(!wanted.size,[...wanted]);
    source.push([...def.head,"{",...selected.flatMap(v=>[...v,","]),"}"].join(" "));
    out.push("export type "+name+ty(def.head.slice(3))+" =");
    for(const v of selected){
      const payload=v[1]==="{"?fields(v.slice(2,-1)):v[1]==="("?["data: "+ty(v.slice(2,-1))]:[];
      out.push("    | { "+['tag: "'+v[0]+'"',...payload].join(", ")+" }");
    }
    out[out.length-1]+=";";
    out.push("");
  }
  enumeration("BodyTy",["Const","Fn","GlobalAsm"]);
  record("Param");
  record("Block");
  enumeration("BlockSafety",["Safe","BuiltinUnsafe","ExplicitUnsafe"]);
  record("Stmt");
  enumeration("StmtKind",["Expr"]);
  record("Expr");
  enumeration("ExprKind",["Scope","Call","Block","Literal","ZstLiteral"]);
  const alias=top(t,"UserTy"),end=top(t,";",alias);
  check(t[alias-1]==="type" && t[alias+5]==="=",t.slice(alias-1,end));
  source.push(t.slice(alias-1,end+1).join(" "));
  out.push("type UserTy<tcx> = "+ty(t.slice(alias+6,end))+";","");
  record("Arm");
  const ts=out.join("\n");
  const report=checkSimilarity(path+".rs 展開後片段",source.join("\n"),ts);
  return {target,ts,report};
}
if(import.meta.main){
  const {target,ts,report}=await thirFragment();
  console.log(report);
  await Bun.write(target,ts);
}
