// Name/value lists with independent Option<(T, Span)> fields. The mutable
// slots survive duplicate keys and allow several diagnostics per parse.
import {bind,braces,inside,print,read} from "./choice-head";
import {binding} from "./flow-bindings";
import {parts,type Row} from "./item-syntax";
import type {Type} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {matchRows} from "./record-repetitions";
import {optionImports} from "./trait-keyed-imports";
import {Guards} from "./trait-list-guards";
import type {Values} from "./trait-values";
import {need} from "./traversal-model";
import type {Use} from "./use";

function block(group:Row){return new Guards(inside(group),new Map());}
function done(g:Guards){need(g.pos===g.tokens.length,"unconsumed option statements");}
function unique(names:Row){need(new Set(names.map(typeName)).size===names.length,"local name collision");}

export type ParsedKey={name:string;ty:string;parsed:string};
export class KeyedOptions {
  private defs=new Map<string,Row>();
  private notes=new Map<string,Row>();
  private code=new Map<string,string>();
  private parsed:ParsedKey[]=[];
  constructor(readonly v:Values,helpers:Row[],readonly uses:Use[]){
    v.factories=new Map();v.symbols=new Map();v.namedUnits=true;
    for(const tokens of helpers){
      const row=tokens.filter(t=>!t.startsWith("//")),id=row[1];
      this.notes.set(id,tokens.filter(t=>t.startsWith("//")));
      need(row[0]==="fn"&&!this.defs.has(id)&&
        v.ctx.scope.find([id])?.owner===v.ctx.scope,"local helper");
      this.defs.set(typeName(id),row);
    }
  }
  private helper(id:Row){
    const row=this.defs.get(id[0]);
    need(row,"unresolved helper");
    return row;
  }
  private symbol(id:Row){
    const path=["sym",id[0]],value=this.v.ctx.scope.find(path)?.symbolValue;
    need(value!==undefined,"unknown symbol "+id[0]);
    this.v.used.add("sym");
    return this.v.symbol(path,value);
  }
  private choices(group:Row){
    return parts(inside(group,"[")).map(row=>this.symbol(read(row,"sym::@id").id)).join(", ");
  }
  private extract(id:Row){
    if(this.code.has(id[0]))return;
    const a=read(this.helper(id),`fn @fn(@cx:&mut AcceptContext<'_, '_>,@key:Symbol,@val:&NameValueParser,@span:Span,
      @out:&mut Option<(Symbol,Span)>,@failed:&mut bool,) @@body`,{fn:id});
    const g=block(a.body);
    read(g.take(),"if @out.is_some(){@cx.adcx().duplicate_key(@span,@key);*@failed=true;return;}",a);
    const p=read(g.take(),"let Some(@value)=@cx.expect_string_literal(@val) else {*@failed=true;return;};",a);
    read(g.take(),"*@out=Some((@value,@val.value_span));",p);
    done(g);
    unique([a.cx,a.key,a.val,a.span,a.out,a.failed,p.value,["None"],["Some"]].flat());
    this.code.set(id[0],print(p,`function @fn(@cx: AcceptContext, @key: Symbol, @val: NameValueParser, @span: Span, @out: Mut<Option<[Symbol, Span]>>, @failed: Mut<boolean>) {
    if (@out.v !== None) {
        @cx.adcx().duplicate_key(@span, @key);
        @failed.v = true;
        return;
    }
    const @value = @cx.expect_string_literal(@val);
    if (@value === None) {
        @failed.v = true;
        return;
    }
    @out.v = Some([@value, @val.value_span]);
}`));
  }
  private enumeration(id:Row){
    const b=binding(this.v.ctx.scope,id[0],"enum"),m=this.v.graph.lookup(b).model;
    need(m?.layout==="unit"&&b.name===id[0],"named unit enum");
    this.v.use(b,true);
    return m.members;
  }
  private parse(id:Row){
    const a=read(this.helper(id),`fn @fn(@cx:&mut AcceptContext<'_, '_>,@value:Option<(Symbol,Span)>,@failed:&mut bool,)
      ->Option<(@ty,Span)> @@body`,{fn:id});
    const g=block(a.body);
    const p=read(g.take(),"let(@value,@span)=@value?;",a);
    const m=read(g.take(),"let @value=match @value @@cases;",p);
    const arms=matchRows(["match",...a.value,...m.cases],2);
    need(arms&&arms.length>1,"symbol match");
    const variants=this.enumeration(a.ty),seen=new Set<string>(),lines:Row=[];
    unique(["input","Some","None","sym",a.cx[0],a.value[0],p.span[0],a.failed[0],a.ty[0],a.value[0]+"2"]);
    for(const {pattern,expr} of arms.slice(0,-1)){
      const sym=this.symbol(read(pattern,"sym::@key").key);
      const arm=read(expr,"@ty::@tag",a);
      need(!seen.has(sym)&&variants.has(arm.tag[0]),"enum mapping");
      seen.add(sym);
      lines.push("case "+sym+print({...arm,parsed:[a.value[0]+"2"]},": @parsed = @ty.@tag; break;"));
    }
    const other=arms.at(-1)!;read(other.pattern,"_");
    const error=bind(other.expr,"@cx.adcx().expected_specific_argument(@span,&@@items,);*@failed=true;return None;",p)??
      read(other.expr,"@cx.adcx().expected_specific_argument(@span,&@@items);*@failed=true;return None;",p);
    lines.push("default:",indent(print(p,"@cx.adcx().expected_specific_argument(@span, [")+this.choices(error.items)+"]);\n"+
      print(p,"@failed.v = true;\nreturn None;")));
    read(g.take(),"Some((@value,@span))",p);
    done(g);
    this.code.set(id[0],print({...p,parsed:[a.value[0]+"2"]},`function @fn(@cx: AcceptContext, input: Option<[Symbol, Span]>, @failed: Mut<boolean>): Option<[@ty, Span]> {
    if (input === None) return None;
    const [@value, @span] = input;
    let @parsed: @ty;
    switch (@value) {
        ${lines.join("\n").replaceAll("\n","\n        ")}
    }
    return Some([@parsed, @span]);
}`));
    return a.ty[0];
  }
  // The first optional field may be required by the second. A present
  // first field then selects which second-field values are compatible.
  private validate(id:Row){
    const [first,second]=this.parsed;
    const a=read(this.helper(id),`fn @fn(@cx:&mut AcceptContext<'_, '_>,@left:Option<(@Left,Span)>,
      @right:Option<(@Right,Span)>,@failed:&mut bool,) @@body`,{fn:id,Left:[first.ty],Right:[second.ty]});
    const g=block(a.body);
    const p=read(g.take(),"let @attr=@cx.attr_span;",a);
    const r=read(g.take(),`let Some((@left,@lhs))=@left else {
      if let Some((_,@rhs))=@right{
        *@failed=true;
        @cx.emit_err(diagnostics::@missing{@attr,@rhs});
      }
      return;
    };`,p);
    const m=read(g.take(),"match @left @@cases",r);
    const arms=matchRows(["match",...a.left,...m.cases],2,true);
    const remaining=new Set(this.enumeration(a.Left).keys());
    const cases:Row=[];
    let diag:string|undefined;
    unique(["kind","value","None","diagnostics",a.Left[0],a.Right[0],a.cx[0],a.left[0],a.right[0],a.failed[0],r.attr[0],r.lhs[0],r.rhs[0]]);
    need(arms,"optional discriminator match");
    for(const {pattern,expr} of arms){
      const variant=read(pattern,"@Left::@tag",a);
      need(remaining.delete(variant.tag[0]),"duplicate enum arm");
      const label=print(variant,"case @Left.@tag:");
      if(!expr.length){cases.push(label+" break;");continue;}
      const exact=bind(expr,`if let Some((@Right::@value,@rhs))=@right{
        *@failed=true;
        @cx.emit_err(diagnostics::@diag{@left,@right:@Right::@value,@attr,@lhs,@rhs,});
      }`,r);
      const arm=exact??read(expr,`if let Some((@right,@rhs))=@right{
        *@failed=true;
        @cx.emit_err(diagnostics::@diag{@left,@right,@attr,@lhs,@rhs,});
      }`,r);
      if(exact)need(this.enumeration(a.Right).has(arm.value[0]),"invalid option discriminator");
      need(!diag||diag===arm.diag[0],"inconsistent diagnostic shape");
      diag=arm.diag[0];
      const filter=exact?" && @right[0] === @Right.@value":"",value=exact?"@Right.@value":"value";
      cases.push(label,print(arm,`    if (@right !== None${filter}) {
        const [${exact?"":"value"}, @rhs] = @right;
        @failed.v = true;
        @cx.emit_err(diagnostics.@diag({
            @left: kind,
            @right: ${value},
            @attr,
            @lhs,
            @rhs,
        }));
    }
    break;`));
    }
    need(!remaining.size&&diag,"non-exhaustive validator");
    done(g);
    this.code.set(id[0],print(r,`function @fn(@cx: AcceptContext, @left: Option<[@Left, Span]>, @right: Option<[@Right, Span]>, @failed: Mut<boolean>) {
    const @attr = @cx.attr_span;
    if (@left === None) {
        if (@right !== None) {
            const [, @rhs] = @right;
            @failed.v = true;
            @cx.emit_err(diagnostics.@missing({ @attr, @rhs }));
        }
        return;
    }
    const [kind, @lhs] = @left;
    switch (kind) ${braces(cases.join("\n")).replaceAll("\n","\n    ")}
}`));
    return {...r,diag:[diag]};
  }
  convert(key:string,body:Row,locals:Map<string,Type>,params:Row,target:string){
    const [cx,args]=[...locals],{v}=this,scope=v.ctx.scope;
    need(!this.parsed.length&&params.length===2&&cx[1].binding?.name==="AcceptContext"&&args[1].binding?.name==="ArgParser"&&
      target==="AttributeKind","borrowed keyed list conversion");
    const g=new Guards(body,v.bodyNotes);
    const q=read(g.take(),"let @list=@cx.expect_list(@args,@cx.attr_span)?;",{cx:[cx[0]],args:[args[0]]});
    g.lines.push(print(q,"const @list = @cx.expect_list(@args, @cx.attr_span);"),print(q,"if (@list === None) return None;"));
    const fields:Row=[];
    while(g.tokens[g.pos+4]==="None"){
      const p=read(g.take(),"let mut @id=None;");
      fields.push(p.id[0]);
      g.lines.push(print(p,"const @id = new Mut<Option<[Symbol, Span]>>(None);"));
    }
    need(fields.length===2,"paired named fields");
    const a=read(g.take(),"let mut @failed=false;",q);
    g.lines.push(print(a,"const @failed = new Mut(false);"));
    const loop=read(g.take(),"for @item in @list.mixed() @@body",a);
    const child=block(loop.body);
    const p=read(child.take(),`let Some((@path,@arg))=@cx.expect_name_value(@item,@item.span(),None) else {
      @failed=true;
      break;
    };`,loop);
    const m=read(child.take(),"match @path.name @@cases",p);
    const arms=matchRows(["match",...p.path,".","name",...m.cases],4);
    need(arms&&arms.length>1,"expected named keys");
    const cases:Row=[],seen=new Set<string>();
    for(const {pattern,expr} of arms.slice(0,-1)){
      const tag=read(pattern,"sym::@key",p),name=this.symbol(tag.key);
      const call=read(expr,"@extract(@cx,sym::@key,@arg,@item.span(),&mut @field,&mut @failed)",tag);
      this.extract(call.extract);
      need(fields.includes(call.field[0])&&!seen.has(name),"unknown field or duplicate arm");
      seen.add(name);
      cases.push(print(call,"case sym.@key: @extract(@cx, sym.@key, @arg, @item.span(), @field, @failed); break;"));
    }
    const other=arms.at(-1)!;read(other.pattern,"_");
    const error=read(other.expr,"@cx.adcx().expected_specific_argument(@item.span(),&@@items);@failed=true;",p);
    cases.push("default:",indent(print(p,"@cx.adcx().expected_specific_argument(@item.span(), [")+this.choices(error.items)+"]);\n"+
      print(p,"@failed.v = true;")));
    done(child);
    g.lines.push(print(p,`const iter = @list.mixed();
for (;;) {
    const @item = iter.next();
    if (@item === None) break;
    const pair = @cx.expect_name_value(@item, @item.span(), None);
    if (pair === None) {
        @failed.v = true;
        break;
    }
    const [@path, @arg] = pair;
    switch (@path.name) ${braces(cases.join("\n")).replaceAll("\n","\n    ")}
}`));
    for(const name of fields){
      const parser=read(g.take(),"let @field=@parse(@cx,@field,&mut @failed);",{...a,field:[name]});
      const ty=this.parse(parser.parse),parsed=name+"2";
      this.parsed.push({name,ty,parsed});
      g.lines.push(print(parser,"const "+parsed+" = @parse(@cx, @field.v, @failed);"));
    }
    const call=read(g.take(),"@check(@cx,@one,@two,&mut @failed);",{...a,one:[fields[0]],two:[fields[1]]});
    const validated=this.validate(call.check);
    const final=this.parsed.map(p=>p.parsed).join(", ");
    g.lines.push(print(call,"@check(@cx, "+final+", @failed);"));
    read(g.take(),"if @failed{return None;}",a);
    const out=read(g.take(),"Some(AttributeKind::@variant(@one,@two))",call);
    const ctor=v.graph.lookup(binding(scope,target,"enum")).model?.members.get(out.variant[0]);
    need(ctor&&!ctor.fields&&ctor.args.length===2,"optional pair constructor");
    for(const [i,t] of ctor.args.entries()){
      const tuple=t.args[0];
      need(!t.binding&&t.name==="Option"&&tuple.name==="tuple"&&tuple.args[0].name===this.parsed[i].ty&&
        tuple.args[0].binding?.owner===scope.find([this.parsed[i].ty])?.owner&&
        tuple.args[1].binding?.name==="Span"&&tuple.args[1].binding.owner===scope.find(["Span"])?.owner,"constructor field");
    }
    done(g);
    g.lines.push(print(a,"if (@failed.v) return None;"),print(out,"return Some(AttributeKind.@variant("+final+"));"));
    optionImports(v,this.uses,this.parsed,validated);
    unique([...fields,...this.parsed.map(p=>p.parsed),a.cx[0],a.args[0],a.list[0],p.item[0],p.arg[0],p.path[0],a.failed[0],
      "pair","iter",...this.defs.keys(),...new Set(v.conversionImports!.names)]);
    return typeName(key)+"("+params.join(", ")+"): Option<AttributeKind> "+braces(g.lines.join("\n"));
  }
  emit(){
    need(this.code.size===this.defs.size,"unused option helper");
    return [[...this.defs.keys()].map(id=>[...this.notes.get(id)!,this.code.get(id)!].join("\n")).join("\n\n")];
  }
}
