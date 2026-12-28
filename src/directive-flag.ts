// An attribute flag records its most recent occurrence, warns about
// duplicates and emits a unit diagnostic when it receives arguments.
import {choiceDiagnostics} from "./choice-diagnostics";
import {bind,braces,print,read} from "./choice-head";
import {table} from "./directive-mapping";
import {directiveProvider} from "./directive-provider";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {structure,typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import type {Implementation} from "./trait-constants";
import type {Mapping} from "./trait-mapping-contract";
import type {TraitProjections} from "./trait-projections";
import {Values} from "./trait-values";
import {need} from "./traversal-model";
import type {Use} from "./use";

const q=(s:string)=>JSON.stringify(s);
// Distinguish the coercion of a closure from a method item. Both produce
// the same callable type and continue to borrow the receiver at each call.
const adapter=`export function Fn<T>(closure: AcceptFn<T>): AcceptFn<T>;
export function Fn<T>(closure: null, method: AcceptFn<T>): AcceptFn<T>;
export function Fn<T>(closure: AcceptFn<T> | null, method?: AcceptFn<T>): AcceptFn<T> {
    return (receiver, cx, args) => {
        if (closure) closure(receiver, cx, args);
        else if (method) method(receiver, cx, args);
        else throw Error("expected a callable");
    };
}`;

export function directiveFlag(ctx:RecordIndex,g:TraitProjections,m:Mapping,plan:Implementation,uses:Use[],comments:Row,tail:Row){
  const {scope}=ctx,owner=scope.parent?.(),d=scope.source().items.get(plan.name)!;
  const slots=[...structure(d)?.values()??[]],slot=slots[0];
  need(owner&&slots.length===1&&!slot.initial&&!slot.vis&&shape(slot.type,"Option<Span>")&&
    d.attrs.length===1&&shape(d.attrs[0],"derive(Default)")&&!scope.macro(["Default"])&&
    ["Default","Option","Some","None","matches"].every(id=>scope.prelude(id)),"flag state");
  const a=read(tail,`impl @class {
    fn @method<'@s>(&mut self,@cx:&mut AcceptContext<'_,'@s>,@args:&ArgParser){
      let @span=@cx.attr_span;
      if let Some(@previous)=self.@field{
        let @path=Symbol::intern(&@cx.attr_path.to_string());
        @cx.warn_unused_duplicate(@previous,@span,@path,false);
      }
      self.@field=Some(@span);
      if !matches!(@args,ArgParser::NoArgs){
        @cx.emit_lint(MALFORMED_DIAGNOSTIC_ATTRIBUTES,@diag,@span);
      }
    }
  }`,{class:[plan.name],field:[slot.name]});
  const diag=a.diag[0],src=binding(scope,diag,"struct").owner;
  need(plan.methods.size===1&&plan.methods.has(m.finish.name)&&src===binding(owner,"FormatWarning").owner&&
    src.source().items.get(diag)!.row.at(-1)===";","expected a consuming method and unit diagnostic");
  const messages=choiceDiagnostics(src.source().items,[diag]);
  const b=read(plan.methods.get(m.finish.name)!,`fn @fn(self,@cx:&mut FinalizeContext<'_,'_>)->Option<AttributeKind>{
    if self.@field.is_some(){Some(AttributeKind::@variant)}else{None}
  }`,{field:a.field,fn:[m.finish.name]});
  const kind=binding(scope,"AttributeKind","enum"),variant=b.variant[0],link=g.lookup(kind);
  need(link.model?.members.get(variant)?.args.length===0&&scope.variant(["AttributeKind",variant])?.owner===kind.owner,"invalid unit flag");
  const expected=new Set(["AttributeKind","Target","AttributeStability","MALFORMED_DIAGNOSTIC_ATTRIBUTES",
    "Span","Symbol","sym","gate_diagnostic_attr","AcceptMapping","AttributeParser","AcceptContext","FinalizeContext",
    diag,"ArgParser","AllowedTargets","Allow","template","unstable"]);
  const named=new Set(uses.map(u=>u.local));
  need(uses.length===expected.size&&named.size===expected.size,"incomplete flag imports");
  for(const u of uses){
    const id=u.local;
    need(expected.has(id),"unknown flag dependency "+id);
    if(id==="Allow"){
      const def=scope.variant(u.path),local=scope.variant([id]);
      need(def&&local&&def.name===local.name&&def.variant===local.variant&&def.owner===local.owner,"unknown target policy");
    }else need(sameBinding(scope.find(u.path),binding(scope,id)),"mismatched flag import "+id);
  }
  for(const id of ["Span","Symbol","sym","ArgParser","MALFORMED_DIAGNOSTIC_ATTRIBUTES","AcceptContext"])
    need(sameBinding(scope.find([id]),binding(owner,id)),"unresolved flag input "+id);
  need(scope.macro(["gate_diagnostic_attr"])?.owner===owner&&sameBinding(scope.find(["AcceptContext"]),m.context)&&
    sameBinding(scope.find(["ArgParser"]),m.args)&&sameBinding(scope.find(["AcceptMapping"]),m.mapping)&&
    sameBinding(scope.find(["FinalizeContext"]),binding(plan.trait.binding.owner,m.finish.context)),"invalid flag mapping");
  const context=m.context.owner;
  signature(context,"pub(crate) fn warn_unused_duplicate(&mut self,used_span:Span,unused_span:Span,name:Symbol,future_error:bool,)");
  signature(binding(context,"AttrPath").owner,"impl fmt::Display for AttrPath{fn fmt(&self,f:&mut std::fmt::Formatter<'_>)->std::fmt::Result");
  const data=binding(owner,"Directive","struct"),family=g.data.get(g.id(data));
  need(family,"unresolved directive data");
  const provider=directiveProvider(ctx,owner,data.owner,family.spec,"gate_diagnostic_attr");
  const v=new Values(g,ctx,true);v.symbols=new Map();v.namedUnits=true;
  const state:{named:Set<string>;word?:string;unstable?:boolean}={named};
  function callback(t:Row){
    const method=bind(t,"@class::@method",a);
    if(method)return print(a,"Fn(null, (_this, cx, args) => _this.@method(cx, args))");
    const r=read(t,`|@receiver,@cx,@args|{
      gate_diagnostic_attr!(@feature);
      @receiver.@method(@cx,@args);
    }`,{method:a.method});
    need(r.cx[0]==="cx"&&r.args[0]==="args","transparent gate bindings");
    const feature=r.feature[0];
    need(provider.features.includes(feature)&&scope.find(["sym",feature])?.symbolValue===feature,"unknown feature "+feature);
    const sym=v.symbol(["sym",feature],feature);
    r.receiver=[r.receiver[0]==="this"?"_this":typeName(r.receiver[0])];
    need(new Set([r.receiver[0],r.cx[0],r.args[0]]).size===3,"duplicate callback parameter");
    return print(r,`Fn((@receiver, @cx, @args) => {
    if (!gate_diagnostic_attr(@cx, @args, ${sym})) return;
    @receiver.@method(@cx, @args);
})`);
  }
  const lines=[slot.name+": Option<Span> = None;"];
  for(const c of plan.values.values()){
    need(c.value,"missing callback constant");
    if(c.name===m.table.name)lines.push("readonly "+c.name+": AcceptMapping<this> = "+table(v,m,state,c.value,callback)+";");
    else{
      need(c.name===m.targets.name,"unsupported callback constant");
      lines.push("readonly "+c.name+": "+v.type(c.type)+" = "+v.expression(c.value,c.type)+";");
    }
  }
  lines.push(print(b,`@fn(@cx: FinalizeContext): Option<AttributeKind> {
    let self = this;
    return self.@field !== None ? Some(AttributeKind.@variant) : None;
}`),print(a,`private @method(@cx: AcceptContext, @args: ArgParser) {
    let self = this;
    let @span = @cx.attr_span;
    let @previous = self.@field;
    if (@previous !== None) {
        let @path = Symbol.intern(@cx.attr_path.to_string());
        @cx.warn_unused_duplicate(@previous, @span, @path, false);
    }
    self.@field = Some(@span);
    if (@args.tag !== ArgParser.NoArgs) {
        @cx.emit_lint(MALFORMED_DIAGNOSTIC_ATTRIBUTES, @diag, @span);
    }
}`));
  const ns=q(provider.ns),trait=q(ctx.relative(plan.trait.binding.owner,g.groups.get(plan.trait.binding.owner)!.key));
  const stable=q(v.imports.get("AttributeStability")!.spec),allowed=q(v.imports.get("AllowedTargets")!.spec);
  const target=q(v.imports.get("Target")!.spec),template=q(g.lookup(m.template.binding!).spec);
  const final=q(g.lookup(binding(scope,"FinalizeContext")).spec);
  const ctors=v.constructors.get("AllowedTargets"),allow=v.functions.get("Allow");
  need(allow&&ctors&&v.functions.size===1&&v.constructors.size===1&&state.unstable&&state.word,"unresolved flag adapter");
  // Resolve the base class before importing the parent gate. This keeps
  // every entry point of the parent/child ESM cycle safe to initialize.
  ctx.provide(scope,"base",[
    'import { AttributeParser as Base } from '+trait+';',
    'import type { AcceptContext, ArgParser } from '+q(ctx.relative(scope,"imports"))+';',
    'export const AttributeParser = Base<AcceptContext, ArgParser>;',''
  ].join("\n"));
  const body=[
    'export { AttributeParser } from '+q(ctx.relative(scope,"base"))+';',
    'import type { AcceptMapping as Table } from '+trait+';',
    'import type { AcceptContext as Context, ArgParser, Span } from '+ns+';',
    'import type { AttributeTemplate } from '+template+';',
    'import { Target } from '+target+';',
    'import { AttributeStability } from '+stable+';',
    'export { Target, AttributeStability };',
    'export { Some, None, type Option } from "@rc2ts/compat";',
    'export { Symbol, ArgParser, type Span } from '+ns+';',
    'export type { FinalizeContext } from '+final+';',
    'export { AttributeKind } from '+q(link.spec)+';',
    'export { MALFORMED_DIAGNOSTIC_ATTRIBUTES, gate_diagnostic_attr } from '+q(provider.relative)+';',
    messages.trimEnd(),
    'export type AcceptContext = Context & {',
    '    warn_unused_duplicate(used: Span, unused: Span, name: string, future_error: boolean): void;',
    '    emit_lint(lint: typeof import('+q(provider.relative)+').MALFORMED_DIAGNOSTIC_ATTRIBUTES, event: Event, span: Span): void;',
    '};',
    'export type AllowedTargets = import('+allowed+').AllowedTargets;',
    'export type AcceptMapping<T> = Table<T, AcceptContext, ArgParser>;',
    'type AcceptFn<T> = import('+trait+').AcceptFn<T, AcceptContext, ArgParser>;',
    adapter,
    'export const sym = { '+[...v.symbols.get("sym")!].map(([k,val])=>k+": "+q(val)).join(", ")+' } as const;',
    'export const Allow = '+allow+';',
    'export const AllowedTargets = { '+[...ctors].map(([name,fn])=>name+": "+fn).join(", ")+' };',
    'export const template = { Word: (): AttributeTemplate => ('+state.word+') };',
    'export const unstable = (gate: Parameters<typeof AttributeStability.Unstable>[0], message: string) => AttributeStability.Unstable(gate, [message]);'
  ];
  g.publish();ctx.provide(scope,"imports",body.join("\n")+"\n");
  const ids=[...named,"Option","Some","None","Fn"];
  return [...comments,"import { "+ids.join(", ")+" } from "+q(ctx.relative(scope,"imports"))+";","",
    (d.vis?"export ":"")+"class "+plan.name+" extends AttributeParser "+braces(lines.join("\n")),""].join("\n");
}
