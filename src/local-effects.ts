import {implementationItems} from "./associated-impl-syntax";
import {binding} from "./flow-bindings";
import {top} from "./fragment";
import {type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {localDomain} from "./local-domain";
import {members} from "./receiver-types";
import {variants} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {variantPatterns,type VariantMap} from "./variant-map";
import {substitute} from "./visitor-walker";

// A two-arm match: generate a fact for each directly addressed local
// and ignore the other variants. Rebuild the ignored alternatives from
// their real patterns, validating arity and exhaustiveness.
function remaining(ctx:RecordIndex,m:Pick<VariantMap,"root"|"conditions"|"arities">,row:Row,active:string[],except?:Row){
  const names=new Set(active),lines:Row=[];
  let skip=!!except;
  for(let i=0;i<row.length;){
    const j=i+top(row.slice(i),"|"),arm=row.slice(i,j);
    if(skip&&except&&arm.join(" ")===except.join(" ")){skip=false;}
    else{
      const [v]=variantPatterns(ctx.scope,m,arm);
      need(!names.has(v.name),"duplicate match alternative");
      names.add(v.name);
      lines.push("case "+v.prefix+"."+v.name+":");
    }
    i=j+1;
  }
  need(!skip&&lines.length&&names.size===m.conditions.size&&[...names].every(k=>m.conditions.has(k)),"incomplete match");
  lines[lines.length-1]+=" break;";
  return lines;
}

function checkPatterns(ctx:RecordIndex,n:Capture){
  const s=ctx.scope,st=binding(s,n.stmtKind,"enum"),rv=binding(s,n.valueKind,"enum"),term=binding(s,n.termKind,"enum");
  const code=(t:string)=>substitute(t,n);
  need(st.owner===rv.owner&&term.owner===rv.owner&&binding(s,n.borrowKind,"enum").owner===rv.owner,"MIR variant ownership");
  signature(st.owner,code("@assign(Box<(Place<'@life>,@valueKind<'@life>)>),"));
  signature(st.owner,code("@dead(@localType),"));
  signature(rv.owner,code("@raw(RawPtrKind,Place<'@life>),"));
  signature(rv.owner,code("@ref(Region<'@life>,@borrowKind,Place<'@life>),"));
  signature(rv.owner,code("@again(Ty<'@life>,Mutability,Place<'@life>),"));
  signature(rv.owner,code("pub enum @borrowKind{@shared,@fake(FakeBorrowKind),@mut{kind:MutBorrowKind},}"));
  signature(term.owner,code("@drop{@place:Place<'@life>,"));
  const declaration=rv.owner.source().items.get(rv.name)!;
  const choices=variants(declaration.row.slice(declaration.row.indexOf("{")+1,-1),
    a=>["type_foldable(identity)","type_visitable(ignore)"].includes(a.join("")));
  const conditions:VariantMap["conditions"]=new Map(),arities=new Map<string,number>();
  for(const [name,v] of choices){
    conditions.set(name,v.fields?"record":v.tuple?"tuple":"unit");
    if(v.tuple)arities.set(name,v.tuple.length);
  }
  return {root:rv,conditions,arities};
}

function conditional(row:Row,n:Capture,field:string,place:string){
  const i=row.indexOf("=>");
  need(i>0,"missing generation pattern");
  const stop=groupEnd(row,i+1);
  requireShape(row.slice(i+1,stop),"{if !@"+place+".@indirect(){@"+field+".insert(@"+place+".@localField);}}",n);
  const arrow=top(row.slice(stop),"=>")+stop;
  requireShape(row.slice(arrow),"=>{}",n);
  return {pattern:row.slice(0,i),ignored:row.slice(stop,arrow)};
}

export function localEffects(tokens:Row,index:()=>RecordIndex){
  if(!["DenseBitSet","GenKill","Analysis","apply_primary_statement_effect","is_indirect"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["struct","impl","fn"]);
  if(!plan||plan.items.length!==4)return;
  const {items,notes}=plan,ctx=index(),n:Capture=Object.create(null);
  const [record,helpers,analysis,collect]=items;
  if(!shape(record.d.row,"pub struct @name;",n))return;
  const [set,mir,traits]=plan.groups;
  need(plan.groups.length===3&&set.length===1&&set[0].local==="DenseBitSet"&&mir.length===1&&mir[0].glob&&
    traits.map(t=>t.local).join()==="Analysis,GenKill","analysis imports");
  n.analysisType=traits[0].local;n.killType=traits[1].local;
  const r=helpers.d.row;
  requireShape(r.slice(0,3),"impl @name{",n);
  const methods=[...members(r,2)];
  need(methods.length===2,"expected two transfer methods");
  const [stmt,term]=methods.map(m=>m.row);
  const open=stmt.indexOf("match"),start=term.indexOf("match");
  requireShape(stmt.slice(0,open+3),`pub(super) fn @genStmt(@state:&mut DenseBitSet<@localType>,@arg:&@stmt<'_>){
    if let @stmtKind::@assign((_,@rv))=&@arg.@kind{match @rv{`,n);
  requireShape(stmt.slice(-3),"}}}",n);
  const value=conditional(stmt.slice(open+3,-3),n,"state","borrowed");
  requireShape(value.pattern,`@valueKind::@raw(_,@borrowed)
    |@valueKind::@ref(_,@borrowKind::@mut{..}|@borrowKind::@shared,@borrowed)
    |@valueKind::@again(_,_,@borrowed)`,n);
  const i=value.ignored.indexOf(n.ref),end=groupEnd(value.ignored,i+1),skip=value.ignored.slice(i-2,end);
  requireShape(skip,"@valueKind::@ref(_,@borrowKind::@fake(_),_)",n);
  requireShape(term.slice(0,start+5),`pub(super) fn @genTerm(@target:&mut DenseBitSet<@localType>,@input:&@headerType<'_>){
    match @input.@kind{`,n);
  requireShape(term.slice(-2),"}}",n);
  const exit=conditional(term.slice(start+5,-2),n,"target","dropped");
  requireShape(exit.pattern,"@termKind::@drop{@place:@dropped,..}",n);
  const a=analysis.d.row,body=a.indexOf("{");
  requireShape(a.slice(0,body),"impl<'@life> @analysisType<'@life> for @name",n);
  const methods2=[...members(a,body)].map(d=>d.row);
  need(methods2.length===6,"unexpected analysis hooks");
  requireShape(methods2[0],"type Domain=DenseBitSet<@localType>;",n);n.domain="Domain";
  const label=methods2[1][8];
  need(/^"[a-zA-Z0-9_]+"$/.test(label),"analysis name");
  requireShape(methods2[1],"const NAME:&'static str="+label+";",n);
  requireShape(methods2[2],`fn bottom_value(&self,@body:&@bodyType<'@life>)->Self::Domain{
    DenseBitSet::new_empty(@body.@locals().len())
  }`,n);n.bottom="bottom_value";
  requireShape(methods2[3],"fn initialize_start_block(&self,_:&@bodyType<'@life>,_:&mut Self::Domain){}",n);
  requireShape(methods2[4],`fn apply_primary_statement_effect(&self,@ss:&mut Self::Domain,@st:&@stmt<'@life>,@sl:@location,){
    Self::@genStmt(@ss,@st);if let @stmtKind::@dead(@local)=@st.@kind{@ss.@kill(@local);}
  }`,n);
  requireShape(methods2[5],`fn apply_primary_terminator_effect(&self,@ts:&mut Self::Domain,@tt:&@headerType<'@life>,@tl:@location,){
    Self::@genTerm(@ts,@tt);
  }`,n);
  requireShape(collect.d.row,`pub fn @collect(@graph:&@bodyType<'_>)->DenseBitSet<@localType>{
    let mut @all=DenseBitSet::new_empty(@graph.@locals.len());
    for @entry in @graph.@blocks.iter(){
      for @statement in &@entry.@statements{@name::@genStmt(&mut @all,@statement);}
      @name::@genTerm(&mut @all,&@entry.@header);
    }@all
  }`,n);

  const m=checkPatterns(ctx,n),v=localDomain(ctx,n);
  const values=remaining(ctx,m,value.ignored,[n.raw,n.ref,n.again],skip);
  const exits=remaining(ctx,v,exit.ignored,[n.drop]);
  const code=(s:string)=>substitute(s,n);
  const out:Row=[];
  const emit=(s:string)=>out.push(code(s));
  const comments=(pos:number,space:number)=>out.push(...notes(pos).map(t=>" ".repeat(space)+t));
  const imports=["Tag","_","guard","DenseBitSet",n.localType,n.stmt,n.valueKind,n.borrowKind,n.headerType,n.termKind,n.bodyType,n.location,n.analysisType];
  out.push("import { "+imports.join(", ")+" } from "+JSON.stringify(ctx.relative(ctx.scope,"imports"))+";","");
  emit('let @indirect = (e: Tag) => "tag" in e && (e.tag === "@deref" || e.tag === "@phantom");');
  comments(helpers.at+1,0);
  emit(`export class @name<$@life> extends @analysisType<$@life> {
    static @genStmt(@state: DenseBitSet<@localType>, @arg: @stmt<_>) {
        let kind = @arg.@kind;
        if ("@assign" in kind) {
            let @rv = kind.@assign.second;
            if ("tag" in @rv) switch (@rv.tag) {`);
  comments(helpers.at+3+stmt.length,16);
  emit(`                case @valueKind.@raw:
                case @valueKind.@ref:
                case @valueKind.@again: {
                    if ("@ref" in @rv && @rv.@ref[1].tag === @borrowKind.@fake) break;
                    let @borrowed = "@raw" in @rv ? @rv.@raw[1] :
                        "@ref" in @rv ? @rv.@ref[2] : @rv.@again[2];
                    if (!@borrowed.@projection.some(@indirect)) {
                        @state.insert(@borrowed.@localField);
                    }
                    break;
                }`);
  out.push(...values.map(l=>"                "+l));
  emit(`            }
        }
        guard(kind);
    }
    static @genTerm(@target: DenseBitSet<@localType>, @input: @headerType<_>) {
        switch (@input.@kind.tag) {
            case @termKind.@drop: {
                let { @place: @dropped } = @input.@kind;`);
  comments(helpers.at+r.length,16);
  emit(`                if (!@dropped.@projection.some(@indirect)) {
                    @target.insert(@dropped.@localField);
                }
                break;
            }`);
  out.push(...exits.map(l=>"            "+l));
  emit(`        }
    }
    declare readonly Domain: DenseBitSet<@localType>;
    readonly NAME: string = ${label};
    bottom_value(@body: @bodyType<$@life>): this["Domain"] {`);
  let pos=analysis.at+body+1+methods2.slice(0,3).reduce((sum,t)=>sum+t.length,0);
  comments(pos,8);
  emit(`        return DenseBitSet.new_empty(@body.@locals.length)
    }
    initialize_start_block(_: @bodyType<$@life>, __: this["Domain"]) {`);
  comments(pos+=methods2[3].length,8);
  emit(`    }
    apply_primary_statement_effect(@ss: this["Domain"], @st: @stmt<$@life>, @sl: @location) {
        Self.@genStmt(@ss, @st);`);
  comments(pos+methods2[4].length,8);
  emit(`        if ("@dead" in @st.@kind) {
            let { @dead: @local } = @st.@kind;
            @ss.@kill(@local);
        }
    }
    apply_primary_terminator_effect(@ts: this["Domain"], @tt: @headerType<$@life>, @tl: @location) {
        Self.@genTerm(@ts, @tt);
    }
}
let Self = @name;`);
  comments(collect.at+1,0);
  emit(`export function @collect(@graph: @bodyType<_>): DenseBitSet<@localType> {
    let @all = DenseBitSet.new_empty<@localType>(@graph.@locals.length);
    for (let @entry of @graph.@blocks.values()) {
        for (let @statement of @entry.@statements) {
            @name.@genStmt(@all, @statement);
        }
        @name.@genTerm(@all, @entry.@header);
    }
    return @all;
}`);
  comments(Infinity,0);
  return out.join("\n");
}
