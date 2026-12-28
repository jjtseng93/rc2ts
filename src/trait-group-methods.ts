import {bind,braces,inside,print,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {parts,type Row} from "./item-syntax";
import type {Type} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {matchRows} from "./record-repetitions";
import type {Implementation} from "./trait-constants";
import {groupImports} from "./trait-group-imports";
import {stateful} from "./trait-group-state";
import {Guards} from "./trait-list-guards";
import {listLookup} from "./trait-list-lookup";
import type {Mapping} from "./trait-mapping-contract";
import {importedStatic} from "./trait-static";
import type {Values} from "./trait-values";
import {need} from "./traversal-model";
import type {Use} from "./use";

export class GroupMethods{
  lookup?:ReturnType<typeof listLookup>;
  issue?:string;
  lint?:string;
  checked=false;
  constructor(readonly v:Values,readonly m:Mapping,readonly uses:Use[]){}
  guard(key:string,row:Row){
    const {v}=this,{scope}=v.ctx;
    const context=binding(scope,"FinalizeCheckContext","struct");
    v.use(context);
    const def=scope.source().items.get(key);
    need(!this.lookup&&def&&def.row.join(" ")===row.filter(t=>!t.startsWith("//")).join(" "),"local guard source");
    const helper=this.lookup=listLookup(v,key,undefined,context.owner);
    for(const name of helper.imports)v.used.add(name);
    return helper.body;
  }
  state(p:Implementation,d:Row,r:Row,b:boolean){return stateful(this.v,this.m,p,d,r,b);}
  symbol(key:Row){
    const path=["sym",key[0]],value=this.v.ctx.scope.find(path)?.symbolValue;
    need(value!==undefined,"unresolved option symbol");
    return this.v.symbol(path,value);
  }
  check(body:Row,a:Captures){
    const direct=bind(body,"@fn(@cx,@arg);",a);
    if(direct){
      need(this.lookup&&direct.fn[0]===this.lookup.fn.split(".").at(-1),"unresolved finalization guard");
      this.checked=true;
      return print(direct,"@fn(@cx, @arg);");
    }
    const r=read(body,`let AstTarget::@target(_,@item)=@cx.ast_target else {return;};
      if !@item.@field{@cx.emit_err(@issue{@arg});}`,a);
    const target=binding(this.v.ctx.scope,"AstTarget","enum");
    const tag=this.v.ctx.scope.variant(["AstTarget",r.target[0]]);
    need(tag?.owner===target.owner&&tag.variant==="MacroDef"&&r.field[0]==="macro_rules"&&r.arg[0]==="attr_span"&&
      (!this.issue||this.issue===r.issue[0]),"AST definition field");
    this.issue=r.issue[0];
    return print(r,`if (@cx.ast_target.tag !== AstTarget.@target) return;
const @item = @cx.ast_target.v1;
if (!@item.@field) {
    @cx.emit_err(@issue({ @arg }));
}`);
  }
  flag(g:Guards,a:Captures){
    const p=read(g.take(),"let @result=match @arg @@cases;",a);
    const arms=matchRows(["match",...a.arg,...p.cases],2);
    need(arms?.length===3,"three argument kinds");
    const cases:Row=[],seen=new Set<string>();
    for(const {pattern,expr} of arms){
      const tag=pattern[2];
      need(!seen.has(tag),"duplicate argument");seen.add(tag);
      const label="case "+JSON.stringify(tag)+": ";
      if(tag==="NoArgs"){
        read(pattern,"ArgParser::NoArgs");
        need(expr.length===1&&["true","false"].includes(expr[0]),"boolean default");
        cases.push(label+print(p,"@result = ")+expr[0]+"; break;");
      }else if(tag==="List"){
        const list=read(pattern,"ArgParser::List(@list)",p);
        const b=read(expr,`let Some(@item)=@list.as_single() else{
            @cx.adcx().warn_ill_formed_attribute_input(@lint);return None;
          };
          if @item.meta_item_no_args().is_some_and(|@m|@m.path().word_is(sym::@key)){@@ok}
          else{@cx.adcx().warn_ill_formed_attribute_input(@lint);return None;}`,list);
        need(["true","false"].includes(b.ok[0])&&(!this.lint||this.lint===b.lint[0]),"flag case");
        this.lint=b.lint[0];
        importedStatic(this.v,this.lint);
        this.symbol(b.key);
        cases.push(label+braces(print(b,`const @list = @arg.v0;
const @item = @list.as_single();
if (@item === None) {
    @cx.adcx().warn_ill_formed_attribute_input(@lint);
    return None;
}
if (@item.meta_item_no_args()?.path().word_is(sym.@key)) {
    @result = @ok;
} else {
    @cx.adcx().warn_ill_formed_attribute_input(@lint);
    return None;
}
break;`)));
      }else{
        const nv=read(pattern,"ArgParser::NameValue(@nv)",p);
        read(expr,"@cx.adcx().expected_list_or_no_args(@nv.args_span());return None;",nv);
        cases.push(label+braces(print(nv,"const @nv = @arg.v0;\n@cx.adcx().expected_list_or_no_args(@nv.args_span());\nreturn None;")));
      }
    }
    g.lines.push(print(p,"let @result: boolean;\nswitch (@arg.tag) ")+braces(cases.join("\n")));
    const out=read(g.take(),"Some(AttributeKind::@variant{span:@cx.attr_span,@result})",p);
    const c=this.v.graph.lookup(binding(this.v.ctx.scope,"AttributeKind","enum")).model?.members.get(out.variant[0]);
    need(c?.fields?.join(" ")==="span "+p.result[0]&&c.args[0].binding?.name==="Span"&&c.args[1].name==="bool","flag payload");
    g.lines.push(print(out,"return Some(AttributeKind.@variant({ span: @cx.attr_span, @result }));"));
  }
  choice(g:Guards,a:Captures){
    let p=read(g.take(),"let @single=@cx.expect_single_element_list(@arg,@cx.attr_span)?;",a);
    g.lines.push(print(p,"const @single = @cx.expect_single_element_list(@arg, @cx.attr_span);"),
      print(p,"if (@single === None) return None;"));
    p=read(g.take(),"let Some(@meta)=@single.meta_item() else {@cx.adcx().expected_not_literal(@single.span());return None;};",p);
    g.guard(typeName(p.meta[0]),print(p,"@single.meta_item()"),print(p,"@cx.adcx().expected_not_literal(@single.span())"));
    read(g.take(),"let _=@cx.expect_no_args(@meta.args());",p);
    p=read(g.take(),"let @path=@meta.path().word_sym();",p);
    g.lines.push(print(p,"@cx.expect_no_args(@meta.args());\nconst @path = @meta.path().word_sym();"));
    const m=read(g.take(),"let @result=match @path @@cases;",p);
    const arms=matchRows(["match",...p.path,...m.cases],2);
    need(arms&&arms.length>1,"enum choice branches");
    const cases:Row=[],seen=new Set<string>();
    const out=read(g.take(),"Some(AttributeKind::@variant(@result))",m);
    const c=this.v.graph.lookup(binding(this.v.ctx.scope,"AttributeKind","enum")).model?.members.get(out.variant[0]);
    const b=c?.args[0].binding;
    need(c&&!c.fields&&c.args.length===1&&b&&this.v.graph.lookup(b).model?.layout==="unit","unit enum output");
    this.v.use(b,true);
    for(const {pattern,expr} of arms.slice(0,-1)){
      const key=read(pattern,"Some(sym::@name)").name;
      const v=read(expr,"@ty::@member",{...m,name:key,ty:[b.name]});
      const symbol=this.symbol(key);
      need(!seen.has(symbol)&&this.v.graph.lookup(b).model?.members.has(v.member[0])&&
        this.v.ctx.scope.find([b.name])?.owner===b.owner,"verified enum variant");
      seen.add(symbol);
      cases.push(print(v,"case sym.@name: @result = @ty.@member; break;"));
    }
    const last=arms.at(-1)!;
    read(last.pattern,"_");
    const error=read(last.expr,"@cx.adcx().expected_specific_argument(@meta.span(),&@@options);return None;",m);
    const words=parts(inside(error.options,"[")).map(row=>this.symbol(read(row,"sym::@name").name));
    cases.push("default:",indent(print(m,"@cx.adcx().expected_specific_argument(@meta.span(), [")+words.join(", ")+"]);\nreturn None;"));
    g.lines.push(print(m,"let @result: ")+b.name+";\n"+print(m,"switch (@path) ")+braces(cases.join("\n")),
      print(out,"return Some(AttributeKind.@variant(@result));"));
  }
  method(plan:Implementation,key:string,body:Row,locals:Map<string,Type>,params:Row,unit:boolean){
    const [cx,arg]=[...locals];
    need(params.length===2&&cx[1].borrow==="mut"&&cx[1].binding?.name===(unit?"FinalizeCheckContext":"AcceptContext")&&
      arg[1].binding?.name===(unit?"Span":"ArgParser"),"parser hook arguments");
    const g=new Guards(body,this.v.bodyNotes),a={cx:[cx[0]],arg:[arg[0]]};
    const header=typeName(key)+"("+params.join(", ")+")";
    if(unit)return header+" "+braces([...this.v.bodyNotes.values()].flat().concat(this.check(body,a)).join("\n"));
    if(body[3]==="match")this.flag(g,a);
    else this.choice(g,a);
    need(g.pos===body.length,"unexpected parser tail");
    return header+": Option<AttributeKind> "+braces(g.lines.join("\n"));
  }
  imports(){
    need(this.checked&&this.lookup&&this.issue&&this.lint,"mixed parser group");
    return groupImports(this.v,this.uses,this.lookup,this.issue,this.lint);
  }
}
