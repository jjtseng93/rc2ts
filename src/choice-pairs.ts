// A small mixed enum classifies borrowed input kinds. A second match
// consumes two classifications and returns unit variants of a data enum.
import {implementationItems} from "./associated-impl-syntax";
import {moduleSpec} from "./collection-graph";
import {binding} from "./flow-bindings";
import {outside,parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {implementations} from "./receiver-inputs";
import {decl,formals,members,method} from "./receiver-types";
import {stringToken} from "./record-code";
import {typeName,variants,type Variant} from "./record-fields";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {matchRows,requireShape,shape,type Capture} from "./record-repetitions";
import {sequenceDerives} from "./record-sequences";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

function options(row:Row){
  const list:Row[]=[];
  for(let i=0;i<row.length;){
    const end=outside(row,"|",i);
    need(end>i&&end!==row.length-1,"empty alternative");
    list.push(row.slice(i,end));
    i=end+1;
  }
  return list;
}
function cases(b:RecordBinding){
  const d=decl(b),open=formals(b).end;
  need(b.kind==="enum"&&d.vis==="pub"&&d.row[open]==="{","expected public enum");
  return variants(d.row.slice(open+1,-1));
}
function verify(s:RecordScope,b:RecordBinding,path:Row){
  const v=s.variant(path);
  need(v?.owner===b.owner&&v.name===b.name&&v.variant===path.at(-1),"unresolved variant");
}
function sourceTags(b:RecordBinding,keys:Row){
  const {row,start}=decl(b);
  return row.slice(start-1,formals(b).end+1).join(" ")+keys.join(", ")+", }";
}

// The input pattern may inspect the tag of a nested variant, borrow the
// first tuple field for a guard, or forward every slot to a public record.
function classifier(s:RecordScope,a:Capture,body:Row,choices:Map<string,Variant>){
  const ty=binding(s,a.input,"struct"),input=ty.owner,alias=binding(input,"TyKind","type").owner;
  const ir=alias.find(["ir","TyKind"]),root=ir?.owner;
  need(root&&input.id==="rustc_middle::ty"&&root.id==="rustc_type_ir::ty_kind","unverified type enum");
  const interner=binding(input,"TyCtxt","struct").owner.child("impl_interner");
  signature(interner,"impl<'tcx> Interner for TyCtxt<'tcx>{");
  signature(interner,"type Ty=Ty<'tcx>;");
  signature(alias,"pub type TyKind<'tcx>=ir::TyKind<TyCtxt<'tcx>>;");
  signature(alias,"impl<'tcx> Ty<'tcx>{#[inline(always)]pub fn "+a.get+"(self)->TyKind<'tcx>{");
  const kinds=cases(ir),arms=matchRows(body,6),fallback=arms?.pop();
  need(arms&&fallback?.pattern.join("")==="_"&&fallback.expr.join("")==="None","expected None default");
  const tests:Row=[],seen=new Set<string>(),payloads=new Map<string,string>();
  const take=(name:string)=>{need(!seen.has(name),"overlapping input pattern");seen.add(name);};
  let inner:RecordBinding|undefined,record:RecordBinding|undefined;
  function arm(pattern:Row){
    const v=kinds.get(pattern[2]),k=a.ns+"."+pattern[2];
    need(v&&pattern[0]===a.ns&&pattern[1]==="::"&&!v.fields,"expected borrowed kind");
    verify(s,ir!,[a.ns,v.name]);
    if(!v.tuple)need(pattern.length===3,"unit pattern");
    else if(pattern.length===6){
      need(pattern[3]==="("&&pattern[5]===")"&&(pattern[4]===".."||pattern[4]==="_"&&v.tuple.length===1),"invalid wildcard");
    }else{
      const n:Capture={ns:a.ns,id:v.name};
      requireShape(pattern,"@ns::@id(@ns::@inner::@tag(_))",n);
      const b=binding(root!,n.inner,"enum");
      need(v.tuple.length===1&&v.tuple[0].join("")===n.inner&&cases(b).get(n.tag)?.tuple?.length===1&&
        (!inner||inner.name===b.name)&&(!a.nested||a.nested===v.name)&&!seen.has(v.name),"wrong nested pattern");
      verify(s,b,[a.ns,n.inner,n.tag]);
      a.nested=v.name;inner=b;
      take(v.name+"."+n.tag);
      return "["+k+", "+a.ns+"."+n.inner+"."+n.tag+"]";
    }
    need(a.nested!==v.name,"overlapping kind");
    take(v.name);
    return k;
  }
  for(const {pattern,expr} of arms){
    const n:Capture={ns:a.ns,enum:a.enum};
    let test:string,result:string;
    if(shape(pattern,"@ns::@id(@arg,_) if @arg.@first() && @arg.@second()",n)){
      const v=kinds.get(n.id),item=v?.tuple?.[0];
      need(v?.tuple?.length===2&&item?.length===3&&item[0]==="I"&&item[1]==="::","unverified borrowed guard");
      const target=binding(input,item[2],"struct");
      signature(interner,"type "+target.name+"=ty::"+target.name+"<'tcx>;");
      for(const name of [n.first,n.second]){
        const methods=[...implementations(target)].filter(x=>!x.trait.length).flatMap(x=>[...members(x.row,x.open)]);
        need(methods.some(d=>shape(d.row.slice(d.start-1,d.row.indexOf("{")+1),"pub fn @name(self)->bool{",{name})),
          "unverified predicate on borrowed input");
      }
      take(n.id);verify(s,ir,[a.ns,n.id]);
      test=substitute("k.tag === @ns.@id && k.@id.v0.@first() && k.@id.v0.@second()",n);
      payloads.set(n.id,substitute("{ v0: { @first(): boolean; @second(): boolean }; v1: unknown }",n));
    }else if(shape(pattern,"@ns::@id(@left,@right)",n)){
      requireShape(expr,"Some(@enum::@to(@ns::@pair { @left, @right }))",n);
      need(!record&&a.pair===n.pair&&n.to===a.tuple&&n.left!==n.right,"invalid forwarded record");
      const tuple=kinds.get(n.id)?.tuple;
      need(tuple?.length===2&&tuple[0].join("")==="I::Ty"&&tuple[1].join("")==="Mutability","incorrect tuple order");
      verify(s,ir,[a.ns,n.id]);take(n.id);
      record=binding(root,n.pair,"struct");
      need(binding(input,n.pair,"type").owner===alias&&alias.find(["ir",n.pair])?.owner===root,"wrong record alias");
      signature(alias,"pub type "+n.pair+"<'tcx>=ir::"+n.pair+"<TyCtxt<'tcx>>;");
      signature(root,"pub struct "+n.pair+"<I:Interner>{pub "+n.left+":I::Ty,pub "+n.right+":Mutability,}");
      const mut=binding(root,"Mutability","enum");
      need(mut.owner.id==="rustc_ast_ir"&&[...cases(mut).keys()].join()==="Not,Mut","unresolved mutability");
      payloads.set(n.id,substitute("{ v0: @input<I>; v1: 0|1 }",a));
      a.left=n.left;a.right=n.right;
      tests.push(substitute("k.tag === @ns.@id ? Some({tag: @enum.@to, v0: {@left: k.@id.v0, @right: k.@id.v1}} as const) :",n));
      continue;
    }else{
      const tests=options(pattern).map(arm);
      test=tests.length===1&&!tests[0].startsWith("[")?"k.tag === "+tests[0]:"test(k, "+tests.join(", ")+")";
    }
    requireShape(expr,"Some(@enum::@to)",n);
    need(choices.has(n.to)&&n.to!==a.tuple,"expected classified unit");
    result=substitute("Some(@enum.@to)",n);
    tests.push(test+" ? "+result+" :");
  }
  need(inner&&record&&payloads.size===2,"incomplete nested classification");
  const names=[...kinds.keys()],nested=[...cases(inner).keys()];
  const source=[sourceTags(ir,names),sourceTags(inner,nested),decl(record).row.join(" ")].join("\n");
  const ts=["export const "+names.map((n,i)=>typeName(n)+" = "+i).join(", ")+";",
    "export const enum "+inner.name+" { "+nested.join(", ")+", }",
    "export interface "+record.name+"<Ty> { "+a.left+": Ty; "+a.right+": 0|1 }",""].join("\n");
  const spec=moduleSpec(root)+"/"+ir.name+"."+inner.name;
  checkSimilarity(spec,source,ts);
  const tag=(name:string)=>"typeof "+a.ns+"."+name;
  const inferred="{tag: "+a.ns+"."+inner.name+"; data: unknown}";
  const inputs=[...payloads.keys()];
  // Keep the borrowed tuple positions in stable, separate slots. This
  // lets the native compiler distinguish an ADT receiver from a pointer.
  function fields(key:string){
    return inputs.map(name=>name+": "+(name===key?payloads.get(name):"null")).join("; ");
  }
  const others=names.filter(n=>!payloads.has(n)&&n!==a.nested);
  const inputCode=["import type * as "+a.ns+" from "+JSON.stringify(spec)+";",
    "export type Kind<I> =",
    ...inputs.map(n=>"    | { tag: "+tag(n)+"; "+fields(n)+"; data: null }"),
    "    | { tag: "+tag(a.nested)+"; "+fields("")+"; data: "+inferred+" }",
    "    | { tag: "+others.map(tag).join(" | ")+"; "+fields("")+"; data: unknown };",
    substitute("export interface @input<I> { @get(): Kind<I> }",a),""].join("\n");
  return {tests,inputCode,root,spec,ts,key:"tags."+ir.name+"."+inner.name};
}
function grouped(row:Row,a:Capture,choices:Map<string,Variant>){
  const items=options(row).map(r=>{
    const v=choices.get(r[2]);
    need(v&&r[0]===a.enum&&r[1]==="::"&&r.slice(3).join("")===(v.tuple?"(_)":""),"wrong classification pattern");
    return typeName(r[2]);
  });
  need(new Set(items).size===items.length,"duplicate alternative");
  return items;
}

function selection(s:RecordScope,a:Capture,row:Row,choices:Map<string,Variant>){
  const open=row.indexOf("{");
  requireShape(row.slice(0,open+1),"pub fn @resolve<'@life>(@leftTy:@input<'@life>,@rightTy:@input<'@life>)->@module::@target {",a);
  const start=row.indexOf("match",open),end=groupEnd(row,start+6);
  requireShape(row.slice(open+1,start+7),
    "let @x=@enum::@make(@leftTy); let @y=@enum::@make(@rightTy); let @result=match(@x,@y){",a);
  requireShape(row.slice(end),"; @result }",a);
  const arms=matchRows(row.slice(start,end),6);
  const initial=arms?.shift(),fallback=arms?.pop();
  need(arms?.length&&initial&&fallback?.pattern.join("")==="(_,_)","expected pair match");
  requireShape(initial.pattern,"(Some(@x),Some(@y)) if @x.@predicate() && @y.@predicate()",a);
  const b=s.find([a.module,a.target]);
  need(b?.name===a.target&&b.owner.local,"unresolved result enum");
  const tags=cases(b),keys=[...tags.keys()],payloads=keys.flatMap((k,i)=>{
    const v=tags.get(k)!;return v.tuple||v.fields?[i]:[];
  });
  need(payloads.length,"expected result data enum");
  function value(r:Row){
    const v=tags.get(r[4]);
    need(r.length===5&&r[0]===a.module&&r[1]==="::"&&r[2]===a.target&&r[3]==="::"&&v&&!v.tuple&&!v.fields,
      "expected unit result");
    verify(s,b!,[a.module,a.target,v.name]);
    return a.module+"."+a.target+"."+typeName(v.name);
  }
  const lines=[substitute("        [Some, Some, (@x, @y) => @enum.@predicate(@x) && @enum.@predicate(@y), ",a)+value(initial.expr)+"],"];
  for(const {pattern,expr} of arms){
    need(pattern[0]==="("&&groupEnd(pattern,0)===pattern.length,"expected pair");
    const pair=parts(pattern.slice(1,-1));
    need(pair.length===2,"expected two optional values");
    const cases=pair.map(p=>{
      need(p[0]==="Some"&&p[1]==="("&&groupEnd(p,1)===p.length,"expected Some");
      const args=grouped(p.slice(2,-1),a,choices).map(k=>a.enum+"."+k);
      return "Some("+(args.length===1?args[0]:"["+args.join(", ")+"]")+")";
    });
    lines.push("        ["+cases.join(", ")+", "+value(expr)+"],");
  }
  const call=fallback.expr,text=stringToken(call[3]);
  need(call[0]===a.bug&&call[1]==="!"&&call[2]==="("&&call.slice(4).join("")===","+a.leftTy+","+a.rightTy+")"&&
    text&&/^[^{}]*\{:\?\}[^{}]*\{:\?\}[^{}]*$/.test(text),"unsupported fallback");
  const owner=binding(s,a.bug,"macro").owner;
  need(owner.id==="rustc_span::macros"&&a.bug==="bug","unknown failure macro");
  signature(owner,"$crate::macros::bug_impl(None,std::format_args!($($arg)+),Location::caller())");
  const source=sourceTags(b,keys),spec=moduleSpec(b.owner)+"/units/"+b.name;
  const ts=["export enum "+b.name+" { "+keys.map(typeName).join(", ")+", }",
    'import { units } from "@rc2ts/compat";',
    "export const unit = units("+[b.name,...payloads].join(", ")+");",
    "export type "+b.name+"Unit = ReturnType<typeof unit>;",""].join("\n");
  checkSimilarity(spec,source,ts);
  return {lines,owner:b.owner,spec,ts,key:"units."+b.name,message:JSON.stringify(text)};
}

export function choicePairs(tokens:Row,index:()=>RecordIndex){
  if(!["enum","impl","Some","None","match","if","&&","self","bug"].every(t=>tokens.includes(t)))return;
  const p=implementationItems(tokens,["enum","impl","fn"]);
  if(!p||p.items.map(i=>i.kind).join()!=="enum,impl,fn"||p.groups.length!==3)return;
  const [e,m,r]=p.items,a:Capture=Object.create(null);
  const d=e.d,open=d.row.indexOf("{");
  if(!shape(d.row.slice(d.start,open+1),"enum @enum<'@life>{",a))return;
  const choices=variants(d.row.slice(open+1,-1)),all=[...choices.values()],payload=all.filter(v=>v.tuple);
  if(payload.length!==1||payload[0].tuple!.length!==1||all.some(v=>v.fields)||
    !shape(payload[0].tuple![0],"@ns::@pair<'@life>",a))return;
  a.tuple=payload[0].name;
  const io=m.d.row.indexOf("{");
  if(!shape(m.d.row.slice(0,io+1),"impl<'@life> @enum<'@life>{",a))return;
  const impl=[...members(m.d.row,io)],f=impl[0]&&method(impl[0]),h=impl[1]&&method(impl[1]);
  if(impl.length!==2||!f?.body||!h?.body||!shape(impl[0].row.slice(0,-f.body.length-1),
    "pub fn @make(@arg:@input<'@life>)->Option<@enum<'@life>>{",a))return;
  requireShape(f.body.slice(0,7),"match @arg.@get(){",a);
  requireShape(impl[1].row.slice(0,-h.body.length-1),"pub fn @predicate(self)->bool{",a);
  const guards=matchRows(h.body,2);
  need(h.body[1]==="self"&&guards?.length===2&&guards[0].expr.join("")==="true"&&guards[1].expr.join("")==="false",
    "expected positive and negative tag groups");
  const labels=guards.map(g=>grouped(g.pattern,a,choices));
  need(new Set(labels.flat()).size===choices.size&&labels.flat().length===choices.size,"incomplete predicate");
  const ctx=index(),s=ctx.scope;
  need(d.vis==="pub"&&!m.d.vis&&!m.d.attrs.length&&!r.d.attrs.length&&s.primitive("bool")&&
    ["Some","None","Option"].every(k=>s.prelude(k)),"unexpected attributes or option binding");
  sequenceDerives(s,d.attrs,new Set());
  const input=classifier(s,a,f.body,choices);
  a.bug=p.groups[0][0].local;
  const result=selection(s,a,r.d.row,choices);
  const order=p.groups.flat().map(u=>u.local);
  need(order.join()===[a.bug,a.module,a.ns,a.input].join()&&p.groups.flat().every(u=>!u.glob&&s.find(u.path)?.name===u.local),
    "unexpected imports");
  const names=[...order,a.enum,a.resolve,"Option","Some","None","select","match","test","k","self",a.life];
  need(new Set(names.map(typeName)).size===names.length&&![a.arg,a.x,a.y,a.leftTy,a.rightTy,a.result].some(t=>names.includes(t))&&
    new Set([a.x,a.y,a.leftTy,a.rightTy,a.result]).size===5&&new Set([...choices.keys(),a.make,a.predicate]).size===choices.size+2,
    "shadowed pair identifier");
  const imports=ctx.relative(s,"imports"),extra=ctx.inputs(s,input.inputCode);
  for(const dep of [result,{...input,owner:input.root}])ctx.provide(dep.owner,dep.key,dep.ts,dep.spec);
  ctx.provide(s,"imports",[
    'export { bug, type Option, Some, None, nestedTag as test, pairs as match, select } from "@rc2ts/compat";',
    "export * as "+a.module+" from "+JSON.stringify(result.spec)+";",
    "export * as "+a.ns+" from "+JSON.stringify(input.spec)+";",
    "export type { "+a.input+" } from "+JSON.stringify(extra)+";",""].join("\n"),imports);
  const out=["import { "+[...order,"Option","Some","None","test","match","select"].join(", ")+" } from "+JSON.stringify(imports)+";",""];
  const emit=(text:string)=>out.push(substitute(text,a));
  const tuple=all.indexOf(payload[0]);
  out.push(...p.notes(m.at));
  emit("export type @enum<@life> = "+all.flatMap((v,i)=>v.tuple?[]:[i]).join("|")+" | {tag:"+tuple+", v0:@ns.@pair<@input<@life>>};");
  emit("export const @enum = {");
  for(const [i,v] of all.entries())out.push("    "+typeName(v.name)+": "+i+",");
  out.push(...p.notes(m.at+io+1+impl[0].row.length).map(t=>"    "+t));
  emit("    @make<@life>(@arg: @input<@life>): Option<@enum<@life>> {");
  emit("        let k = @arg.@get();");
  out.push("        return "+input.tests.join("\n            "),"            None;","    },");
  out.push(...p.notes(r.at).map(t=>"    "+t));
  emit("    @predicate<@life>(self: @enum<@life>): boolean {");
  const groups=labels.map((list,i)=>"["+list.map(k=>a.enum+"."+k).join(", ")+"], "+guards[i].expr[0]);
  out.push("        return select(self, "+groups.join(",\n            ")+");","    },","} as const;","");
  out.push(...p.notes(Infinity));
  emit("export function @resolve<@life>(@leftTy: @input<@life>, @rightTy: @input<@life>): @module."+a.target+"Unit {");
  emit("    let @x = @enum.@make(@leftTy);");
  emit("    let @y = @enum.@make(@rightTy);");
  emit("    let @result = match(@x, @y,");
  out.push(...result.lines,"    ) ?? "+a.bug+"("+result.message+", "+a.leftTy+", "+a.rightTy+");");
  emit("    return @module.unit(@result);");
  return [...out,"}",""].join("\n");
}
