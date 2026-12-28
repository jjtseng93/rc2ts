// Two-state list accumulator: a unit variant supersedes all the values
// collected by the other variant. Lint only the previously seen spans.
import {braces,inside,print,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {declaration} from "./record-index";
import {matchRows} from "./record-repetitions";
import {thinVector,type Implementation} from "./trait-constants";
import type {Mapping} from "./trait-mapping-contract";
import type {Values} from "./trait-values";
import {need} from "./traversal-model";

const comment=(t:string)=>t.startsWith("//");
function argument(v:Values,item:Row){
  const path=["sym",item[0]],name=v.ctx.scope.find(path)?.symbolValue;
  need(name!==undefined,"unresolved attribute name");
  v.used.add("sym");return v.symbol(path,name);
}

function collect(v:Values,a:Captures,expr:Row){
  const c=read(expr,`@group.@spans.push(@cx.attr_span);
    for @item in @list.mixed() @@body`,a);
  const p=read(inside(c.body),`
    let Some(@item)=@item.meta_item() else {@cx.adcx().expected_identifier(@item.span());continue;};
    let Some(())=@cx.expect_no_args(@item.args()) else {continue;};
    let Some(@item)=@item.path().word() else {@cx.adcx().expected_identifier(@item.span());continue;};
    @values.push(@item);`,c);
  return print(p,`const values = @group.@state.v0;
@group.@spans.push(@cx.attr_span);
const items = @list.mixed();
for (;;) {
    const @item = items.next();
    if (@item === None) break;
    const meta = @item.meta_item();
    if (meta === None) {
        @cx.adcx().expected_identifier(@item.span());
        continue;
    }
    if (@cx.expect_no_args(meta.args()) === None) continue;
    const ident = meta.path().word();
    if (ident === None) {
        @cx.adcx().expected_identifier(meta.span());
        continue;
    }
    values.push(ident);
}`);
}
function merge(v:Values,a:Captures,expr:Row,list:boolean){
  const select=read(expr,list?"match &mut @group.@state @@arms":"match @group.@state @@arms",a);
  const arms=matchRows(["match","state",...select.arms],2);
  need(arms?.length===2,"two-state parser");
  read(arms[0].pattern,"@State::@all",a);
  const c=read(arms[0].expr,`let @prior=@group.@first.expect(@@msg,);
    @cx.warn_unused_duplicate(@prior,@span,sym::@key,@@future);`,a);
  const text=stringToken(c.msg[0]);
  need(text!==undefined&&["true","false"].includes(c.future[0]),"duplicate attribute trace");
  argument(v,c.key);
  const seen=print(c,"const @prior = expect(@group.@first, ")+JSON.stringify(text)+print(c,");\n@cx.warn_unused_duplicate(@prior, @span, sym.@key, @future);");
  let unseen:string;
  if(list){
    const p=read(arms[1].pattern,"@State::@some(@values)",a);
    unseen=collect(v,p,arms[1].expr);
  }else{
    read(arms[1].pattern,"@State::@some(_)",a);
    const p=read(arms[1].expr,`@group.@state=@State::@all;
      @group.@first=Some(@span);
      for @prev in @group.@spans.drain(..){@cx.warn_unused_duplicate(@span,@prev,sym::@key,@@future);}`,c);
    unseen=print(p,`@group.@state = @State.@all;
@group.@first = Some(@span);
for (const @prev of @group.@spans.drain()) {
    @cx.warn_unused_duplicate(@span, @prev, sym.@key, @future);
}`);
  }
  return print(a,"if (@group.@state.tag === @State.@all.tag) ")+braces(seen)+" else "+braces(unseen);
}
function callback(v:Values,p:Captures){
  const a=read(inside(p.block),`let @span=@cx.attr_span;
    @group.@first.get_or_insert(@span);
    match @args @@cases`,p);
  const arms=matchRows(["match",...a.args,...a.cases],2);
  need(arms?.length===3,"exhaustive arguments");
  const tags=new Set<string>(),lines:Row=[];
  for(const {pattern,expr} of arms){
    const tag=pattern[2];
    need(!tags.has(tag),"duplicate argument");tags.add(tag);
    let ts:string;
    if(tag==="NoArgs"){
      read(pattern,"ArgParser::NoArgs");
      ts=merge(v,a,expr,false);
    }else if(tag==="List"){
      const list=read(pattern,"ArgParser::List(@list)",a);
      const b=read(expr,"if @list.is_empty(){@cx.adcx().warn_empty_attribute(@list.span);return;}@@@tail",list);
      ts=print(b,`const @list = @args.v0;
if (@list.is_empty()) {
    @cx.adcx().warn_empty_attribute(@list.span);
    return;
}`)+"\n"+merge(v,b,b.tail,true);
    }else{
      const nv=read(pattern,"ArgParser::NameValue(@nv)",a);
      read(expr,"@cx.adcx().expected_list_or_no_args(@nv.args_span());",nv);
      ts=print(nv,"const @nv = @args.v0;\n@cx.adcx().expected_list_or_no_args(@nv.args_span());");
    }
    lines.push("case "+JSON.stringify(tag)+": "+braces(ts+"\nbreak;"));
  }
  return print(a,"(@group, @cx, @args) => ")+braces(print(a,`const @span = @cx.attr_span;
@group.@first ??= @span;
switch (@args.tag) `)+braces(lines.join("\n")));
}

export function stateful(v:Values,m:Mapping,plan:Implementation,def:Row,row:Row,exported:boolean){
  const {scope}=v.ctx;
  const d=declaration(def.filter(t=>!comment(t)));
  const state=read(d.row.slice(d.start),`struct @name{@state:@State,@spans:ThinVec<Span>,@first:Option<Span>,}`,{name:[plan.name]});
  need(scope.prelude("Default")&&!scope.macro(["Default"])&&scope.prelude("Some")&&scope.prelude("None")&&
    scope.prelude("Option")&&thinVector(scope.find(["ThinVec"])),"derived defaults");
  const model=binding(scope,state.State[0],"enum"),choices=v.graph.lookup(model).model;
  need(choices?.layout==="tagged"&&choices.members.size===2,"two-state enum");
  const both=[...choices.members.values()];
  const unit=both.find(c=>!c.args.length),vector=both.find(c=>!c.fields&&c.args.length===1&&c.args[0].name==="ThinVec");
  need(unit&&vector&&vector.args[0].args[0]?.binding?.name==="Ident"&&
    vector.args[0].args[0].binding.owner===scope.find(["Ident"])?.owner,"identifier accumulator");
  const base={...state,all:[unit.name],some:[vector.name]};
  const defaults=model.owner.source().implementations.filter(d=>d.row[d.start+1]==="Default"&&d.row[d.start+3]===model.name);
  need(defaults.length===1&&model.owner.prelude("Default")&&thinVector(model.owner.find(["ThinVec"])),"resolved default");
  read(defaults[0].row.slice(defaults[0].start),"impl Default for @State{fn default()->Self{Self::@some(ThinVec::new())}}",base);
  const cls=v.use(plan.trait.binding,true),table=v.use(m.mapping),ctx=v.use(m.context),args=v.use(m.args);
  v.use(model,true);v.use(binding(scope,"Ident","struct"));v.use(binding(scope,"FinalizeContext","struct"));
  const fields=print(base,`@state: @State = @State.@some(ThinVec.new<Ident>());
@spans = ThinVec.new<Span>();
@first: Option<Span> = None;`);
  const lines:Row=[...def.filter(comment),fields];
  need(plan.values.size===2&&plan.methods.size===1,"mapping structure");
  for(const c of plan.values.values()){
    need(c.value,"missing constant");
    if(c.name===m.targets.name){
      lines.push("readonly "+c.name+": "+v.type(c.type)+" = "+v.expression(c.value,c.type)+";");
      continue;
    }
    need(c.name===m.table.name,"accept mapping");
    const a=read(c.value,`&[(&@@path,@template,@stability::@choice,
      |@group:&mut Self,@cx:&mut AcceptContext<'_, '_>,@args|@@block,)]`,base);
    const metadata=[v.expression(["&",...a.path],{name:"&[]",args:[m.symbol]}),v.expression(a.template,m.template),
      v.expression([a.stability[0],"::",a.choice[0]],m.stability)];
    const values=metadata.concat(callback(v,a));
    lines.push(...row.filter(comment),"readonly "+c.name+": "+table+"<this, "+ctx+", "+args+"> = [[\n"+indent(values.join(",\n"))+",\n]];");
  }
  const method=plan.methods.get(m.finish.name);
  need(method,"missing consuming method");
  const finish=read(method,`fn @finish(self,@cx:&mut FinalizeContext<'_, '_>)->Option<AttributeKind>{
    Some(AttributeKind::@variant{span:self.@first?,@arg:self.@state})
  }`,base);
  const output=v.graph.lookup(binding(scope,"AttributeKind","enum")).model?.members.get(finish.variant[0]);
  need(output?.fields?.join(" ")==="span "+finish.arg[0]&&output.args[0].binding?.name==="Span"&&
    output.args[1].binding?.owner===model.owner&&output.args[1].name===model.name,"mapping output");
  lines.push("",print(finish,`@finish(@cx: FinalizeContext): Option<AttributeKind> {
    if (this.@first === None) return None;
    return Some(AttributeKind.@variant({ span: this.@first, @arg: this.@state }));
}`));
  return (exported?"export ":"")+"class "+plan.name+" extends "+cls+"<"+ctx+", "+args+"> "+braces(lines.join("\n"));
}
