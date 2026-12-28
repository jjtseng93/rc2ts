// Shared local constants and Option-returning tuple helpers. Validate
// the private function at its definition and the fields at each call.
import {bind,braces,inside,print,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {parts,type Row} from "./item-syntax";
import {ty,type Type} from "./receiver-types";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {associatedType} from "./trait-constants";
import {diagnosticCall} from "./trait-diagnostic";
import {Guards} from "./trait-list-guards";
import {tupleImports} from "./trait-tuple-imports";
import type {Values} from "./trait-values";
import {need} from "./traversal-model";
import type {Use} from "./use";

export class TupleHelper {
  a:Captures;
  notes=new Map<number,Row>();
  callers=0;
  constructor(readonly v:Values,helper:Row,readonly uses:Use[]){
    v.factories=new Map();
    v.symbols=new Map();
    v.namedUnits=true;
    const row=helper.filter(t=>!t.startsWith("//"));
    const a=this.a=read(row,`fn @helper(@cx:&mut AcceptContext<'_, '_>,@args:&ArgParser,@mandatory:bool,)
      ->Option<(Option<Symbol>,ThinVec<Symbol>)> @@body`);
    const start=row.length-a.body.length+1;
    let offset=-start;
    for(const t of helper){
      if(t.startsWith("//")){
        const at=Math.max(offset,-1);
        this.notes.set(at,[...this.notes.get(at)??[],t]);
      }
      else offset++;
    }
    const scope=v.ctx.scope;
    need(scope.find(a.helper)?.owner===scope,"private helper resolution");
  }
  constants(rows:Row[]){
    const {v}=this,scope=v.ctx.scope,lines:Row=[];
    for(const row of rows){
      lines.push(...row.filter(t=>t.startsWith("//")));
      const a=read(row.filter(t=>!t.startsWith("//")),"const @name:@@@type=@@@value;");
      const name=typeName(a.name[0]),t=associatedType(scope,a.type,true);
      need(!v.constants.has(name)&&scope.find([name])?.owner===scope,"private constant resolution");
      lines.push("const "+name+": "+v.type(t)+" = "+v.expression(a.value,t)+";","");
      v.constants.set(name,t);
    }
    return lines;
  }
  convert(key:string,body:Row,locals:Map<string,Type>,params:Row,target:string){
    const [cx,args]=[...locals],{v}=this,scope=v.ctx.scope;
    need(params.length===2&&cx[1].binding?.name==="AcceptContext"&&args[1].binding?.name==="ArgParser"&&
      target==="AttributeKind","borrowed list conversion");
    const a=read(body,`let(@name,@attrs)=@helper(@cx,@args,@@flag)?;
      Some(AttributeKind::@variant@@record)`,{cx:[cx[0]],args:[args[0]],helper:this.a.helper});
    need(["true","false"].includes(a.flag[0]),"boolean helper argument");
    const ctor=v.graph.lookup(binding(scope,target,"enum")).model?.members.get(a.variant[0]);
    need(ctor?.fields?.length===2&&ctor.args.length===2,"named pair variant");
    const [first,second]=ctor.args,optional=first.name==="Option"&&!first.binding;
    need((optional?first.args[0]:first)?.binding?.symbolType&&second.name==="ThinVec"&&
      second.args[0]?.binding?.symbolType,"symbol tuple fields");
    const fields=parts(inside(a.record)),head=ctor.fields[0];
    need(fields.length===2&&ctor.fields[1]===a.attrs[0]&&fields[1].length===1&&fields[1][0]===a.attrs[0],
      "tuple initializer");
    let firstField:string;
    if(optional){
      need(head===a.name[0]&&bind(fields[0],"@name",a),"optional symbol");
      firstField=typeName(head);
    }else{
      const data=read(fields[0],"@field:@name.expect(@@message)",{...a,field:[head]});
      const msg=stringToken(data.message[0]);
      need(msg!==undefined,"expect message");
      firstField=print(data,"@field: expect(@name, ")+JSON.stringify(msg)+")";
    }
    const names=["pair",a.name[0],a.attrs[0],cx[0],args[0],a.helper[0],"None","Some","expect","AttributeKind"];
    need(new Set(names).size===names.length,"tuple local collision");
    this.callers++;
    return typeName(key)+"("+params.join(", ")+"): Option<AttributeKind> "+braces([
      ...[...v.bodyNotes.values()].flat(),
      print(a,"const pair = @helper(@cx, @args, @flag);"),
      "if (pair === None) return None;",
      print(a,"const [@name, @attrs] = pair;"),
      print(a,"return Some(AttributeKind.@variant(")+braces(firstField+",\n"+typeName(a.attrs[0])+",")+"));"
    ].join("\n"));
  }
  lint(g:Guards,outer:Captures){
    const {v}=this,scope=v.ctx.scope;
    const a=read(g.take(),`if rustc_feature::is_builtin_attr_name(@ident.name){
      @cx.emit_lint(@lint,crate::diagnostics::@diag,@ident.span,);
    }`,outer);
    const span=ty("Span",[],binding(scope,"Span","struct"));
    const base={text:a.cx[0],type:{...ty("AcceptContext",[],binding(scope,"AcceptContext","struct")),borrow:"mut" as const}};
    diagnosticCall({v,locals:new Map(),aliases:new Map(),cells:new Set(),builtin(){throw SyntaxError("builtin");},
      value(row){read(row,"@ident.span",a);return {type:span,text:row.join("")};}
    },base,"emit_lint",[a.lint,["crate","::","diagnostics","::",...a.diag],[...a.ident,".","span"]]);
    need(v.diagnostics.has(a.diag[0]),"diagnostic export");
    g.lines.push(print(a,`if (rustc_feature.is_builtin_attr_name(@ident.name.text)) {
    @cx.emit_lint(@lint, diagnostics.@diag, @ident.span);
}`));
    return a;
  }
  emit(){
    const {v}=this;
    need(this.callers,"unused private helper");
    const g=new Guards(inside(this.a.body),this.notes);
    let a=read(g.take(),`let Some(@list)=@args.as_list() else {
      if @args.as_no_args().is_ok()&&!@mandatory{return Some((None,ThinVec::new()));}
      let @span=@cx.attr_span;
      @cx.adcx().expected_list(@span,@args);
      return None;
    };`,this.a);
    g.lines.push(print(a,`const @list = @args.as_list();
if (@list === None) {
    if (@args.as_no_args().ok && !@mandatory) {
        return Some([None, ThinVec.new<Symbol>()]);
    }
    const @span = @cx.attr_span;
    @cx.adcx().expected_list(@span, @args);
    return None;
}`));
    a=read(g.take(),"let mut @items=@list.mixed();",a);
    g.lines.push(print(a,"const @items = @list.mixed();"),"");
    a=read(g.take(),`let Some(@first)=@items.next() else {
      @cx.adcx().expected_at_least_one_argument(@list.span);return None;
    };`,a);
    g.guard("first",print(a,"@items.next()"),print(a,"@cx.adcx().expected_at_least_one_argument(@list.span)"));
    const first=meta(g,a.cx,a.first,"first");
    const head=word(g,first,false);
    a=read(g.take(),"let mut @values=ThinVec::new();",a);
    g.lines.push(print(a,"const @values = ThinVec.new<Symbol>();"));
    a=read(g.take(),"if let Some(@attrs)=@items.next() @@nested",a);
    const nested=new Guards(inside(a.nested),new Map());
    const group=meta(nested,a.cx,a.attrs,typeName(a.attrs[0]));
    const test=read(nested.take(),`if !@meta.path().word_is(sym::@key){
      @cx.adcx().expected_specific_argument(@attrs.span(),&[sym::@key]);return None;
    }`,{...a,meta:group.meta});
    const symbol=v.ctx.scope.find(["sym",test.key[0]])?.symbolValue;
    need(symbol!==undefined,"unknown word symbol");
    v.symbol(["sym",test.key[0]],symbol);
    nested.lines.push(print(test,`if (!@meta.path().word_is(sym.@key)) {
    @cx.adcx().expected_specific_argument(@attrs.span(), [sym.@key]);
    return None;
}`));
    const list=read(nested.take(),"let @list=@cx.expect_list(@meta.args(),@attrs.span())?;",{...group,attrs:a.attrs});
    nested.lines.push(print(list,"const sub = @cx.expect_list(@meta.args(), @attrs.span());"),"if (sub === None) return None;");
    const loop=read(nested.take(),"for @entry in @list.mixed() @@block",list);
    const child=new Guards(inside(loop.block),new Map());
    child.lines.push("const entry = iter.next();","if (entry === None) break;");
    const element=meta(child,a.cx,loop.entry,"entry");
    const ident=word(child,element,true);
    const call=this.lint(child,ident);
    read(child.take(),"@values.push(@ident.name);",{...ident,values:a.values});
    child.lines.push(print({...ident,values:a.values},"@values.push(@ident.name.text);"));
    need(child.pos===child.tokens.length&&nested.pos===nested.tokens.length,"unconsumed nested arguments");
    nested.lines.push("const iter = sub.mixed();","for (;;) "+braces(child.lines.join("\n")));
    g.lines.push(print(a,"const @attrs = @items.next();"),print(a,"if (@attrs !== None) ")+braces(nested.lines.join("\n")),"");
    a=read(g.take(),"if let Some(@last)=@items.next(){@cx.adcx().expected_no_args(@last.span());}",a);
    g.lines.push(print(a,`const @last = @items.next();
if (@last !== None) {
    @cx.adcx().expected_no_args(@last.span());
}`));
    read(g.take(),"Some((Some(@ident.name),@values))",{...head,values:a.values});
    need(g.pos===g.tokens.length,"unconsumed helper statements");
    g.lines.push(print({...head,values:a.values},"return Some([@ident.name.text, @values]);"));
    const imports=tupleImports(v,this.uses,call);
    const locals=["cx","args","mandatory","list","items","span","attrs","values","last"].map(k=>typeName(a[k][0]));
    const names=[...locals,...new Set(imports),"first","sub","iter","entry",head.meta[0],head.ident[0],group.meta[0],ident.meta[0],ident.ident[0]];
    need(new Set(names).size===names.length,"helper temporary collision");
    const start=this.notes.get(-1)??[],end=this.notes.get(g.tokens.length)??[];
    return [...start,print(a,"function @helper(@cx: AcceptContext, @args: ArgParser, @mandatory: boolean)")+
      ": Option<[Option<Symbol>, ThinVec<Symbol>]> "+braces([...g.lines,...end].join("\n")).replace(/ +\n/g,"\n")];
  }
}

function meta(g:Guards,cx:Row,item:Row,operand:string){
  const a=read(g.take(),`let Some(@meta)=@item.meta_item() else {
    @cx.adcx().@report(@item.span());return None;
  };`,{cx,item});
  need(["expected_identifier","expected_not_literal"].includes(a.report[0]),"meta diagnostic");
  g.guard(typeName(a.meta[0]),operand+".meta_item()",print(a,"@cx.adcx().@report("+operand+".span())"));
  return a;
}
function word(g:Guards,arg:Captures,early:boolean){
  const noArgs=()=>{
    read(g.take(),"@cx.expect_no_args(@meta.args())?;",arg);
    g.lines.push(print(arg,"if (@cx.expect_no_args(@meta.args()) === None) return None;"));
  };
  if(early)noArgs();
  const a=read(g.take(),`let Some(@ident)=@meta.path().word() else {
    @cx.adcx().expected_identifier(@meta.path().span());return None;
  };`,arg);
  g.guard(typeName(a.ident[0]),print(a,"@meta.path().word()"),print(a,"@cx.adcx().expected_identifier(@meta.path().span())"));
  read(g.take(),"if !@ident.name.can_be_raw(){@cx.adcx().expected_identifier(@ident.span);return None;}",a);
  g.lines.push(print(a,`if (!@ident.name.can_be_raw()) {
    @cx.adcx().expected_identifier(@ident.span);
    return None;
}`));
  if(!early)noArgs();
  return a;
}
