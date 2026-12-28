// An iterator's next field may share a name with Iterator::next. Keep
// the state record separate so the method can be called in place.
import {bind,inside,print,read,type Captures} from "./choice-head";
import {outside,parts,type Row} from "./item-syntax";
import {binding} from "./flow-bindings";
import {signature} from "./lint-handler";
import {entries,operation,same} from "./query-contract";
import {indent,stringToken} from "./record-code";
import {typeName,type Variant} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {matchRows} from "./record-repetitions";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

export function stringTags(cases:Map<string,Variant>){
  return [...cases.keys()].map(k=>typeName(k)+": "+JSON.stringify(k)).join(", ");
}
export function projectionTypes(cases:Map<string,Variant>){
  return `export const ProjectionElem = { ${stringTags(cases)} } as const;
export interface PlaceElem { readonly tag: typeof ProjectionElem[keyof typeof ProjectionElem] }
`;
}

function inputs(ctx:RecordIndex,imports:Directives,a:Captures){
  const {scope}=ctx,seen=new Set(["ProjectionElem",a.owner[0],a.ref[0]]);
  for(const u of imports.uses){
    need(!u.vis&&!u.glob&&!u.extern&&u.local===u.path.at(-1)&&seen.delete(u.local),"iterator import");
    same(scope,u.path.join("::"),binding(scope,u.local));
  }
  need(!seen.size&&!imports.modules.length&&["Option","None","Some","Iterator","unreachable"].every(k=>scope.prelude(k))&&
    !scope.macro(["unreachable"]),"iterator prelude");
  const elem=binding(scope,"ProjectionElem","enum"),ref=binding(scope,a.ref[0],"struct"),s=ref.owner;
  const owner=binding(scope,a.owner[0],"struct");
  need(owner.owner===scope.parent?.(),"parent cursor factory");
  signature(owner.owner,"struct "+owner.name+"<'a,'diag,'tcx>{");
  same(s,"PlaceElem",binding(elem.owner,"PlaceElem","type"));
  signature(elem.owner,"pub type PlaceElem<'tcx>=ProjectionElem<Local,Ty<'tcx>>;");
  operation(ref,s,"<'tcx>","fn "+a.step[0]+"(&self)->Option<("+ref.name+"<'tcx>,PlaceElem<'tcx>)>");
  const cases=entries(elem);
  ctx.provide(scope,"imports",`export { RustIterator as Iterator, type Option, None, Some, unreachable } from "@rc2ts/compat";
`+projectionTypes(cases)+print(a,`export interface @ref<@l> {
    @step(): { readonly base: @ref<@l>; readonly elem: PlaceElem } | null;
}
`));
  return cases;
}

function variants(row:Row,cases:Map<string,Variant>,seen:Set<string>){
  const lines:string[]=[];
  for(let start=0;start<row.length;){
    const end=outside(row,"|",start);
    need(end>start&&end!==row.length-1,"empty alternative");
    const pattern=row.slice(start,end),p=bind(pattern,"ProjectionElem::@id");
    const a=p??read(pattern,"ProjectionElem::@id@@fields"),id=typeName(a.id[0]),variant=cases.get(id);
    need(variant&&!seen.has(id),"unexpected projection case "+id);
    if(p)need(!variant.fields&&!variant.tuple,"expected unit");
    else if(a.fields[0]==="{")read(a.fields,"{..}");
    else {
      const args=inside(a.fields,"(");
      need(variant.tuple&&(args.join("")===".."||args.join("")===variant.tuple.map(()=>"_").join(",")),"wildcard tuple pattern");
    }
    seen.add(id);lines.push("case ProjectionElem."+id+":");
    start=end+1;
  }
  return lines.join("\n");
}

function branches(a:Captures,cases:Map<string,Variant>,modes:Set<string>,notes:()=>string){
  const seen=new Set<string>();
  function assign(row:Row){
    const next=bind(row,"self.@state=Some(@base);return Some(@cursor);",a);
    if(!next)read(row,"self.@state=None;return Some(@cursor);",a);
    return notes()+print(a,"self.@state = "+(next?"Some(@base)":"None")+";\nreturn Some(@cursor);");
  }
  function statement(row:Row):string{
    if(bind(row,"@cursor=@base;",a))return print(a,"@cursor = @base;\nbreak;");
    const fail=bind(row,"unreachable!(@@message)");
    if(fail){
      const text=stringToken(fail.message[0]);
      need(text!==undefined&&!/[{}]/.test(text),"unsupported iterator panic");
      return "return unreachable("+JSON.stringify(text)+");";
    }
    const decision=bind(row,"match self.@mode@@options",a);
    if(!decision)return assign(row);
    const arms=matchRows(["match","kind",...decision.options],2),remaining=new Set(modes);
    need(arms,"mode alternatives");
    const output=arms.map(({pattern,expr})=>{
      const key=read(pattern,"@kind::@id",a);
      need(remaining.delete(key.id[0]),"invalid mode");
      return print(key,"case @kind.@id: {\n")+indent(assign(expr))+"\n}";
    });
    need(!remaining.size,"non-exhaustive mode");
    return print(a,"switch (self.@mode) {\n")+indent(output.join("\n"))+"\n}";
  }
  const rows=matchRows(["match","elem",...a.arms],2);
  need(rows,"projection alternatives");
  const lines=rows.map(({pattern,expr})=>variants(pattern,cases,seen)+" {\n"+indent(statement(expr))+"\n}");
  need(seen.size===cases.size,"non-exhaustive projection");
  return lines.join("\n");
}

export function iteratorState(tokens:Row,get:()=>RecordIndex){
  if(!["ProjectionElem","Iterator","next","loop","match","Some","None","?"].every(t=>tokens.includes(t)))return;
  const comments=new Map<string,string[]>(),clean:Row=[];
  let pending:Row=[];
  for(const t of tokens){
    if(t.startsWith("//")){pending.push(t);continue;}
    if(pending.length||t==="self"&&clean.at(-1)==="{"&&clean.at(-2)==="=>"){
      const key=clean.length?t:"";
      const group=comments.get(key)??[];
      group.push(pending.join("\n"));comments.set(key,group);pending=[];
    }
    clean.push(t);
  }
  const note=(key:string)=>{const n=comments.get(key)?.shift();return n?n+"\n":"";};
  const imports:Directives={uses:[],modules:[]};
  let pos=0;
  while(clean[pos]==="use"){
    const end=readDirective(clean,pos,imports);
    need(end>pos,"invalid cursor import");pos=end;
  }
  const a=read(clean.slice(pos),`
    pub(super) struct @name<'@l>{@mode:@kind,@state:Option<@ref<'@l>>,}
    #[derive(Copy,Clone,PartialEq,Eq,Debug)]
    pub(super) enum @kind @@modes
    impl<'@l>@owner<'_,'_,'@l>{
      pub(super) fn @factory(&self,@input:@ref<'@l>,@mode:@kind)->@name<'@l>{
        @name{@state:Some(@input),@mode}
      }
    }
    impl<'@l> Iterator for @name<'@l>{
      type Item=@ref<'@l>;
      fn next(&mut self)->Option<Self::Item>{
        let mut @cursor=self.@state?;
        loop{
          match @cursor.@step(){
            None=>{self.@state=None;return Some(@cursor);}
            Some((@base,@elem))=>{match @elem @@arms}
          }
        }
      }
    }`);
  const modes=new Set<string>(),ctx=get(),cases=inputs(ctx,imports,a);
  const labels=parts(inside(a.modes)).map(row=>{
    const id=typeName(row[0]);
    need(row.length===1&&!modes.has(id),"unit mode");
    modes.add(id);return note(id)+id+",";
  });
  const empty=note("self");
  const state=typeName(a.name[0])+"Data",arms=branches(a,cases,modes,()=>note("self"));
  const doc=note("pub"),loop=note("loop");
  // Keep injected comments and Rust string values outside the capture
  // syntax, including any @ signs in the original text.
  const render=(strings:TemplateStringsArray,...args:string[])=>strings.map((s,i)=>print(a,s)+(args[i]??"")).join("");
  const main=print(a,`import { @ref, ProjectionElem, Option, Some, None, Iterator, unreachable } from `)+
    JSON.stringify(ctx.relative(ctx.scope,"imports"))+render`;

interface ${state}<@l> {
    @mode: @kind;
    @state: Option<@ref<@l>>;
}

export enum @kind {
${indent(labels.join("\n"))}
}

export class @owner<@l> {
${indent(doc)}    @factory(@input: @ref<@l>, @mode: @kind): @name<@l> {
        return new @name({ @state: Some(@input), @mode });
    }
}

export class @name<@l> extends Iterator<@ref<@l>> {
    constructor(private self: ${state}<@l>) { super(); }

    next(): Option<@ref<@l>> {
        const { self } = this;
        if (self.@state === None) return None;
        let @cursor: @ref<@l> = self.@state;

${indent(indent(loop))}        for (;;) {
            const projection = @cursor.@step();
            if (projection === None) {
${indent(indent(indent(indent(empty))))}                self.@state = None;
                return Some(@cursor);
            } else {
                const { base: @base, elem: @elem } = projection;
                switch (@elem.tag) {
${indent(indent(indent(indent(indent(arms)))))}
                }
            }
        }
    }
}`;
  return [note("")+main,...[...comments.values()].flat(),...pending].join("\n").trimEnd()+"\n";
}
