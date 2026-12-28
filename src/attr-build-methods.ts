// Table-driven builder methods. Read the actual enum and symbol patterns,
// preserve declaration order, and append side effects to the shared params.
import {BuilderBlock,symbol,type BuilderState} from "./attr-build-calls";
import {includes} from "./clock-inputs";
import {definition,distinct} from "./expansion-bridge";
import {matchArms,parts} from "./fragment";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

export function methodTable(s:RecordScope,ast:RecordScope,owner:RecordScope){
  const vector=s.find(["ThinVec"]),pkg=vector?.owner.packageTokens?.()??[];
  need(vector?.owner===s.macro(["thin_vec"])?.owner&&vector?.name==="ThinVec"&&
    includes(pkg,"pub const fn new()->ThinVec<T>")&&includes(pkg,"pub fn insert(&mut self,idx:usize,elem:T)"),"vector creation and insert");
  for(const key of ["Param","Expr","Ty"])definition(s,key,"struct",ast.id);
  definition(s,"Symbol","struct","rustc_span::symbol");
  definition(s,"Mutability","enum","rustc_ast_ir");
  definition(s,"ALLOCATOR_METHODS","static",owner.id);
  definition(s,"AllocatorTy","enum",owner.id);
  for(const k of ["AllocatorMethod","AllocatorMethodInput"])definition(s,k,"struct",owner.id);
  signature(owner,"pub struct AllocatorMethodInput{pub name:&'static str,pub ty:AllocatorTy,}");
  signature(owner,"pub struct AllocatorMethod{pub name:Symbol,pub special:Option<SpecialAllocatorMethod>,pub inputs:&'static[AllocatorMethodInput],pub output:AllocatorTy,}");
  signature(owner,"pub static ALLOCATOR_METHODS:&[AllocatorMethod]=");
  signature(ast,"pub struct StaticItem{pub ident:Ident,pub ty:Box<Ty>,");
  signature(ast,"Static(Box<StaticItem>),");
  signature(ast,"pub attrs:AttrVec,");
  signature(ast.parent?.()?.child("attr"),"pub fn has_name(&self,name:Symbol)->bool{self.name().map(|x|x==name).unwrap_or(false)}");
  for(const id of ["panic","unreachable"])need(s.prelude(id)&&!s.macro([id]),"builder panic");
}
function panic(row:Row){
  const call=row[0],msg=stringToken(row[3]??"");
  need(row.length===5&&(call==="panic"||call==="unreachable")&&row[1]==="!"&&row[2]==="("&&row[4]===")"&&
    msg!==undefined&&!/[{}]/.test(msg),"literal panic");
  return "return "+call+"("+JSON.stringify(msg)+");";
}
function labels(state:BuilderState,pattern:Row,seen:Set<string>){
  const values=parts(pattern,"|").map(p=>{
    const a:Capture={};requireShape(p,"AllocatorTy::@key",a);
    const v=state.scope.variant(["AllocatorTy",a.key]);
    need(v?.name==="AllocatorTy"&&v.variant===a.key&&!seen.has(a.key),"unique table pattern");
    seen.add(a.key);
    return "case AllocatorTy."+a.key+":";
  });
  return values.join(" ");
}
function exhaustive(state:BuilderState,seen:Set<string>){
  const d=state.scope.find(["AllocatorTy"])?.owner.source().items.get("AllocatorTy");
  need(d&&parts(d.row.slice(d.start+3,-1)).every(r=>r.length===1&&seen.has(r[0])),"unhandled table type");
}
function select(row:Row,block:BuilderBlock,method:string){
  const c=new MethodSyntax(row),seen=new Set<string>(),branch:Row=[];
  c.need("let");
  const id=typeName(c.take());
  c.need("=","match",method,".");const field=c.take(),name=field==="name";
  need(name||field==="output","method match field");
  const arms=matchArms(c.group("{"));c.done();
  const target=block.bind(id,name?"Symbol":"Ty");
  for(const arm of arms){
    const p:Capture={};
    if(name&&shape(arm.pattern,"_")){
      need(arm===arms.at(-1),"trailing default");
      branch.push("default: "+panic(arm.value));
    }else if(name){
      requireShape(arm.pattern,"sym::@key",p);
      const text=symbol(block.state,p.key);
      need(!seen.has(text),"duplicate symbol");seen.add(text);
      branch.push("case sym."+p.key+": "+target+" = "+block.arg(arm.value,"Symbol")+"; break;");
    }else{
      const head=labels(block.state,arm.pattern,seen);
      const body=arm.value[0]==="{"&&arm.value.at(-1)==="}"?panic(arm.value.slice(1,-1)):target+" = "+block.arg(arm.value,"Ty")+"; break;";
      branch.push(head+" "+body);
    }
  }
  if(name)need(arms.length&&shape(arms.at(-1)!.pattern,"_"),"missing name fallback");
  else exhaustive(block.state,seen);
  return "let "+target+": "+(name?"Symbol":"Ty")+";\nswitch ("+method+"."+field+") {\n"+indent(branch.join("\n"))+"\n}";
}

function inputMethod(row:Row,block:BuilderBlock,arg:string,params:string){
  const c=new MethodSyntax(row),seen=new Set<string>(),cases:Row=[];
  c.need("match",arg,".","ty");
  for(const arm of matchArms(c.group("{"))){
    const head=labels(block.state,arm.pattern,seen),body=new MethodSyntax(arm.value);
    const rows=parts(body.group("{"),";"),last=rows.pop();body.done();
    need(last,"method argument return");
    const inner=block.child();
    const lines=rows.map(r=>{
      if(r[0]==="let")return inner.letBinding(r);
      const m=new MethodSyntax(r);m.need(params,".","push");
      const param=inner.arg(m.group("("),"Param");m.done();
      return params+".push("+param+");";
    });
    lines.push(last[0]==="panic"?panic(last):"return "+inner.arg(last,"Expr")+";");
    cases.push(head+" {\n"+indent(lines.join("\n"))+"\n}");
  }
  c.done();exhaustive(block.state,seen);
  return "switch ("+arg+".ty) {\n"+indent(cases.join("\n"))+"\n}";
}
function invokeMethod(row:Row,block:BuilderBlock,args:string){
  const rows=parts(row,";"),last=rows.pop();need(last,"method invocation tail");
  const lines=rows.map(r=>{
    if(r[0]==="let")return block.letBinding(r);
    const c=new MethodSyntax(r);c.need(args,".","insert","(","0",",");
    const receiver=block.arg([c.take()],"Expr");
    c.need(")");c.done();
    return args+".unshift("+receiver+");";
  });
  return [...lines,"return "+block.arg(last,"Expr")+";"].join("\n");
}
function buildMethod(row:Row,block:BuilderBlock,cx:string,span:string,method:string,argMethod:string){
  const rows=parts(row,";"),first=rows.shift(),map=rows.shift(),last=rows.pop(),a:Capture={cx,span,method,argMethod};
  need(first&&map&&last,"method body");
  requireShape(first,"let mut @params=ThinVec::new()",a);
  requireShape(map,"let @args=@method.inputs.iter().map(|@input|@argMethod(@cx,@span,@input,&mut @params)).collect()",a);
  distinct([...block.locals.keys(),a.input,a.params,a.args,a.argMethod]);
  block.bind(a.params,"Param[]");block.bind(a.args,"Expr[]");
  // Array.from(iterable, fn) maps the immutable method table in one pass.
  // Nested .map on frozen inputs loses the callback origin in Native AOT.
  const lines=[substitute("let @params = ThinVec.new<Param>();",a),
    substitute("let @args = Array.from(@method.inputs, @input => @argMethod(@cx, @span, @input, @params));",a)];
  for(const r of rows)lines.push(r[3]==="match"?select(r,block,method):block.letBinding(r));
  return [...lines,"return "+block.arg(last,"Stmt")+";"].join("\n");
}

const signatures=[
  ["@cx:&ExtCtxt<'_>,@span:Span,@site:Span,@global:Ident,@method:&AllocatorMethod,","Stmt","Span","Span","Ident","AllocatorMethod"],
  ["@cx:&ExtCtxt<'_>,@site:Span,@global:Ident,@method:Symbol,mut @args:ThinVec<Box<Expr>>,","Box<Expr>","Span","Ident","Symbol","Expr[]"],
  ["@cx:&ExtCtxt<'_>,@span:Span,@input:&AllocatorMethodInput,@params:&mut ThinVec<Param>,","Box<Expr>","Span","AllocatorMethodInput","Param[]"],
  ["@cx:&ExtCtxt<'_>,@span:Span","Box<Ty>","Span"]
];
export function buildTableMethods(state:BuilderState,rows:Row[],make:string){
  const seen=new Set<number>();
  const methods=rows.map(row=>{
    const c=new MethodSyntax(row),a:Capture={},block=new BuilderBlock(state);
    c.need("fn");const name=typeName(c.take());
    const params=c.group("("),i=signatures.findIndex(([pattern])=>shape(params,pattern));
    need(i!==-1&&!seen.has(i),"method signature");
    seen.add(i);
    const [form,result,...args]=signatures[i];
    requireShape(params,form,a);
    const output=result.replace(/^Box<(\w+)>$/,"$1");
    const header=c.rest(),at=header.indexOf("{");
    requireShape(header.slice(0,at),"->"+result,a);
    const tail=new MethodSyntax(header.slice(at)),body=tail.group("{");tail.done();
    const types=["ExtCtxt",...args],ids=Object.values(a);
    distinct(ids);
    const names=ids.map((id,j)=>block.bind(id,types[j])+": "+types[j]);
    need(!state.calls.has(name)&&!state.reserved.has(name),"duplicate builder method");
    state.calls.set(name,(expr,b)=>b.invoke(name,expr,types,output));
    return {i,a,name,block,body,head:"function "+name+"("+names.join(", ")+"): "+output+" {"};
  });
  const argument=methods.find(m=>m.i===2);
  need(argument&&methods.find(m=>m.i===0)?.name===make,"table entry");
  return methods.map(({a,head,body,block,i})=>{
    const code=i===0?buildMethod(body,block,a.cx,a.span,a.method,argument.name):
      i===1?invokeMethod(body,block,a.args):
      i===2?inputMethod(body,block,a.input,a.params):
      block.block(body,"Ty").replace(/^    /gm,"");
    return [head,indent(code),"}"].join("\n");
  });
}
