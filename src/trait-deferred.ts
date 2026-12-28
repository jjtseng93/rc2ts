// Stateful tuple fields retain the first accepted value, including its span.
// Both callbacks use the same accumulator and leave deferred checks lazy.
import {deferredInputs} from "./trait-deferred-inputs";
import {payloadMethod} from "./payload-matches";
import type {Implementation} from "./trait-constants";
import type {Mapping} from "./trait-mapping-contract";
import type {TraitProjections} from "./trait-projections";
import type {RecordIndex} from "./record-index";
import type {Row} from "./item-syntax";
import type {Use} from "./use";
import {bind,braces,inside,print,read,type Captures} from "./choice-head";
import {table} from "./directive-mapping";
import {binding} from "./flow-bindings";
import {listedPatterns} from "./lint-find";
import {indent,stringToken} from "./record-code";
import {matchRows} from "./record-repetitions";
import {importedStatic} from "./trait-static";
import {Values} from "./trait-values";
import type {Choices} from "./trait-variants";
import {need} from "./traversal-model";

class Accumulator{
  readonly warnings=new Set<string>();
  readonly errors=new Set<string>();
  readonly lints=new Set<string>();
  constructor(readonly v:Values,readonly m:Mapping,readonly model:Choices,readonly head:Captures){}
  unit(id:Row){
    const c=this.model.members.get(id[0]);
    need(c&&!c.args.length,"expected unit "+id);
  }
  symbol(id:Row){
    const path=["sym",id[0]],value=this.v.ctx.scope.find(path)?.symbolValue;
    need(value!==undefined,"missing symbol "+id);
    this.v.used.add("sym");
    return this.v.symbol(path,value);
  }
  warning(id:Row){
    const name=id[0];
    if(!this.warnings.has(name))importedStatic(this.v,name);
    this.warnings.add(name);
  }
  // The two value forms use different diagnostics. A malformed name/value
  // may still produce a valid attribute with its optional field unset.
  choice(a:Captures,reason:boolean){
    const cases=matchRows(["match",...a.arg,...a.cases],2);
    need(cases?.length===3,"exhaustive argument conversion");
    const result:Row=[],seen=new Set<string>();
    for(const {pattern,expr} of cases){
      const kind=pattern[2];
      need(!seen.has(kind),"repeated argument case");seen.add(kind);
      const label="case "+JSON.stringify(kind)+": ";
      if(kind==="NoArgs"){
        read(pattern,"ArgParser::NoArgs");
        const p=read(expr,reason?"None":"@Enum::@unit",a);
        if(!reason)this.unit(p.unit);
        result.push(label+print(p,reason?"@dest = None; break;":"@dest = @Enum.@unit; break;"));
      }else if(kind==="List"){
        const p=read(pattern,"ArgParser::List(@list)",a);
        const b=read(expr,`let Some(@item)=@cx.expect_single(@list) else{return};`+(reason?
          "let Some(@text)=@cx.expect_string_literal(@item) else{return};Some(@text)":
          "match @item.meta_item_no_args().and_then(|@m|@m.path().word_sym()) @@options"),p);
        const body=[print(b,`const @list = @arg.v0;
const @item = @cx.expect_single(@list);
if (@item === None) return;`)];
        if(reason&&b.dest[0]===b.text[0]){
          const local=b.text[0]+"Value";
          need(!Object.values(b).some(value=>value.includes(local)),"shadowed local");
          b.text=[local];
        }
        if(reason)body.push(print(b,`const @text = @cx.expect_string_literal(@item);
if (@text === None) return;
@dest = Some(@text);`));
        else{
          const arms=matchRows(["match","value",...b.options],2),options:Row=[];
          need(arms&&arms.length>1&&arms.at(-1)!.pattern.join("")==="_","fallback arm");
          for(const arm of arms.slice(0,-1)){
            const k=read(arm.pattern,"Some(sym::@key)",b);
            const d=read(arm.expr,"@Enum::@unit",k);
            this.unit(d.unit);
            options.push("case "+this.symbol(k.key)+print(d,": @dest = @Enum.@unit; break;"));
          }
          const d=read(arms.at(-1)!.expr,"@cx.adcx().expected_specific_argument(@item.span(),&@@names,);return;",b);
          const names=inside(d.names,"[").join("").split(",").filter(Boolean).map(s=>{
            need(/^sym::\w+$/.test(s),"symbol list");
            return this.symbol([s.slice(5)]);
          });
          options.push("default:\n"+indent(print(d,"@cx.adcx().expected_specific_argument(@item.span(), [")+names.join(", ")+"]);\nreturn;"));
          body.push(print(b,"switch (@item.meta_item_no_args()?.path().word_sym()) ")+braces(options.join("\n")));
        }
        body.push("break;");
        result.push(label+braces(body.join("\n")));
      }else{
        if(reason){
          const p=read(pattern,"ArgParser::NameValue(@entry)",a);
          read(expr,"@cx.expect_string_literal(@entry)",p);
          result.push(label+braces(print(p,`const @entry = @arg.v0;
@dest = @cx.expect_string_literal(@entry);
break;`)));
        }else{
          read(pattern,"ArgParser::NameValue(_)");
          const p=read(expr,"@cx.adcx().warn_ill_formed_attribute_input(@warning);return;",a);
          this.warning(p.warning);
          result.push(label+braces(print(p,"@cx.adcx().warn_ill_formed_attribute_input(@warning);\nreturn;")));
        }
      }
    }
    return print(a,"let @dest: "+(reason?"Option<Symbol>":"@Enum")+";\nswitch (@arg.tag) ")+braces(result.join("\n"));
  }
  conflict(a:Captures,body:Row){
    const warning=bind(body,"@cx.warn_unused_duplicate(@other,@span,sym::@key,@@future);",a);
    if(warning){
      need(["true","false"].includes(warning.future[0]),"warning severity");
      this.symbol(warning.key);
      return print(warning,"@cx.warn_unused_duplicate(@other, @span, sym.@key, @future);");
    }
    const p=read(body,"@cx.emit_err(@issue @@fields);",a);
    this.errors.add(p.issue[0]);
    const simple=bind(p.fields,"{@left,@right}");
    if(simple){
      need([simple.left[0],simple.right[0]].sort().join() === [p.other[0],p.span[0]].sort().join(),"conflict spans");
      return print({...p,...simple},"@cx.emit_err(@issue({ @left, @right }));");
    }
    const d=read(p.fields,"{this:@span,other:@other,name:sym::@key,warning:@@flag,}",p);
    need(["true","false"].includes(d.flag[0]),"duplicate flag");
    this.symbol(d.key);
    return print(d,"@cx.emit_err(@issue({ this: @span, other: @other, name: sym.@key, warning: @flag }));");
  }
  callback(row:Row){
    const p=read(row,`|@self,@cx,@arg|{
      @cx.check_target(@@s,&@@@target,);
      let @span=@cx.attr_span;
      let @dest=match @arg @@cases;
      @@@tail}`,this.head);
    const msg=stringToken(p.s[0]);
    need(msg!==undefined,"target message");
    const target=this.v.expression(p.target,this.m.targets.type);
    const force=bind(p.tail,`let @attr=@Enum::@special{attr_span:@cx.attr_span,@dest};
      match @self.0 @@arms`,p);
    const a=force??read(p.tail,"match @self.0 @@arms",{...p,attr:p.dest});
    const arms=matchRows(["match","state",...a.arms],2);
    need(arms?.length===3,"state update");
    read(arms[0].pattern,"None");
    read(arms[0].expr,"@self.0=Some((@attr,@span))",a);
    const special=read(arms[1].pattern,"Some((@Enum::@special{..},@other))",a);
    const ordinary=read(arms[2].pattern,"Some((_,@other))",a);
    const variant=this.model.members.get(special.special[0]);
    need(variant?.fields?.join(" ")==="attr_span reason"&&variant.args[0].name==="Span"&&
      variant.args[1].name==="Option"&&variant.args[1].args[0].binding?.symbolType,"record variant");
    if(a.self[0]==="this")a.self=["self"];
    const lines=[print(a,"@cx.check_target(")+JSON.stringify(msg)+", "+target+");",print(a,"const @span = @cx.attr_span;"),this.choice(a,!!force)];
    if(force)need(force.dest[0]==="reason","record shorthand");
    if(force)lines.push(print(a,"const @attr = @Enum.@special({ attr_span: @cx.attr_span, @dest });"));
    // Once the state contains an attribute its Span is non-null. There
    // is exactly one record arm. Every other variant is a numeric unit.
    need([...this.model.members.values()].filter(c=>c.args.length).length===1&&
      !row.includes("attrPrior")&&!row.includes("spanPrior"),"single payload state");
    const duplicate=(d:Captures,expr:Row)=>braces(print(d,"const @other = spanPrior;\n")+this.conflict(d,expr));
    lines.push(print(a,"const [attrPrior, spanPrior] = @self.v0 ?? [None, None];"),
      "if (spanPrior === None) "+braces(print(a,"@self.v0 = Some([@attr, @span]);"))+
      ' else if (attrPrior !== None && typeof attrPrior === "object") '+
      duplicate(special,arms[1].expr)+" else "+duplicate(ordinary,arms[2].expr));
    return print(a,"(@self, @cx, @arg) => ")+braces(lines.join("\n"));
  }
  hook(check:Row,kind:Row,tag:number){
    const {scope}=this.v.ctx;
    const p=read(check,`fn deferred_finalize_check(&self,)->Option<(fn(&mut FinalizeCheckContext<'_, '_>,Span),Span)>{
      Some((|@cx:&mut FinalizeCheckContext<'_, '_>,@span|{
        let @predicate=@cx.parsed_attrs.iter().any(|@attr|{
          let Attribute::Parsed(@item)=@attr else{return false};
          @item.@method()
        });
        if matches!@@pattern && !find_attr!@@args && @predicate{
          @cx.emit_lint(@lint,@notice,@span);
        }
      },self.0?.1,))
    }`,{...this.head,kind});
    const q=read(p.pattern,`(@cx.target,Target::@first|Target::@second|Target::Method(
      MethodKind::Trait{body:@@body}|MethodKind::@one|MethodKind::@two,))`,p);
    need(["true","false"].includes(q.body[0]),"boolean method guard");
    const model=(id:string)=>this.v.graph.lookup(binding(scope,id,"enum")).model;
    const targets=model("Target"),methods=model("MethodKind"),nested=targets?.members.get("Method");
    for(const [enumType,names] of [[targets,[q.first,q.second]],[methods,[q.one,q.two]]] as const)
      for(const name of names)need(enumType?.members.get(name[0])?.args.length===0,"unit guard");
    need(nested?.args[0]?.binding?.name==="MethodKind"&&methods?.members.get("Trait")?.fields?.join("")==="body","method targets");
    const r=read(p.args,"(@cx.parsed_attrs,@kind(@Enum::@unit,_))",p);
    this.unit(r.unit);
    const pattern=print(r,"@kind(@Enum::@unit,_)"),id=print(r,"@cx.parsed_attrs");
    const kinds=listedPatterns(scope,"find_attr",inside(p.args,"("),id,pattern,"()");
    need([...kinds.keys()].indexOf(kind[0])===tag&&!scope.find(kind),"tuple predicate discriminant");
    this.warning(p.lint);
    this.lints.add(p.notice[0]);
    this.v.used.add("find_attr");this.v.used.add("Attribute");
    this.spec=payloadMethod(this.v.ctx,binding(scope,"AttributeKind","enum"),p.method[0]);
    this.patternName=kind[0];
    this.pattern=print(r,`export function @kind(value: @Enum) {
    return (kind: Input) => typeof kind !== "number" && kind.tag === `)+tag+` && kind.v0 === value;
}`;
    return print({...q,...r},`deferred_finalize_check(): Option<{ v0: (cx: FinalizeCheckContext, span: Span) => void; v1: Span }> {
    if (this.v0 === None) return None;
    const [, span] = this.v0;
    return Some({
        v0: (@cx: FinalizeCheckContext, @span) => {
            const @predicate = @cx.parsed_attrs.some(@attr => {
                if (@attr.tag !== Attribute.Parsed) return false;
                const @item = impl(@attr.v0);
                return @item.@method();
            });
            if (matches(@cx.target, Target.@first, Target.@second,
                Target.Method({ Trait: { body: @body } }), MethodKind.@one, MethodKind.@two) &&
                !find_attr(@cx.parsed_attrs, @kind(@Enum.@unit)) && @predicate
            ) {
                @cx.emit_lint(@lint, @notice, @span);
            }
        },
        v1: span,
    });
}`);
  }
  spec="";
  pattern="";
  patternName="";
}

export function deferredMapping(ctx:RecordIndex,graph:TraitProjections,m:Mapping,plan:Implementation,uses:Use[],comments:Row,raw:Row):string{
  const {scope}=ctx;
  const a=read(raw,"#[derive(Default)] pub(crate) struct @name(Option<(@Enum,Span)>);",{name:[plan.name]});
  need(["Default","Option","Some","None","matches"].every(k=>scope.prelude(k))&&!scope.macro(["Default"])&&!scope.macro(["matches"]),"core names");
  const v=new Values(graph,ctx,true);
  v.namedUnits=true;v.factories=new Map();v.symbols=new Map();
  const base=v.use(plan.trait.binding,true),mapping=v.use(m.mapping);
  v.use(m.context);v.use(m.args);v.use(m.symbol.binding!);v.use(m.template.binding!);v.use(m.stability.binding!,true);
  for(const id of ["Span","FinalizeCheckContext","FinalizeContext"])v.use(binding(scope,id,"struct"));
  const t=binding(scope,a.Enum[0],"enum"),model=graph.lookup(t).model;
  need(model?.layout==="tagged","state enum");
  v.use(t,true);
  const state=new Accumulator(v,m,model,a);
  const lines=[print(a,"v0: Option<[@Enum, Span]> = None;")];
  for(const c of plan.values.values()){
    need(c.value,"missing constant");
    if(c.name===m.targets.name){
      lines.push("readonly "+c.name+": "+v.type(c.type)+" = "+v.expression(c.value,c.type)+";");
    }else{
      need(c.name===m.table.name,"callback table");
      const data=table(v,m,{named:new Set(["unstable"]),flat:true},c.value,row=>state.callback(row));
      lines.push("readonly "+c.name+": "+mapping+"<this, AcceptContext, ArgParser> = "+data+";");
    }
  }
  const fn=plan.methods.get(m.finish.name),check=plan.methods.get("deferred_finalize_check");
  need(plan.methods.size===2&&fn&&check,"finalizer methods");
  const b=read(fn,`fn @finish(self,@cx:&mut FinalizeContext<'_, '_>)->Option<AttributeKind>{
    self.0.map(|(@item,@span)|AttributeKind::@kind(@item,@span))}`,{...a,finish:[m.finish.name]});
  const kind=binding(scope,"AttributeKind","enum"),variant=graph.lookup(kind).model?.members.get(b.kind[0]);
  need(variant?.args.length===2&&variant.args[0].name===t.name&&variant.args[0].binding?.owner===t.owner&&
    variant.args[1].name==="Span"&&!variant.fields,"tuple attribute");
  v.use(kind,true);
  lines.push(print(b,`@finish(@cx: FinalizeContext): Option<AttributeKind> {
    if (this.v0 === None) return None;
    const [@item, @span] = this.v0;
    return Some(AttributeKind.@kind(@item, @span));
}`));
  lines.push(state.hook(check,b.kind,variant.tag));
  graph.publish();
  return [deferredInputs(v,uses,state),"",...comments,"export class "+plan.name+" extends "+base+"<AcceptContext, ArgParser, FinalizeCheckContext> "+braces(lines.join("\n\n")),""].join("\n");
}
