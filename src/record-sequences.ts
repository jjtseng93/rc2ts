// Records describing a sequence of typed steps. Accessors can read the
// final type, the preceding type and the types at selected unit steps.
import {implementationItems} from "./associated-impl-syntax";
import {binding} from "./flow-bindings";
import {metadataAttribute} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {ProjectionImports} from "./projection-imports";
import {formals,members} from "./receiver-types";
import {pathAt,typeName,variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

const derives=new Map([
  ["StableHash","[StableHash,attributes(stable_hash)]=>stable_hash::stable_hash_derive"],
  ["TyEncodable","[TyEncodable]=>serialize::type_encodable_derive"],
  ["TyDecodable","[TyDecodable]=>serialize::type_decodable_derive"],
  ["TypeFoldable","[TypeFoldable,attributes(type_foldable)]=>type_foldable::type_foldable_derive"],
  ["TypeVisitable","[TypeVisitable,attributes(type_visitable)]=>type_visitable::type_visitable_derive"]
]);

// These derives add independent trait impls. Accept only the compiler's
// own derives on the supported record layouts. None of the methods below
// invoke a derived operation, and none are exported on their behalf.
export function sequenceDerives(s:RecordScope,attrs:Row[],used:Set<string>){
  for(const attr of attrs){
    if(metadataAttribute(attr))continue;
    need(attr[0]==="derive"&&attr[1]==="("&&groupEnd(attr,1)===attr.length,"sequence attribute");
    const seen=new Set<string>();
    for(const [key,...rest] of parts(attr.slice(2,-1))){
      need(!seen.has(key)&&!rest.length,"unverified derive");
      seen.add(key);
      const syntax=derives.get(key);
      if(syntax){
        const m=s.macro([key])??binding(s,key,"macro");
        need(m.name===key&&m.owner.id==="rustc_macros","derive origin "+key);
        signature(m.owner,"decl_derive!("+syntax+")");
        used.add(key);
      }else{
        const debug=key==="Debug"&&s.find([key])?.external==="core::fmt::Debug"&&s.macro([key])?.owner.id==="core::fmt::macros";
        need(["Clone","Copy","Debug","PartialEq","Eq","Hash","Ord","PartialOrd"].includes(key)&&
          (s.prelude(key)||debug),"unknown sequence derive "+key);
      }
    }
  }
}

function implRows(row:Row,a:Capture,name:string,count:number){
  const open=row.indexOf("{");
  requireShape(row.slice(0,open),"impl<'@life> @"+name+"<'@life>",a);
  const methods=[...members(row,open)];
  need(methods.length===count,"unsupported sequence methods");
  return methods.map(d=>d.row);
}

export function recordSequences(tokens:Row,index:()=>RecordIndex){
  if(!["enumerate","rev","filter_map","map_or","Vec","enum","struct"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["enum","struct","impl"]);
  if(!plan||plan.items.map(e=>e.kind).join()!=="enum,enum,struct,struct,struct,impl,impl")return;
  const ctx=index(),s=ctx.scope;
  const {items,notes}=plan,a:Capture=Object.create(null),table=new ProjectionImports(ctx,s);
  const used=new Set<string>(),out:Row=[],runtime=new Set<string>();
  const expected=plan.groups.flat();
  for(const u of expected){
    need(!u.glob&&u.path.at(-1)===u.local&&table.route(u.local).join()===u.path.join(),"sequence imports");
  }
  for(const name of ["Vec","Iterator","Some","None","assert"])need(s.prelude(name),"shadowed "+name);
  need(!s.macro(["assert"])&&s.primitive("usize"),"invalid sequence indexing");
  function comments(end:number,indent=0){out.push(...notes(end).map(t=>" ".repeat(indent)+t));}
  function emit(line:string){out.push(substitute(line,a));}
  function external(row:Row,region=false){
    const {path,end}=pathAt(row),b=s.find(path);
    need(end===row.length&&b&&(b.kind==="struct"||b.kind==="enum"||b.kind==="type"),"unresolved sequence type");
    if(!b.indexType){
      const {params}=formals(b);
      need(region?params.length===1&&params[0][0]==="'"&&params[0].length===2:!params.length,"unexpected sequence lifetime");
    }else need(!region,"unexpected index lifetime");
    used.add(path[0]);return table.path(path,b);
  }
  for(const e of items){
    need(e.d.vis===(e.kind==="impl"?"":"pub"),"sequence visibility");
    sequenceDerives(s,e.d.attrs,used);
  }
  function options(i:number){
    const {d,at}=items[i],r=d.row.slice(d.start);
    const name=typeName(r[1]);
    requireShape(r.slice(0,3),"enum @id{",{id:name});
    const choices=variants(r.slice(3,-1));
    comments(at+d.start+3);
    out.push("export const "+name+" = {");
    let tag=0,pos=3;
    for(const [key,v] of choices){
      const k=r.indexOf(key,pos);
      need(k===pos&&!v.fields&&(!v.tuple||[1,2].includes(v.tuple.length)),"unsupported sequence variant");
      comments(at+d.start+k+1,4);
      let value=String(tag++);
      if(v.tuple){
        const build=v.tuple.length===1?"variant":"taggedPair";
        runtime.add(build);
        value=build+"("+value+")<"+v.tuple.map(row=>external(row)).join(", ")+">";
      }
      out.push("    "+key+": "+value+",");
      pos=v.tuple?groupEnd(r,k+1)+1:k+2;
    }
    need([...choices.values()].some(v=>v.tuple),"expected mixed sequence enum");
    out.push("} as const","export type "+name+" = Variant<typeof "+name+">");
    return {name,choices};
  }
  const base=options(0),step=options(1);
  a.baseType=base.name;a.kindType=step.name;
  function fields(i:number,pattern:string,header:string,rows:Row){
    const {d,at}=items[i],r=d.row.slice(d.start);
    requireShape(r,pattern,a);
    comments(at+d.start+1);
    emit(header);
    let pos=0;
    for(const line of rows){
      pos=r.indexOf("pub",pos)+1;
      comments(at+d.start+pos,4);
      emit("    "+line+",");
    }
    out.push("}");
  }
  fields(2,"struct @step<'@life>{pub @ty:@T<'@life>,pub @kind:@kindType,}","export type @step<$@life> = {",["@ty: @T<$@life>","@kind: @kindType"]);
  external([a.T],true);
  fields(3,"struct @record<'@life>{pub @initial:@T<'@life>,pub @base:@baseType,pub @steps:Vec<@step<'@life>>,}",
    "export type @record<$@life> = {",["@initial: @T<$@life>","@base: @baseType","@steps: Vec<@step<$@life>>"]);
  fields(4,"struct @owner<'@life>{pub @id:@Id,pub @value:@record<'@life>,}",
    "export interface @owner<$@life> {",["@id: @Id","@value: @record<$@life>"]);
  external([a.Id]);
  const [make]=implRows(items[5].d.row,a,"owner",1);
  requireShape(make,`pub fn new(@id:@Id,@initial:@T<'@life>,@base:@baseType,@steps:Vec<@step<'@life>>,)->@owner<'@life>{
    @owner{@id,@value:@record{@initial,@base,@steps}}
  }`,a);
  comments(items[6].at);
  emit(`export const @owner = {
    new<$@life>(@id: @Id, @initial: @T<$@life>, @base: @baseType, @steps: Vec<@step<$@life>>,): @owner<$@life> {
        return { @id, @value: { @initial, @base, @steps } }
    }
}`);
  const impl=items[6],[reverse,last,before]=implRows(impl.d.row,a,"record",3);
  requireShape(reverse,`pub fn @rev(&self)->impl Iterator<Item=@T<'@life>>{
    self.@steps.iter().enumerate().rev().filter_map(move |(@i,@row)|{
      if @kindType::@select==@row.@kind{Some(self.@before(@i))}else{None}
    })
  }`,a);
  need(step.choices.has(a.select)&&!step.choices.get(a.select)?.tuple,"expected unit variant");
  requireShape(last,"pub fn @last(&self)->@T<'@life>{self.@steps.last().map_or(self.@initial,|@elem|@elem.@ty)}",a);
  requireShape(before,`pub fn @before(&self,@index:usize)->@T<'@life>{
    assert!(@index<self.@steps.len());if @index==0{self.@initial}else{self.@steps[@index-1].@ty}
  }`,a);
  emit("export const @record = {");
  let offset=impl.at+impl.d.row.indexOf("{")+1;
  comments(offset+1,4);
  emit(`    @rev<$@life>(self: @record<$@life>): Iterator<@T<$@life>> {
        return self.@steps.iter().enumerate().rev().filter_map((@i, @row) => {
            if (@kindType.@select === @row.@kind) {
                return Some(@record.@before(self, @i))
            } else {
                return None
            }
        })
    },`);
  comments((offset+=reverse.length)+1,4);
  emit(`    @last<$@life>(self: @record<$@life>): @T<$@life> {
        return self.@steps.last().map_or(self.@initial, @elem => @elem.@ty)
    },`);
  comments(offset+last.length+1,4);
  emit(`    @before<$@life>(self: @record<$@life>, @index: usize): @T<$@life> {
        assert(@index < self.@steps.len())
        if (@index === 0) {
            return self.@initial
        } else {
            return self.@steps.at(@index - 1).@ty
        }
    }
}`);
  comments(Infinity);
  need(expected.length===used.size&&expected.every(u=>used.has(u.local)),"unused sequence import");
  const types=table.render().code.map(l=>l.replace(/^import /,"export type "));
  const host=["Vec","Iterator","usize","assert","Some","None"];
  runtime.add("Variant");
  const slot=(name:string)=>["Iterator","Variant"].includes(name)?"type "+name:name;
  ctx.provide(s,"imports",[...types,'export { '+host.map(slot).join(", ")+' } from "@rc2ts/linked";',
    'export { '+[...runtime].map(slot).join(", ")+' } from "@rc2ts/compat";',""].join("\n"));
  const names=[...expected.filter(u=>!derives.has(u.local)).map(u=>u.local),...host,...runtime];
  out.unshift("import { "+names.join(", ")+" } from "+JSON.stringify(ctx.relative(s,"imports"))+";");
  return out.join("\n");
}
