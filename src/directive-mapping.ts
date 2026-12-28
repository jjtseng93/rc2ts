// Stateful callbacks over two globs. Resolve every spelling in the parser's
// own scope; a re-export does not imply access to a sibling's private item.
import {bind,braces,inside,print,read} from "./choice-head";
import {cardinality} from "./directive-check";
import {directiveProvider} from "./directive-provider";
import {binding} from "./flow-bindings";
import {parts,top} from "./fragment";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {memberName,structure,typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import type {Implementation} from "./trait-constants";
import type {Mapping} from "./trait-mapping-contract";
import {TraitProjections} from "./trait-projections";
import {Values} from "./trait-values";
import {need} from "./traversal-model";
import type {Use} from "./use";

type State={slot:string;span:string;features:Row;modes:Set<string>;named:Set<string>;method?:string;check?:string;factory?:string;unstable?:boolean};
const q=(s:string)=>JSON.stringify(s);
function qualify(state:State,name:string){return (state.named.has(name)?"":"p.")+name;}

function closure(v:Values,state:State,row:Row,impl=false){
  if(state.method&&!impl){
    const a=read(row,"|@state,@cx,@args| { @state.@method(@cx,@args,Mode::@variant); }");
    need(a.method[0]===state.method&&state.modes.has(a.variant[0]),"unresolved parser method or mode");
    if(a.state[0]==="this")a.state=["self"];
    // Closures with identical bodies share a single shape. The receiver
    // still comes from the caller and dispatches its own method at runtime.
    const factory=print(a,"private bind: p.Bind<this> = mode => (@state, @cx, @args) => @state.@method(@cx, @args, mode);");
    need(!state.factory||state.factory===factory,"different callback signatures");
    state.factory=factory;
    return print(a,"this.bind(Mode.@variant)");
  }
  const h=impl?read(row,`impl @class { fn @method<'@s>(&mut self,@cx:&mut AcceptContext<'_,'@s>,@args:&ArgParser,@mode:Mode) @@body }`):
    read(row,"|@state,@cx,@args| @@body");
  if(impl){state.method=h.method[0];h.state=["self"];}
  const a=read(inside(h.body),(impl?"":"gate_diagnostic_attr!(@feature);")+`
    let @span=@@@position;
    @state.@field=Some(@span);
  `+(impl?"":"let @mode=Mode::@variant;")+`
    let Some(@items)=parse_list(@cx,@args,@mode)else{return};
    @@@tail`,h);
  const scope=v.ctx.scope;
  need(state.span===a.field[0],"invalid span field");
  let header="",mode="";
  if(!impl){
    const feature=a.feature[0];
    need(state.features.includes(feature)&&state.modes.has(a.variant[0])&&
      scope.find(["sym",feature])?.symbolValue===feature,"invalid directive feature or mode");
    const sym=v.symbol(["sym",feature],feature);
    header=`(@state, @cx, @args) => {\n    if (!gate_diagnostic_attr(@cx, @args, ${sym})) return;`;
    mode="\n    let @mode = Mode.@variant;";
  }else header="private @method(@cx: p.AcceptContext, @args: p.ArgParser, @mode: Mode) {\n    let self = this;";
  const direct=bind(a.position,"@cx.attr_span",a);
  if(!direct)read(a.position,"@cx.attr_path.span",a);
  const b=a.tail.at(-1)===";"&&a.tail[0]==="if"?a.tail.slice(0,-1):a.tail;
  const init="let Some(@directive)=parse_directive_items(@cx,@mode,@items.mixed(),true)";
  const merge="merge_directives(@cx,&mut @state.@slot,(@span,@directive));";
  const guard=bind(b,init+"else{return;};"+merge,a);
  const args=guard??read(b,"if "+init+"{"+merge+"}",a);
  need(args.slot[0]===state.slot,"mismatched directive output");
  const self=args.state[0]==="this"?"_this":typeName(args.state[0]);
  const call="merge_directives(@cx, @state.@slot, [@span, @directive]);";
  const finish=guard?"if (@directive === p.None) return;\n"+call:"if (@directive) "+braces(call);
  return print({...args,state:[self]},`${header}
    let @span = @cx.${direct?"attr_span":"attr_path.span"};
    @state.@field = p.Some(@span);${mode}
    let @items = parse_list(@cx, @args, @mode);
    if (@items === p.None) return;
    let @directive = parse_directive_items(@cx, @mode, @items.mixed(), true);
${indent(finish)}
}`);
}
export function table(v:Values,m:Mapping,state:Pick<State,"named"|"unstable">&{word?:string;flat?:boolean},row:Row,render:(row:Row)=>string){
  need(row[0]==="&","static mapping slice");
  const entries=parts(inside(row.slice(1),"[")).map(raw=>{
    const t=inside(raw,"("),args:Row=[];
    let pos=0;
    for(const ty of [{name:"&[]",args:[m.symbol]},m.template,m.stability]){
      const end=top(t,",",pos);need(end<t.length,"missing callback");
      const raw=t.slice(pos,end);
      let expression=v.expression(raw,ty);
      if(ty===m.template&&state.named.has("template")&&bind(raw,"template!(Word)")){
        need(!state.word||state.word===expression,"inconsistent word expansion");
        state.word=expression;expression="template.Word()";
      }
      const unstable=ty===m.stability&&bind(raw,"unstable!(@gate,@@message)");
      if(unstable){
        const gate=unstable.gate[0],message=stringToken(unstable.message[0]);
        // Retain the macro call only when the actual expansion confirmed
        // exactly this constructor, symbol and single message.
        need(message!==undefined&&expression==="AttributeStability.Unstable("+q(gate)+", ["+q(message)+"])","invalid stability");
        expression=(state.named.has("unstable")?"":"p.")+"unstable("+q(gate)+", "+q(message)+")";
        state.unstable=true;
      }
      args.push(ty===m.template&&state.named.has("template")&&expression.startsWith("p.template(")?expression.slice(2):expression);
      pos=end+1;
    }
    args.push(render(t.slice(pos,t.at(-1)===","?-1:undefined)));
    if(state.flat)return indent(args.join(",\n")+",");
    return "[\n"+indent(args.join(",\n")+",")+"\n]";
  });
  need(entries.length,"missing mapping");
  if(state.flat){
    need(entries.length===2,"expected a pair of mappings");
    return "mapping<this>(\n"+entries.join("\n")+"\n)";
  }
  return "["+entries.join(", ")+"]";
}
function finish(v:Values,m:Mapping,state:State,row:Row){
  const a=read(row,`fn @fn(self,@cx:&mut FinalizeContext<'_,'_>)->Option<AttributeKind>{
    if let Some(@local)=self.@field{
      ${state.check?"if self.@slot.is_some(){@check(@cx);}":""}
      Some(AttributeKind::@variant @@fields)
    }else{None}
  }`);
  need(a.fn[0]===m.finish.name&&a.field[0]===state.span,"mismatched finalizer");
  if(state.check)need(a.slot[0]===state.slot&&a.check[0]===state.check,"mismatched validator");
  const kind=binding(v.ctx.scope,"AttributeKind","enum"),variant=a.variant[0],c=v.graph.lookup(kind).model?.members.get(variant);
  need(c?.fields&&v.ctx.scope.variant(["AttributeKind",variant])?.owner===kind.owner,"invalid attribute kind");
  const fields=parts(inside(a.fields)).map(t=>{
    const key=memberName(t[0]),ty=c.args[c.fields!.indexOf(key)];
    need(ty,"undefined attribute field");
    if(key==="span"){
      need(ty.name==="Span","expected span");
      if(t.length===1&&a.local[0]==="span")return "span";
      read(t,"span:@local",a);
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
        ${state.check?"if (self.@slot.is_some()) @check(@cx);\n        ":""}return p.Some(${attr}.@variant({ ${fields.join(", ")} }));
    } else {
        return p.None;
    }
}`);
}
export function directiveMapping(ctx:RecordIndex,g:TraitProjections,m:Mapping,plan:Implementation,uses:Use[],comments:Row,impl:Row,check:Row){
  const rule=check.length?cardinality(ctx,check):undefined;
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
  for(const u of direct)need(["AttributeKind","AttributeStability","Directive","AllowedTargets","template","sym",rule?.diag].includes(u.local)&&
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
  const state:State={slot:entries[1].name,span:entries[0].name,named,check:rule?.name,features:provider.features,modes:provider.mode.values};
  const v=new Values(g,ctx,true);v.namedUnits=true;v.preferRaw=true;v.symbols=new Map();
  const names=new Set(prelude.filter(n=>!named.has(n)&&n!=="template"));
  names.add("Allow");
  v.glob={alias:"p",names,path:pg.path,factories:new Map(),direct:new Set()};
  const constants:Row=[];
  if(impl.length)constants.push(closure(v,state,impl,true));
  for(const c of plan.values.values()){
    need(c.value,"missing mapping value");
    if(c.name===m.table.name)constants.push("readonly "+c.name+": p.AcceptMapping<this> = "+table(v,m,state,c.value,row=>closure(v,state,row))+";");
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
    'export type { Span } from '+ns+';',
    'export type { FinalizeContext } from '+finalCtx+';',
    'export type AllowedTargets = import('+allowed+').AllowedTargets;',
    'export const AttributeParser = Base<AcceptContext, ArgParser>;',
    'export type AcceptMapping<T> = Table<T, AcceptContext, ArgParser>;',
    'export const sym = { '+[...v.symbols.get("sym")!].map(([k,val])=>k+": "+q(val)).join(", ")+' } as const;',
    'export const Allow = '+adapter.replaceAll("p.","")+';',
    'export const AllowedTargets = { '+[...constructors].map(([name,fn])=>name+": "+fn).join(", ")+' };',
    factory
  ];
  if(rule){
    need(named.has(rule.diag),"expected explicit diagnostic import");
    ctx.provide(scope,"messages",'import type { usize } from "@rc2ts/compat";\n'+rule.event);
    const key=helpers.findIndex(s=>s.startsWith("export type { FinalizeContext }"));
    helpers[key]='export type FinalizeContext = import('+finalCtx+').FinalizeContext & {\n'+
      '    ast_target: import('+ns+').AstTarget;\n'+
      '    emit_lint(lint: typeof import("rustc_lint_defs/builtin").MALFORMED_DIAGNOSTIC_ATTRIBUTES, '+
      'event: import('+q(ctx.relative(scope,"messages"))+').Event, span: import('+ns+').Span): void;\n};';
  }
  if(impl.length)helpers.push('export type { AcceptContext, ArgParser };');
  if(state.factory)helpers.push('export type Bind<T> = (mode: import('+q(provider.relative)+').Mode) => import('+trait+').AcceptFn<T, AcceptContext, ArgParser>;');
  if(state.unstable)helpers.push('import { AttributeStability } from '+stable+';',
    'export const unstable = (gate: Parameters<typeof AttributeStability.Unstable>[0], message: string) => AttributeStability.Unstable(gate, [message]);');
  if(!named.has("AttributeKind"))helpers.push('export { AttributeKind } from '+kind+';');
  // Import the selected declarations by name. A namespace import of
  // the projected parent makes all parser callbacks escape on cycles.
  const selected:Row=[],local:Row=[];
  if(!named.has("Directive"))selected.push("Directive");
  if(!impl.length)selected.push("gate_diagnostic_attr");
  selected.push("Mode","parse_list","parse_directive_items","merge_directives");
  if(rule){
    const inputs=["AstTarget","GenericParamKind","MALFORMED_DIAGNOSTIC_ATTRIBUTES"];
    helpers.push('export { AstTarget, GenericParamKind } from '+ns+';',
      'export { MALFORMED_DIAGNOSTIC_ATTRIBUTES } from "rustc_lint_defs/builtin";');
    local.push(...inputs);
  }
  const imports=uses.map(u=>{
    if(u.glob)return u===dg?'import { '+selected.join(", ")+' } from '+q(provider.relative)+';':'import * as p from '+imported+';';
    if(u.local===rule?.diag)return "import { "+rule.diag+" } from "+q(ctx.relative(scope,"messages"))+";";
    const spec=u.local==="AttributeKind"?kind:u.local==="Directive"?q(family.spec):u.local==="AttributeStability"?stable:imported;
    if(spec===imported){local.push(u.local);return "";}
    return "import { "+u.local+" } from "+spec+";";
  });
  if(local.length)imports.push("import { "+local.join(", ")+" } from "+imported+";");
  const body=[
    state.span+": p.Option<p.Span> = p.None;",
    state.slot+": p.Slot<[p.Span, Directive]> = new p.Slot();",
    ...constants.flatMap(line=>state.factory&&line.startsWith("readonly "+m.table.name+":")?[state.factory,line]:[line]),final,
  ];
  const ts=[...comments,...imports.filter(Boolean),"",(d.vis?"export ":"")+"class "+plan.name+" extends p.AttributeParser "+braces(body.join("\n")),...(rule?["",rule.code]:[]),""].join("\n");
  g.publish();ctx.provide(scope,"imports",helpers.join("\n")+"\n");
  return ts;
}
