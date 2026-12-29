import {parts,type Row} from "./item-syntax";
import {inside,read} from "./choice-head";
import {pointerClass} from "./function-pointer";
import {typeName} from "./record-fields";
import {groupEnd,tsName} from "./rust";
import {need} from "./traversal-model";
import {checkSimilarity} from "./similarity";
import type {RecordIndex} from "./record-index";

// Only references passed through to callbacks are lowered here. They retain
// the caller's original type and identity, including the mutable encoder.
function argument(row:Row){
  const value=row.join("");
  switch(value){
    case "()":return "void";
    case "bool":case "u32":case "DefId":case "DefPathHash":case "CrateNum":case "LocalDefId":
    case "ExpnHash":case "ExpnId":case "StableCrateId":return value;
    case "mir::ConstValue":case "rustc_span::Symbol":case "crate::ty::ScalarInt":case "ty::ScalarInt":case "Option<DefId>":
    case "DenseBitSet<mir::BasicBlock>":case "Option<mir::DestructuredConstant<'tcx>>":
    case "&mutCacheEncoder<'tcx>":case "Ty<'tcx>":case "crate::ty::Instance<'tcx>":case "ty::Instance<'tcx>":
    case "ty::TypingEnv<'tcx>":case "mir::Body<'tcx>":case "&mir::Body<'tcx>":
      return value.replace(/^(&mut|&|crate::)/,"").replaceAll("::",".").replace("'tcx","$tcx");
    case "Option<Box<dynFn(mir::PassWhere,&mutdynio::Write)->io::Result<()>>>":
      return "Option<Box<(p:mir.PassWhere, w:io.Write) => io.Result<void>>>";
    default:throw SyntaxError("unsupported function pointer type "+value);
  }
}

export function pointerMembers(fallback:string,body:Row,base=0,notes:(n:number)=>Row=()=>[]){
  const signatures:Row=[],methods:Row=[],fields:Row=[],defaults:Row=[],classes:Row=[];
  const rust={methods:[] as Row,fields:[] as Row,defaults:[] as Row};
  const seen=new Set<string>();
  for(let pos=0;pos<body.length;){
    const start=pos,end=groupEnd(body,pos+2),semi=body.indexOf(";",end);
    need(body[pos]==="hook"&&body[pos+2]==="("&&body[end]==="->"&&semi>end,"function pointer declaration");
    const name=typeName(body[pos+1]),n=seen.size;
    need(!seen.has(name)&&!["constructor","hooks","default","clone","prototype"].includes(name),"distinct hook");
    seen.add(name);
    const params=parts(inside(body.slice(pos+2,end),"(")).map(r=>{
      const p=read(r,"@id:@@@type");
      const id=tsName(p.id[0]);
      need(id===p.id[0]&&id!=="self"&&id!=="_"&&id!==fallback,"pointer parameter");
      return {id,type:argument(p.type),row:r.join(" ")};
    });
    const args=params.map(p=>p.id),names=args.length?", "+args.join(", "):"";
    need(new Set(args).size===args.length,"distinct arguments");
    const input=params.map(p=>p.id+": "+p.type).join(", ");
    const output=body.slice(end+1,semi),result=argument(output);
    signatures.push(...notes(base+start+1),`${name}(${input}): ${result};`);
    methods.push(`    ${name}(${input}): ${result} {
        return this.hooks.${name}.invoke(this${names})
    }`);
    fields.push(`    ${name}: S.F${n}<<$tcx>(self:TyCtxt<$tcx>${input?", "+input:""}) => ${result}>`);
    defaults.push(`        this.${name} = new S.F${n}((_${names}) => ${fallback}(${JSON.stringify(name)}), copy?.${name})`);
    classes.push(pointerClass(n,input,result,names));
    // Produce the corresponding Rust expansion separately from the TS
    // renderer. Commas are supplied by the repetitions in the matched rule.
    const out=output.join(" ");
    rust.methods.push(`pub fn ${name}(self,${params.map(p=>p.row+",").join("")})->${out}{
      (self.hooks.${name})(self,${args.map(a=>a+",").join("")})}`);
    rust.fields.push(`pub ${name}:for<'tcx> fn(TyCtxt<'tcx>,${params.map(p=>p.row+",").join("")})->${out},`);
    rust.defaults.push(`${name}:|_,${args.map(a=>a+",").join("")}|${fallback}(stringify!(${name}))`);
    pos=semi+1;
  }
  need(seen.size,"empty dispatch table");
  return {signatures,methods,fields,defaults,classes,rust};
}

export function pointerExpansion(ctx:RecordIndex,macro:string,provider:string,fallback:string,body:Row,
  base:number,notes:(n:number)=>Row,imports:string){
  const s=ctx.scope,{signatures,methods,fields,defaults,classes,rust}=pointerMembers(fallback,body,base,notes);
  const source=`impl<'tcx> TyCtxt<'tcx>{${rust.methods.join("\n")}}
pub struct ${provider}{${rust.fields.join("\n")}}
impl Default for ${provider}{fn default()->Self{${provider}{${rust.defaults.join(",")}}}`;
  const api=ctx.relative(s,"api");
  const code=`import type {${imports}} from "${api}"
import * as S from "${ctx.relative(s,"slots")}"
import type {${macro}} from "${ctx.relative(s)}"

export class TyCtxt<$tcx> implements ${macro}<$tcx> {
    constructor(readonly hooks: Hooks) {}
${methods.join("\n")}
}

export class Hooks {
${fields.join("\n")}
    constructor(${fallback}: (name:string)=>never, copy?: Hooks) {
${defaults.join("\n")}
    }
}
`;
  checkSimilarity(s.id+"::"+macro,source,code);
  ctx.provide(s,"slots",`import type {${imports}} from "${api}"
import type {TyCtxt} from "${ctx.relative(s,"expand")}"
`+classes.join("\n")+"\n");
  ctx.provide(s,"expand",code);
  return signatures;
}
