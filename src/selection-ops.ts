// Bitwise operators over a finite enum may select a whole operand with
// an @ pattern. Resolve each trait and prove coverage before emitting
// the ordered match table, including the result binding for every row.
import {basename} from "node:path";
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {definition,distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {arms} from "./query-patterns";
import {memberName,typeName} from "./record-fields";
import {shape,requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

type Notes=(end:number)=>Row;
function parse(entry:Entry,notes:Notes){
  const row=entry.d.row,c=new MethodSyntax(row),a:Capture={};
  c.need("#");
  need(shape(c.group("["),"derive(Copy,Clone,Debug,PartialEq,Eq)"),"copyable selector");
  c.need("pub","(","crate",")","enum");
  const name=typeName(c.take()),variants=new Set<string>(),lines=[...notes(entry.at+1),"export type "+name+" = ops.Enum<{"];
  let offset=entry.at+row.length-c.rest().length+1;
  for(const item of parts(c.group("{"))){
    const key=memberName(item[0]);
    need(!variants.has(key)&&key!=="constructor"&&key!=="type","duplicate selector");
    variants.add(key);
    lines.push(...notes(offset+1));
    if(item.length===1)lines.push("    "+key+": null,");
    else{
      need(!a.record,"multiple payload variants");
      requireShape(item,"@record { @span: Span, @note: Option<&'static str>, }",a);
      distinct([a.span,a.note,"kind","pattern"]);
      const split=offset+item.indexOf(",")+1;
      lines.push("    "+key+": {",...notes(split),"        "+a.span+": Span,",...notes(offset+item.length),
        "        "+a.note+": Option<Static<str>>","    },");
    }
    offset+=item.length+1;
  }
  c.done();
  need(a.record,"no payload variant");
  lines.push("}>;","","export const "+name+" = Self,");
  return {a,name,variants,lines};
}

function constructors(module:string,model:ReturnType<typeof parse>){
  const {name,variants,a:{record,span,note}}=model,keys=[...variants];
  const tag=JSON.stringify(record);
  const fields=span+": null, "+note+": null";
  const types=keys.map(k=>k+": "+(k===record?"typeof "+k:'Extract<Self, { kind: "'+k+'" }> & { '+fields+' }'));
  const values=keys.map(k=>k===record?k:k+': { kind: "'+k+'", '+fields+' } as const');
  return `import { pair_ops as api } from "@rc2ts/collections";
export import ops = api.ops;
export const { x, _, match, matches, impl } = api;
export type { str, bool, Option } from "@rc2ts/compat";
export type Static<T> = T;
export type Span = bigint;
export type Self = import("./${module}").${name};

type Fields = Omit<Extract<Self, { kind: ${tag} }>, "kind">;
function ${record}(fields: Fields): Extract<Self, { kind: ${tag} }>;
function ${record}(fields: Record<string, never>): { kind: ${tag} };
function ${record}(fields: Fields | Record<string, never>) {
    return { kind: ${tag} as const, ${span}: fields.${span}, ${note}: fields.${note} }
}

export const Self: { readonly type?: Self, ${types.join(", ")} } = {
    ${values.join(",\n    ")},
};
`;
}

function operand(row:Row,id:string,model:ReturnType<typeof parse>){
  const c=new MethodSyntax(row);
  if(c.accept("_")){c.done();return {text:"_",bound:false,tag:""};}
  const bound=c.accept(id);
  if(bound&&!c.accept("@")){c.done();return {text:"x",bound,tag:""};}
  c.need("Self","::");
  const tag=c.take();
  need(model.variants.has(tag),"undefined pair variant "+tag);
  const record=tag===model.a.record;
  if(record)c.need("{","..","}");
  c.done();
  const test="Self."+tag+(record?"({})":"");
  return {text:bound?"x("+test+")":test,bound,tag};
}

function operator(entry:Entry,model:ReturnType<typeof parse>,notes:Notes){
  const {row}=entry.d,c=new MethodSyntax(row),lines=notes(entry.at+1);
  c.need("impl","ops","::");
  const trait=c.take();
  need(trait==="BitAnd"||trait==="BitOr","binary operator");
  const short=trait.slice(3),method=trait.toLowerCase();
  c.need("for",model.name,"{","type","Output","=","Self",";","fn",method,"(","self",",");
  const other=typeName(c.take());
  distinct([other,"self","Self","match","x"]);
  c.need(":","Self",")","->","Self","{","match","(","self",",",other,")");
  lines.push(short+" = impl(ops."+trait+".for("+model.name+"), {","    Output: Self,",
    "    "+method+"(self, "+other+": Self): Self {","        return match(self, "+other+",");
  let offset=entry.at+row.length-c.rest().length+1;
  const matrix=Array.from(model.variants,l=>Array.from(model.variants,r=>({l,r,hit:false}))).flat();
  for(const arm of arms(c.group("{"))){
    const [id]=arm.body;
    need(arm.body.length===1&&typeName(id)===id&&id!=="Self"&&id!=="self","whole operand result");
    for(const row of arm.patterns){
      const pair=new MethodSyntax(row),args=parts(pair.group("("));pair.done();
      need(args.length===2,"pair selector");
      const [l,r]=args.map(p=>operand(p,id,model));
      need(l.bound!==r.bound,"ambiguous whole operand");
      for(const item of matrix)if((!l.tag||item.l===l.tag)&&(!r.tag||item.r===r.tag))item.hit=true;
      lines.push(...notes(offset+1),"            ["+l.text+", "+r.text+", x],");
      offset+=row.length+1;
    }
    offset+=arm.body.length+1;
  }
  c.need("}","}");c.done();
  need(matrix.every(t=>t.hit),"incomplete pair selector");
  lines.push("        )","    }","}),");
  return {trait,lines};
}

function assignment(entry:Entry,name:string,notes:Notes,traits:Set<string>){
  const trait=entry.d.row[3]?.replace(/Assign$/,"");
  need(traits.delete(trait),"unimplemented assignment operator");
  const method=trait.toLowerCase(),short=trait.slice(3),op=trait==="BitAnd"?"&":"|";
  const a:Capture={};
  requireShape(entry.d.row,`impl ops::${trait}Assign for ${name}{
    fn ${method}_assign(&mut self,@rhs:Self){*self=*self ${op} @rhs;}}`,a);
  distinct([a.rhs,"self",short]);
  return [...notes(entry.at+1),short+"Eq = impl(ops."+trait+"Assign.for("+name+"), {",
    "    "+method+"_assign(self, "+a.rhs+": Self) {","        self.v = "+short+"."+method+"(self.v, "+a.rhs+")",
    "    }","})"+(traits.size?",":";")];
}

export function selectionOps(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["BitAnd","BitOr","BitAndAssign","BitOrAssign","enum","matches","@","Span"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["enum","impl"]);
  need(plan?.items.map(t=>t.kind).join()==="enum,impl,impl,impl,impl,impl","selector implementations");
  const ctx=resolve.recordIndex(),s=ctx.scope,module=basename(s.file,".rs"),{groups,items,notes}=plan;
  const [ops,span]=groups.flat();
  need(groups.flat().length===2&&ops.local==="ops"&&ops.path.join("::")==="std::ops"&&s.find(["ops"])?.external==="core::ops"&&
    span.local==="Span"&&span.path.join("::")==="rustc_span::Span"&&
    ["Copy","Clone","Debug","PartialEq","Eq","Option","None","matches"].every(t=>s.prelude(t))&&
    s.primitive("str")&&s.primitive("bool"),"copyable operand imports");
  signature(definition(s,"Span","struct","rustc_span::span_encoding"),"pub struct Span(u64);");
  for(const name of ["BitAnd","BitOr","BitAndAssign","BitOrAssign"]){
    const b=s.find(["ops",name]);
    need(b?.kind==="trait"&&b.external==="core::ops::bit::"+name,"operator identity "+name);
  }
  const model=parse(items[0],notes),{name,a,variants}=model,traits=new Set<string>();
  const lines=['import { ops, Span, Self, Option, Static, str, bool, match, x, _, impl, matches } from "./'+module+'.ops";',"",...model.lines];
  for(const item of items.slice(1,3)){
    const op=operator(item,model,notes);
    traits.add(op.trait);lines.push(...op.lines);
  }
  for(const item of items.slice(3,5))lines.push(...assignment(item,name,notes,traits));
  const tail=items[5];
  requireShape(tail.d.row,`impl ${name}{
    pub(super)fn @create(@span:Span)->${name}{${name}::@record{@span,@note:None}}
    pub(super)fn @check(self)->bool{matches!(self,${name}::@unit|${name}::@record{..})}}`,a);
  need(variants.has(a.unit)&&a.unit!==a.record,"selector predicate");
  distinct([name,a.create,a.check,"And","Or","AndEq","OrEq","Span","Self","Option","Static","str","bool","ops","x","match","matches","impl"]);
  distinct([a.record,"Fields","Self","api","Record","ops","x","match","matches","impl"]);
  distinct([a.span,name]);
  distinct([module]);
  lines.push("",...notes(tail.at+tail.d.row.lastIndexOf("pub")),"export function "+a.create+"("+a.span+": Span): "+name+" {",
    "    return "+name+"."+a.record+"({ "+a.span+", "+a.note+": null })","}","",...notes(Infinity),
    "export function "+a.check+"(self: Self): bool {","    return matches(self, "+name+"."+a.unit+", "+name+"."+a.record+"({}))","}","");
  ctx.provide(s,"ops",constructors(module,model));
  return lines.join("\n");
}
