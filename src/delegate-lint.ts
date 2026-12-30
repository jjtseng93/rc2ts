// A read-only lint can forward its two inputs to a translated free function.
// Verify the concrete callable, its Rust source, and the shared pass contract
// separately. A type-only projection cannot satisfy the call.
import {implementationItems} from "./associated-impl-syntax";
import {ensure} from "./body-inputs";
import {sameRow} from "./body-obligations";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {lintTrait} from "./mir-lints";
import {find,same} from "./query-contract";
import {bind,decl,equal,members,method,resolve} from "./receiver-types";
import {pathAt,typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {metadata,shape,type Capture} from "./record-repetitions";
import {groupEnd,rustTokens} from "./rust";
import type {Use} from "./use";

function callee(ctx:RecordIndex,path:Row,a:Capture){
  const s=ctx.scope,b=s.find(path);
  ensure(b?.owner.local&&b.kind==="fn"&&b.owner!==s&&ctx.verifyValueExport,"missing lint provider");
  ctx.verifyValueExport(path,b);
  const d=decl(b),f=method(d);
  ensure(f?.body?.length&&f.name===b.name&&!f.receiver&&!f.predicates.length&&!f.result.length&&
    f.params.length===2&&f.params[0].name!==f.params[1].name&&d.row[d.start]==="fn"&&
    s.accessible(b.owner,d.vis)&&metadata(d.attrs)&&f.generics.length===1&&
    f.generics[0].length===2&&f.generics[0][0]==="'"&&f.params[1].type[1]!=="'",
    "incompatible lint provider");
  const life=["'",a.life],vars=bind([life]),args=bind(f.generics,[resolve(s,life,vars)]);
  const expected=[[a.cxTy,"<",...life,">"],["&",a.bodyType,"<",...life,">"]];
  const signature=f.params.map(({name,type},i)=>{
    ensure(equal(resolve(s,expected[i],vars),resolve(b.owner,type,args)),"lint argument mismatch");
    const p=pathAt(type,i);
    ensure(p.path.length&&p.path[0]&&type[p.end]==="<","missing lint argument lifetime");
    return typeName(name)+": "+p.path.map(typeName).join(".");
  });
  // This provider family represents its erased lifetimes in the caller's
  // type parameters. The body and context stay tied to the same region.
  const header="export function "+typeName(b.name)+"("+signature.join(", ")+") {";
  ensure(ctx.recordExport?.(b.owner,b.name,header),"unverified executable lint provider");
  const code=ctx.load(b.owner),offsets:number[]=[];
  ensure(code,"missing lint provider body");
  const row=rustTokens(code,false,offsets);
  let found=0;
  for(let i=0;i<row.length;i++){
    if(row[i]==="export"&&code.startsWith(header,offsets[i])){
      const start=row.indexOf("{",i);
      ensure(start>=0&&groupEnd(row,start)>start+2&&!["throw","return"].includes(row[start+1]),
        "empty lint provider body");
      found++;
    }
    if(["{","(","["].includes(row[i]))i=groupEnd(row,i)-1;
  }
  ensure(found===1,"ambiguous lint provider");
  return b;
}

function slots(ctx:RecordIndex,uses:Use[],a:Capture,path:Row,qualified:boolean){
  const s=ctx.scope,lint=find(s,"crate::"+a.trait);
  if(!qualified)same(s,a.trait,lint);
  const key=typeName(path[0]),names=[key,a.cxTy,a.bodyType,...qualified?[]:[a.trait]];
  ensure(new Set([...names,a.unit]).size===names.length+1&&a.cx!==a.body&&
    ![a.cx,a.body].includes(key),"shadowed lint binding");
  const used=new Map<string,string>();
  for(const u of uses){
    const keys=names.filter(id=>u.glob?[a.cxTy,a.bodyType].includes(id)&&
      !uses.some(x=>!x.glob&&x.local===id)&&sameBinding(s.find([...u.path,id]),find(s,id)):u.local===id);
    ensure(keys.length,"unused lint import");
    for(const name of keys){
      const source=u.glob?[...u.path,name]:u.path;
      const b=s.find(source);
      ensure(!used.has(name)&&b?.owner.local&&sameBinding(b,find(s,name)),"invalid lint import "+name);
      used.set(name,name===a.trait?name:source.join("$"));
    }
  }
  ensure(used.size===names.length&&new Set(used.values()).size===used.size,"incomplete lint imports");
  if(qualified)used.set(a.trait,a.trait);
  const trait=decl(lint),start=trait.row.indexOf("{",trait.start);
  const methods=[...members(trait.row,start)];
  ensure(methods.length===2&&methods[0].row.slice(0,3).join(" ")==="fn name ("&&
    shape(methods[1].row,"fn @run(&self,@x:@cxTy<'@r>,@y:&@bodyType<'@r>);",
      {run:a.run,cxTy:a.cxTy,bodyType:a.bodyType}),"unexpected lint trait");
  return {used,lint,key};
}

export function delegateLint(tokens:Row,get:()=>RecordIndex,strict=false){
  if(!tokens.includes("run_lint")||!tokens.includes("MirLint"))return;
  try{
    const p=implementationItems(tokens,["struct","impl"]);
    if(!p||p.items.map(e=>e.kind).join()!=="struct,impl")return;
    const [unit,impl]=p.items,{row}=impl.d,a:Capture=Object.create(null);
    if(!shape(unit.d.row,"pub(super) struct @unit;",a))return;
    const at=row.indexOf("{",row.indexOf("{")+1)+1;
    if(!at)return;
    const {path,end}=pathAt(row,at),qualified=row[5]==="crate";
    if(!shape([...row.slice(0,at),"target",...row.slice(end)],
      "impl<'@life> "+(qualified?"crate::":"")+"@trait<'@life> for @unit {"+
      "fn @run(&self,@cx:@cxTy<'@life>,@body:&@bodyType<'@life>){target(@cx,@body);}}",a))return;
    for(const id of [...path,a.unit,a.cxTy,a.bodyType,a.cx,a.body,a.trait])typeName(id);
    ensure(a.run==="run_lint"&&a.trait==="MirLint"&&a.cxTy==="TyCtxt"&&a.bodyType==="Body",
      "unexpected lint method");
    const ctx=get(),s=ctx.scope;
    ensure(sameRow(s.source().tokens,tokens.filter(t=>!t.startsWith("//"))),"unindexed lint source");
    const {used,lint,key}=slots(ctx,p.groups.flat(),a,path,qualified);
    const dep=callee(ctx,path,a);
    const base=lintTrait(ctx,lint,a),spec=ctx.link(dep.owner);
    const life="<$"+a.life+">",cx=used.get(a.cxTy)!,body=used.get(a.bodyType)!,fn=used.get(key)!;
    const value=path.slice(1).reduceRight((v,k)=>"{ "+k+": "+v+" }","invoke");
    ctx.provide(s,"api",[
      'import { '+a.trait+' as Base } from '+JSON.stringify(base)+';',
      'import { '+dep.name+' as invoke } from '+JSON.stringify(spec)+';',
      'export const '+fn+' = '+value+';',
      'export type '+cx+life+' = Parameters<typeof invoke>[0];',
      'export type '+body+life+' = Parameters<typeof invoke>[1];',
      'export abstract class '+a.trait+life+' extends Base<'+cx+life+', '+body+life+'> {}',""
    ].join("\n"));
    const bindings=Array.from(used,([local,name])=>local===name?name:name+" as "+local);
    return [...p.notes(unit.at),'import { '+bindings.join(", ")+' } from '+JSON.stringify(ctx.relative(s,"api"))+';',
      "","export class "+a.unit+life+" extends "+a.trait+life+" {",
      '    readonly type_name = "'+a.unit+'";',...p.notes(impl.at+at),
      "    "+a.run+"("+a.cx+": "+a.cxTy+life+", "+a.body+": "+a.bodyType+life+") {",
      "        "+path.join(".")+"("+a.cx+", "+a.body+");",
      "    }","}",...p.notes(Infinity),""].join("\n");
  }catch(e){if(strict||!(e instanceof SyntaxError))throw e;}
}
