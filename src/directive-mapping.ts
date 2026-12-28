// Stateful callbacks over two globs. Resolve every spelling in the parser's
// own scope; a re-export does not imply access to a sibling's private item.
import {bind,braces,inside,print,read} from "./choice-head";
import {directiveProvider} from "./directive-provider";
import {binding} from "./flow-bindings";
import {parts,top} from "./fragment";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import {memberName,structure,typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import type {Implementation} from "./trait-constants";
import type {Mapping} from "./trait-mapping-contract";
import {TraitProjections} from "./trait-projections";
import {Values} from "./trait-values";
import {need} from "./traversal-model";
import type {Use} from "./use";

type State={slot:string;span:string;features:Row;modes:Set<string>;named:Set<string>};
const q=(s:string)=>JSON.stringify(s);
function qualify(state:State,name:string){return (state.named.has(name)?"":"p.")+name;}

function closure(v:Values,state:State,row:Row){
  const h=read(row,"|@state,@cx,@args| @@body");
  const a=read(inside(h.body),`
    gate_diagnostic_attr!(@feature);
    let @span=@@@position;
    @state.@field=Some(@span);
    let @mode=Mode::@variant;
    let Some(@items)=parse_list(@cx,@args,@mode)else{return};
    @@@tail`,h);
  const feature=a.feature[0],scope=v.ctx.scope;
  need(state.span===a.field[0]&&state.features.includes(feature)&&state.modes.has(a.variant[0])&&
    scope.find(["sym",feature])?.symbolValue===feature,"invalid directive slot, feature or mode");
  const direct=bind(a.position,"@cx.attr_span",a);
  if(!direct)read(a.position,"@cx.attr_path.span",a);
  const b=a.tail.at(-1)===";"&&a.tail[0]==="if"?a.tail.slice(0,-1):a.tail;
  const init="let Some(@directive)=parse_directive_items(@cx,@mode,@items.mixed(),true)";
  const merge="merge_directives(@cx,&mut @state.@slot,(@span,@directive));";
  const guard=bind(b,init+"else{return;};"+merge,a);
  const args=guard??read(b,"if "+init+"{"+merge+"}",a);
  need(args.slot[0]===state.slot,"mismatched directive output");
  const sym=v.symbol(["sym",feature],feature);
  const self=args.state[0]==="this"?"_this":typeName(args.state[0]);
  const call="d.merge_directives(@cx, @state.@slot, [@span, @directive]);";
  const finish=guard?"if (@directive === p.None) return;\n"+call:"if (@directive) "+braces(call);
  return print({...args,state:[self]},`(@state, @cx, @args) => {
    if (!d.gate_diagnostic_attr(@cx, @args, ${sym})) return;
    let @span = @cx.${direct?"attr_span":"attr_path.span"};
    @state.@field = p.Some(@span);
    let @mode = d.Mode.@variant;
    let @items = d.parse_list(@cx, @args, @mode);
    if (!(@items instanceof p.MetaItemListParser)) return;
    let @directive = d.parse_directive_items(@cx, @mode, @items.mixed(), true);
${indent(finish)}
}`);
}
function table(v:Values,m:Mapping,state:State,row:Row){
  need(row[0]==="&","static mapping slice");
  const entries=parts(inside(row.slice(1),"[")).map(raw=>{
    const t=inside(raw,"("),args:Row=[];
    let pos=0;
    for(const ty of [{name:"&[]",args:[m.symbol]},m.template,m.stability]){
      const end=top(t,",",pos);need(end<t.length,"missing callback");
      const expression=v.expression(t.slice(pos,end),ty);
      args.push(ty===m.template&&state.named.has("template")&&expression.startsWith("p.template(")?expression.slice(2):expression);
      pos=end+1;
    }
    args.push(closure(v,state,t.slice(pos,t.at(-1)===","?-1:undefined)));
    return "[\n"+indent(args.join(",\n")+",")+"\n]";
  });
  need(entries.length,"missing mapping");
  return "["+entries.join(", ")+"]";
}
function finish(v:Values,m:Mapping,state:State,row:Row){
  const a=read(row,`fn @fn(self,@cx:&mut FinalizeContext<'_,'_>)->Option<AttributeKind>{
    if let Some(@local)=self.@field{
      Some(AttributeKind::@variant @@fields)
    }else{None}
  }`);
  need(a.fn[0]===m.finish.name&&a.field[0]===state.span,"mismatched finalizer");
  const kind=binding(v.ctx.scope,"AttributeKind","enum"),variant=a.variant[0],c=v.graph.lookup(kind).model?.members.get(variant);
  need(c?.fields&&v.ctx.scope.variant(["AttributeKind",variant])?.owner===kind.owner,"invalid attribute kind");
  const fields=parts(inside(a.fields)).map(t=>{
    const key=memberName(t[0]),ty=c.args[c.fields!.indexOf(key)];
    need(ty,"undefined attribute field");
    if(key==="span"){
      read(t,"span:@local",a);need(ty.name==="Span","expected span");
      return "span: @local";
    }
    const r=read(t,"@key:self.@slot.map(|@d| Box::new(@d.1))",a);
    need(state.slot===r.slot[0]&&ty.name==="Option"&&ty.args[0]?.name==="Box"&&
      sameBinding(ty.args[0]?.args[0]?.binding,binding(v.ctx.scope,"Directive","struct")),"unsupported payload");
    return print(r,"@key: self.@slot.map(@d => p.Box.new(@d[1]))");
  });
  need(fields.length===c.fields.length&&new Set(fields.map(x=>x.split(":")[0])).size===fields.length,"incomplete field list");
  const attr=qualify(state,kind.name);
  return print(a,`@fn(@cx: p.FinalizeContext): p.Option<${attr}> {
    let self = this;
    let @local = self.@field;
    if (@local !== p.None) {
        return p.Some(${attr}.@variant({ ${fields.join(", ")} }));
    } else {
        return p.None;
    }
}`);
}
export function directiveMapping(ctx:RecordIndex,g:TraitProjections,m:Mapping,plan:Implementation,uses:Use[],comments:Row){
  const {scope}=ctx,owner=scope.parent?.(),d=scope.source().items.get(plan.name)!;
  const globs=uses.filter(u=>u.glob),direct=uses.filter(u=>!u.glob),named=new Set(direct.map(u=>u.local));
  need(owner&&globs.length===2&&d.attrs.length===1&&shape(d.attrs[0],"derive(Default)")&&
    scope.prelude("Default")&&!scope.macro(["Default"])&&["Option","Box","Some","None"].every(name=>scope.prelude(name)),
    "unverified directive state");
  const entries=[...structure(d)?.values()??[]];
  need(entries.length===2&&entries.every(f=>!f.initial&&!f.vis)&&shape(entries[0].type,"Option<Span>")&&
    shape(entries[1].type,"Option<(Span,Directive)>"),"expected span and directive fields");
  const verify=(name:string,path:Row)=>{
    const b=binding(scope,name);need(sameBinding(scope.find([...path,name]),b),"mismatched import "+name);return b;
  };
  for(const u of direct)need(["AttributeKind","AttributeStability","Directive","AllowedTargets","template","sym"].includes(u.local)&&
    sameBinding(scope.find(u.path),binding(scope,u.local)),"unexpected direct import "+u.local);
  const [dg,pg]=globs;
  for(const id of ["Mode","gate_diagnostic_attr","parse_list","parse_directive_items","merge_directives"]){
    const r=verify(id,dg.path);need(r.owner===owner&&r.name===id,"unexpected diagnostic helper "+id);
  }
  const data=binding(scope,"Directive","struct");
  if(!named.has(data.name))verify(data.name,dg.path);
  need(scope.macro(["gate_diagnostic_attr"])?.owner===owner&&named.has("AttributeStability"),"unresolved macro");
  const prelude=["AttributeParser","AcceptMapping","AcceptContext","Span","FinalizeContext","AttributeKind","Target","AllowedTargets","AttributeTemplate","sym","template"];
  for(const id of prelude)if(!named.has(id))verify(id,pg.path);
  const allow=scope.variant(["Allow"]),original=scope.variant([...pg.path,"Allow"]);
  need(allow&&original&&original.owner===allow.owner&&original.name===allow.name&&original.variant===allow.variant,"unknown target policy");
  need(plan.methods.size===1&&plan.values.size===2&&plan.methods.has(m.finish.name)&&
    sameBinding(scope.find(["AcceptContext"]),m.context)&&sameBinding(scope.find(["AcceptMapping"]),m.mapping),"incompatible mapping");
  const family=g.data.get(g.id(data));need(family,"missing projected directive");
  const provider=directiveProvider(ctx,owner,data.owner,family.spec,"gate_diagnostic_attr");
  const state:State={slot:entries[1].name,span:entries[0].name,named,features:provider.features,modes:provider.mode.values};
  const v=new Values(g,ctx,true);v.namedUnits=true;v.symbols=new Map();
  const names=new Set(prelude.filter(n=>!named.has(n)&&n!=="template"));
  names.add("Allow");
  v.glob={alias:"p",names,path:pg.path,factories:new Map(),direct:new Set()};
  const constants:Row=[];
  for(const c of plan.values.values()){
    need(c.value,"missing mapping value");
    if(c.name===m.table.name)constants.push("readonly "+c.name+": p.AcceptMapping<this> = "+table(v,m,state,c.value)+";");
    else{
      need(c.name===m.targets.name,"unknown callback constant");
      constants.push("readonly "+c.name+": "+v.type(c.type)+" = "+v.expression(c.value,c.type)+";");
    }
  }
  const final=finish(v,m,state,plan.methods.get(m.finish.name)!);
  const ns=q(provider.ns),trait=q(ctx.relative(plan.trait.binding.owner,g.groups.get(plan.trait.binding.owner)!.key));
  const targets=q(v.imports.get("Target")!.spec),allowed=q(v.imports.get("AllowedTargets")!.spec);
  const kind=q(g.lookup(binding(scope,"AttributeKind")).spec),stable=q(v.imports.get("AttributeStability")!.spec);
  const finalCtx=q(g.lookup(binding(scope,"FinalizeContext")).spec),template=q(g.lookup(m.template.binding!).spec);
  const constructors=v.constructors.get(qualify(state,"AllowedTargets")),adapter=v.functions.get("Allow"),factory=v.glob.factories.get("template");
  need(constructors&&adapter&&factory&&v.functions.size===1&&v.constructors.size===1&&v.glob.factories.size===1,"unexpected adapter");
  const imported=q(ctx.relative(scope,"imports"));
  const helpers=[
    'import { AttributeParser as Base, type AcceptMapping as Table } from '+trait+';',
    'import type { AcceptContext, ArgParser } from '+ns+';',
    'import type { AttributeTemplate } from '+template+';',
    'import { Target } from '+targets+';',
    'export { Target };',
    'export { Box, Some, None, MutableOption as Slot, type Option } from "@rc2ts/compat";',
    'export { MetaItemListParser, type Span } from '+ns+';',
    'export type { FinalizeContext } from '+finalCtx+';',
    'export type AllowedTargets = import('+allowed+').AllowedTargets;',
    'export const AttributeParser = Base<AcceptContext, ArgParser>;',
    'export type AcceptMapping<T> = Table<T, AcceptContext, ArgParser>;',
    'export const sym = { '+[...v.symbols.get("sym")!].map(([k,val])=>k+": "+q(val)).join(", ")+' } as const;',
    'export const Allow = '+adapter.replaceAll("p.","")+';',
    'export const AllowedTargets = { '+[...constructors].map(([name,fn])=>name+": "+fn).join(", ")+' };',
    factory
  ];
  if(!named.has("AttributeKind"))helpers.push('export { AttributeKind } from '+kind+';');
  const local:Row=[];
  const imports=uses.map(u=>{
    if(u.glob)return u===dg?'import * as d from '+q(provider.relative)+';':'import * as p from '+imported+';';
    const spec=u.local==="AttributeKind"?kind:u.local==="Directive"?q(family.spec):u.local==="AttributeStability"?stable:imported;
    if(spec===imported){local.push(u.local);return "";}
    return "import { "+u.local+" } from "+spec+";";
  });
  if(local.length)imports.push("import { "+local.join(", ")+" } from "+imported+";");
  const directive=named.has("Directive")?"Directive":"d.Directive";
  const body=[
    state.span+": p.Option<p.Span> = p.None;",
    state.slot+": p.Slot<[p.Span, "+directive+"]> = new p.Slot();",
    ...constants,final,
  ];
  const ts=[...comments,...imports.filter(Boolean),"",(d.vis?"export ":"")+"class "+plan.name+" extends p.AttributeParser "+braces(body.join("\n")),""].join("\n");
  g.publish();ctx.provide(scope,"imports",helpers.join("\n")+"\n");
  return ts;
}
