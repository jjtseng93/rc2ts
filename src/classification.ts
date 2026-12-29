import {bind,print,read,type Captures} from "./choice-head";
import {caseTypes} from "./classify-patterns";
import {distinct,sections} from "./expansion-bridge";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import type {RecordIndex} from "./record-index";
import {matchRows} from "./record-repetitions";
import {need} from "./traversal-model";

// Translate loops over borrowed expression/type edges. Each column binds
// the same local across an or-pattern. Keep the Rust ordering of alternatives.
type Arm={pattern:Row,expr:Row};
type Tables=ReturnType<typeof caseTypes>;
function local(a:Captures,key:string,field=key){
  const name=print(a,"@"+key);
  return "let {"+field+(name===field?"":":"+name)+"}=k;";
}
function loop(tables:Tables,owner:string,body:Row){
  const table=tables.get(owner)!;
  const prefix=owner==="ExprKind"?"":"ast::"+owner+"::";
  const path=owner==="ExprKind"?"E.":"ast."+owner+".";
  const covered=new Set<string>();
  const arms=matchRows(["match",...body],1);
  need(arms,"match over "+owner);
  function condition(arm:Arm,bindings:Captures={},columns:Record<string,string>={}){
    const alternatives=parts(arm.pattern,"|").map(row=>{
      const name=row[prefix?4:0];
      const shape=table.get(name);
      need(shape,"unknown "+owner+" pattern "+name);
      const key=prefix+name;
      let test="",args="";
      if(Object.hasOwn(columns,name)){
        const syntax=columns[name];
        read(row,key+"("+syntax+")",bindings);
        if(syntax.includes("MatchKind"))test=syntax.split("::")[1];
        if(syntax.includes("Some("))test="Some";
        if(syntax.includes("None"))test="None";
        const pattern=syntax.replace(/ast::ForLoop\{label,\.\.\}/g,"_").replace(/(@\w+|label)/g,"_").replace("::",".");
        need(shape.tuple?.length===pattern.split(",").length,"pattern arity "+key);
        args="("+pattern+")";
      }else if(shape.tuple){
        const wild=shape.tuple.map(()=>"_").join(",");
        if(bind(row,key+"(..)")||bind(row,key+"{..}"))args="(_)";
        else{read(row,key+"("+wild+")");args="("+wild+")";}
      }else read(row,key);
      const cases=test?[test]:owner==="ExprKind"&&name==="Match"?["Prefix","Postfix"]:
        owner==="ExprKind"&&["Range","Ret","Break","Yeet"].includes(name)?["None","Some"]:[""];
      for(const which of cases){
        need(!covered.has(name+which),"overlapping pattern "+key);
        covered.add(name+which);
      }
      return path+name+args;
    });
    for(const key of Object.keys(columns))need(alternatives.some(x=>x.startsWith(path+key+"(")),"missing edge "+key);
    // Keep the argument lists of very large or-patterns bounded.
    const calls=[];
    while(alternatives.length)calls.push("is(k,"+alternatives.splice(0,alternatives.length>28?15:28).join(",")+")");
    return "if("+calls.join("||")+")";
  }
  function finish(){
    for(const name of table.keys()){
      const tests=owner==="ExprKind"&&name==="Match"?["Prefix","Postfix"]:
        owner==="ExprKind"&&["Range","Ret","Break","Yeet"].includes(name)?["None","Some"]:[""];
      for(const key of tests)need(covered.has(name+key),"missing "+name+key);
    }
  }
  return {arms,condition,finish};
}

function leading(tables:Tables,a:Captures){
  const {arms,condition,finish}=loop(tables,"ExprKind",a.head);
  need(arms.length===4,"leading expression match");
  const [label,left,method,other]=arms;
  read(label.expr,"return label.is_some();");
  const b=read(left.expr,"@expr=@edge;",a),c=read(method.expr,"@expr=&@method.receiver;",a);
  read(other.expr,"return false");
  const code=[
    condition(label,{}, {Block:"_,label",ForLoop:"ast::ForLoop{label,..}",Loop:"_,label,_",While:"_,_,label"})+"return k.label!==None;",
    condition(left,b,{Assign:"@edge,_,_",AssignOp:"_,@edge,_",Await:"@edge,_",Move:"@edge,_",Use:"@edge,_",
      Binary:"_,@edge,_",Call:"@edge,_",Cast:"@edge,_",Field:"@edge,_",Index:"@edge,_,_",Match:"@edge,_,MatchKind::Postfix",
      Range:"Some(@edge),_,_",Try:"@edge"})+"{\n    @expr=k.left;\n}",
    condition(method,c,{MethodCall:"@method"})+print(c,"{\n    "+local(c,"method","method_call")+"@expr=@method.receiver;\n}"),
    condition(other,{}, {Match:"_,_,MatchKind::Prefix",Range:"None,_,_"})+"return false;",
  ];
  finish();
  return print(a,`export function @leading(@expr:ast.Expr):bool {
    for(;;){
        let k=@expr.kind;
${indent(indent(code.join("\n")))}
    }
}`);
}

function trailing(tables:Tables,a:Captures){
  const {arms,condition,finish}=loop(tables,"ExprKind",a.tail);
  need(arms.length===8,"trailing expression match");
  const [right,yielded,closure,block,cast,call,atomic,none]=arms;
  const b=read(right.expr,"@expr=@edge;",a);
  const y=read(yielded.expr,"match @kind.expr(){Some(@e)=>@expr=@e,None=>break None,}",a);
  const c=read(closure.expr,"@expr=&@closure.body;",a);
  read(block.expr,"break Some(TrailingBrace::Expr(@expr))",a);
  const d=read(cast.expr,"break @type(@ty).map(TrailingBrace::MacCall);",a);
  const m=read(call.expr,"break (@mac.args.delim==Delimiter::Brace).then_some(TrailingBrace::MacCall(@mac));");
  read(atomic.expr,"break None;");
  read(none.expr,"break None;");
  const code=[
    condition(right,b,{AddrOf:"_,_,@edge",Assign:"_,@edge,_",AssignOp:"_,_,@edge",Binary:"_,_,@edge",Break:"_,Some(@edge)",
      Let:"_,@edge,_,_",Range:"_,Some(@edge),_",Ret:"Some(@edge)",Unary:"_,@edge",Yeet:"Some(@edge)",Move:"@edge,_",Become:"@edge"})+
      "{\n    @expr=is(k,E.Move(_,_))?k.left:k.right;\n}",
    condition(yielded,y,{Yield:"@kind"})+print(y,`{
    let @e=k.yield_kind.expr()
    if(!@e)return None;
    @expr=@e;
}`),
    condition(closure,c,{Closure:"@closure"})+print(c,"{\n    "+local(c,"closure","closure")+"@expr=@closure.body;\n}"),
    condition(block)+"{\n    return Some(TrailingBrace.Expr(@expr));\n}",
    condition(cast,d,{Cast:"_,@ty"})+"{\n    return map(@type(k.ty),TrailingBrace.MacCall);\n}",
    condition(call,m,{MacCall:"@mac"})+print(m,`{
    let @mac=k.mac_call;
    return @mac.args.delim===Delimiter.Brace?Some(TrailingBrace.MacCall(@mac)):None;
}`),
    condition(atomic)+"{\n    return None;\n}",
    condition(none,{}, {Break:"_,None",Range:"_,None,_",Ret:"None",Yeet:"None"})+"{\n    return None;\n}",
  ];
  finish();
  return print(a,`export function @trailing(@expr:ast.Expr):Option<TrailingBrace>{
    for(;;){
        let k=@expr.kind;
${indent(indent(code.join("\n")))}
    }
}`);
}

function types(tables:Tables,a:Captures){
  const {arms,condition,finish}=loop(tables,"TyKind",a.body);
  need(arms.length===7,"trailing type match");
  const [call,ref,binder,ptr,path,trait,none]=arms;
  const m=read(call.expr,"break (@mac.args.delim==Delimiter::Brace).then_some(@mac);");
  const r=read(ref.expr,"@ty=@inner;",a),b=read(binder.expr,"@ty=&@binder.inner_ty;",a);
  const f=read(ptr.expr,"match &@fn_ty.decl.output{ast::FnRetTy::Default(_)=>break None,ast::FnRetTy::Ty(@ret)=>@ty=@ret,}",a);
  const p=read(path.expr,"match @path(@p){Some(@next)=>@ty=@next,None=>break None,}",a);
  const q=read(trait.expr,`match @bounds.last(){
    Some(ast::GenericBound::Trait(@bound))=>{match @path(&@bound.trait_ref.path){
      Some(@next)=>@ty=@next,None=>break None,}}
    Some(ast::GenericBound::Outlives(_)|ast::GenericBound::Use(..))|None=>{break None;}
  }`,a);
  read(none.expr,"break None");
  const code=[
    condition(call,m,{MacCall:"@mac"})+print(m,`{
    let @mac=k.mac;
    return @mac.args.delim===Delimiter.Brace?Some(@mac):None;
}`),
    condition(ref,r,{Ptr:"@inner,_",Ref:"_,@inner,_",PinnedRef:"_,@inner,_"})+"{\n    @ty=k.inner_ty;\n}",
    condition(binder,b,{UnsafeBinder:"@binder"})+print(b,"{\n    "+local(b,"binder","binder")+"@ty=@binder.inner_ty;\n}"),
    condition(ptr,f,{FnPtr:"@fn_ty"})+`{
    let {output}=k.fn_ty.decl;
    if(is(output,ast.FnRetTy.Default(_)))return None;
    if(is(output,ast.FnRetTy.Ty(_)))@ty=output.ret;
}`,
    condition(path,p,{Path:"_,@p"})+print(p,`{
    let @next=@path(k.path);
    if(!@next)return None;
    @ty=@next;
}`),
    condition(trait,q,{TraitObject:"@bounds,_",ImplTrait:"_,@bounds"})+print(q,`{
    ${local(q,"bounds")}let @bound=@bounds.at(-1);
    if(@bound&&is(@bound,ast.GenericBound.Trait(_))){
        let @next=@path(@bound.trait_ref.path);
        if(!@next)return None;
        @ty=@next;
    }
    if(!@bound||is(@bound,ast.GenericBound.Outlives(_),ast.GenericBound.Use(_))){
        return None;
    }
}`),
    condition(none)+"return None;",
  ];
  finish();
  return print(a,`function @type(@ty:ast.Ty):Option<ast.MacCall>{
    for(;;){
        let k=@ty.kind;
${indent(indent(code.join("\n")))}
    }
}`);
}

export function classifyEdges(t:Row,get:()=>RecordIndex){
  if(!["ExprKind","MatchKind","GenericBound","GenericArgs","TrailingBrace"].every(token=>t.includes(token)))return;
  const m=sections(t);
  read(m.imports,"use crate::ast::ExprKind::*;use crate::ast::{self,MatchKind};use crate::token::Delimiter;");
  need(m.items.length===7,"expression classification items");
  const [complete,semi,l,brace,e,ty,path]=m.items.map(x=>x.body);
  const a=read(complete,"pub fn @complete(@arg:&ast::Expr)->bool{matches!(@arg.kind,@@@cases)}");
  const b=read(semi,`pub fn @semi(@arg:&ast::Expr)->bool{
    match &@arg.kind{MacCall(@mac)=>@mac.args.delim!=Delimiter::Brace,_=>!@complete(@arg),}}`,{complete:a.complete});
  const c=read(l,"pub fn @leading(mut @expr:&ast::Expr)->bool{loop{match &@expr.kind @@head}}");
  read(brace,"pub enum TrailingBrace<'a>{MacCall(&'a ast::MacCall),Expr(&'a ast::Expr),}");
  const p=read(path,`fn @path(@p:&ast::Path)->Option<&ast::Ty>{
    let @last=@p.segments.last()?;
    let @args=@last.args.as_ref()?;
    match &**@args{
      ast::GenericArgs::Parenthesized(@args)=>match &@args.output{
        ast::FnRetTy::Default(_)=>None,ast::FnRetTy::Ty(@ret)=>Some(@ret),},
      ast::GenericArgs::AngleBracketed(_)|ast::GenericArgs::ParenthesizedElided(_)=>None,}}`);
  const d=read(ty,"fn @type(mut @ty:&ast::Ty)->Option<&ast::MacCall>{loop{match &@ty.kind @@body}}",{path:p.path});
  const r=read(e,"pub fn @trailing(mut @expr:&ast::Expr)->Option<TrailingBrace<'_>>{loop{match &@expr.kind @@tail}}",{type:d.type});
  distinct([a.complete[0],b.semi[0],c.leading[0],r.trailing[0],d.type[0],p.path[0],"E","is","match","Some","None","map","TrailingBrace"]);
  const ctx=get(),tables=caseTypes(ctx);
  const tags=parts(a.cases,"|").map(pattern=>{
    const name=(bind(pattern,"@name(..)")??read(pattern,"@name{..}")).name[0];
    need(tables.get("ExprKind")!.get(name)?.tuple,"expression pattern "+name);
    return name;
  });
  distinct(tags);
  const out=[
    print(a,`export function @complete(@arg:ast.Expr):bool{
    return is(@arg.kind,${tags.map(name=>"E."+name+"(_)").join(",")})
}`),
    print(b,`export function @semi(@arg:ast.Expr):bool{
    return match(@arg.kind,{MacCall:@mac=>@mac.args.delim!==Delimiter.Brace,_:()=>!@complete(@arg)})
}`),
    leading(tables,c),
    "export type TrailingBrace={MacCall:ast.MacCall}|{Expr:ast.Expr}",
    trailing(tables,r),
    types(tables,d),
    print(p,`function @path(@p:ast.Path):Option<ast.Ty>{
    let @last=@p.segments.last();
    let @args=@last?.args;
    if(!@args)return None;
    if(is(@args,ast.GenericArgs.Parenthesized(_))){
        if(is(@args.output,ast.FnRetTy.Default(_))) return None;
        if(is(@args.output,ast.FnRetTy.Ty(_)))return @args.output.ret;
    }
    if(is(@args,ast.GenericArgs.AngleBracketed(_),ast.GenericArgs.ParenthesizedElided(_)))return None;
    return None
}`),
  ];
  return [...m.header,'import {ast,is,MatchKind,Delimiter,ExprKind as E,_,map,Option,Some,None,bool,TrailingBrace,match} from "'+
    ctx.relative(ctx.scope,"cases")+'";',...out.flatMap((code,i)=>[...m.items[i].docs,...m.items[i].comments,code]),...m.footer,""].join("\n");
}
