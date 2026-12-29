// Borrow the parser's typed edge view. The caller supplies the original
// expression's precedence operation. Yield and Match have different payloads.
import {posix} from "node:path";
import {bind,inside,print,read} from "./choice-head";
import {definition,distinct,sections} from "./expansion-bridge";
import {item,parts} from "./fragment";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {operation} from "./query-contract";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

function relative(s:RecordScope,t:RecordScope,key=""){
  const p=posix.relative(posix.dirname(s.file),t.file.replace(/\.rs$/,""))+key;
  return p.startsWith(".")?p:"./"+p;
}
function expressionViews(ctx:RecordIndex){
  const s=ctx.scope;
  const ast=definition(s,"Expr","struct","rustc_ast::ast");
  for(const k of ["ExprKind","YieldKind"])definition(s,k,"enum",ast.id);
  operation(s.find(["Expr"])!,ast,"","fn precedence(&self)->ExprPrecedence");
  const classify=definition(s,"classify::expr_is_complete","fn","rustc_ast::util::classify");
  definition(s,"classify::expr_requires_semi_to_be_stmt","fn",classify.id);
  const parser=definition(s,"ExprPrecedence","enum","rustc_ast::util::parser");
  for(const k of ["needs_par_as_let_scrutinee","contains_exterior_struct_lit"])definition(s,"parser::"+k,"fn",parser.id);
  const token=definition(classify,"Delimiter","enum","rustc_ast::token");
  const full=ctx.load(parser);
  need(full&&["enum ExprPrecedence {","function needs_par_as_let_scrutinee(","function contains_exterior_struct_lit("]
    .every(key=>full.includes("export "+key)),"missing translated expression operators");
  const path=ctx.link(parser);
  const variants=parts(item(ast.source().tokens,"enum","ExprKind").body);
  for(const pattern of ["MacCall(Box<MacCall>)","Yield(YieldKind)","Range(Option<Box<Expr>>,Option<Box<Expr>>,RangeLimits)"]){
    need(variants.some(row=>bind(row,pattern)),"expression payload "+pattern);
  }
  signature(ast,"pub enum YieldKind{Prefix(Option<Box<Expr>>),Postfix(Box<Expr>),}");
  signature(ast,"pub struct MacCall{pub path:Path,pub args:Box<DelimArgs>,}");
  signature(ast,"pub struct DelimArgs{pub dspan:DelimSpan,pub delim:Delimiter,");
  const base=relative(classify,ast,".edges"),tok=relative(classify,token,".partial"),ops=relative(classify,parser);
  ctx.provide(classify,"api",`import {ExprKind, type Expr as Base} from "${base}";
import {Delimiter} from "${tok}";
import {ExprPrecedence} from "${ops}";
export {Delimiter,ExprKind,ExprPrecedence};
export type bool=boolean;
${variantTags(ast,"YieldKind")}
type Macro={readonly args:{readonly delim:Delimiter.Parenthesis|Delimiter.Brace|Delimiter.Bracket}};
export namespace ast {
    export interface Expr extends Base {
        readonly kind:Base["kind"]&(
            | {readonly tag:ExprKind.MacCall;readonly mac_call:Macro}
            | {readonly tag:ExprKind.Yield;readonly yield_kind:YieldKind}
            | {readonly tag:ExprKind.Range;readonly start:Base|null}
            | {readonly tag:Exclude<ExprKind,ExprKind.MacCall|ExprKind.Yield|ExprKind.Range>}
        );
        precedence():ExprPrecedence;
    }
}
const tags=new Map<string,number>();
for(const [key,value] of Object.entries(ExprKind))if(typeof value==="number")tags.set(key,value);
export function matches(kind:ast.Expr["kind"],...patterns:(keyof typeof ExprKind)[]){
    for(const pattern of patterns)if(tags.get(pattern)===kind.tag)return true;
    return false;
}
export function match<R>(kind:ast.Expr["kind"],arms:{MacCall:(mac_call:Macro)=>R;_:()=>R}){
    return kind.tag===ExprKind.MacCall?arms.MacCall(kind.mac_call):arms._();
}
`);
  const {imports,items}=sections(classify.source().tokens);
  read(imports,"use crate::ast::ExprKind::*;use crate::ast::{self,MatchKind};use crate::token::Delimiter;");
  const a=read(items[0].body,"pub fn expr_is_complete(@arg:&ast::Expr)->bool{matches!(@arg.kind,@@@arms)}");
  const tags=parts(a.arms,"|").map(v=>{
    const name=(bind(v,"@name(..)")??read(v,"@name{..}")).name[0];
    need(variants.some(p=>p[0]===name&&(v[1]==="{"||p[1]===v[1])),"unknown expression "+name);
    return name;
  });
  distinct(tags);
  const b=read(items[1].body,`pub fn expr_requires_semi_to_be_stmt(@arg:&ast::Expr)->bool{
    match &@arg.kind{MacCall(@mac)=>@mac.args.delim!=Delimiter::Brace,_=>!expr_is_complete(@arg),}}`);
  const source=[...imports,...items[0].body,...items[1].body].join(" ");
  const ts=['import {ast,match,bool,matches,Delimiter} from "'+relative(classify,classify,".api")+'"',
    print(a,'export const expr_is_complete=(@arg:ast.Expr):bool=>matches(@arg.kind,'+tags.map(k=>JSON.stringify(k)).join(",")+')'),
    print(b,'export const expr_requires_semi_to_be_stmt=(@arg:ast.Expr):bool=>match(@arg.kind,{MacCall:(@mac)=>@mac.args.delim!==Delimiter.Brace,_:()=>!expr_is_complete(@arg)})'),""].join("\n");
  checkSimilarity(classify.id+"::statement",source,ts);
  ctx.provide(classify,"statement",ts);
  const cl=ctx.relative(classify,"api");
  ctx.provide(s,"api",`import {ast,ExprKind} from "${cl}";
export {ExprKind,ExprPrecedence,YieldKind,type bool} from "${cl}";
export type Expr=ast.Expr;
export * as parser from "${path}";
export * as classify from "${ctx.relative(classify,"statement")}";
export const None=null;
export function matches(tag:ExprKind,...values:ExprKind[]){return values.includes(tag);}
`);
  const levels=parts(item(parser.source().tokens,"enum","ExprPrecedence").body);
  return {kinds:new Set(variants.map(v=>v[0])),levels:new Set(levels.map(v=>v[0]))};
}

// Struct update syntax: carry along only fields not overwritten on every
// ..self update. Reading the structural input via a JS spread would also
// enumerate arbitrary properties of objects extended by TypeScript callers.
function update(row:Row,name:string,fields:Set<string>,ops:Set<string>){
  const h=bind(row,"pub(crate) fn @method(@@@args)->Self{"+name+" @@init}")??
    bind(row,"pub(crate) fn @method()->Self{"+name+" @@init}");
  if(!h)return;
  const method=typeName(h.method[0]),args:Row=[],params=new Set<string>();
  for(const p of parts(h.args??[])){
    if(bind(p,"self")){
      need(!args.length,"receiver must come first");
      args.push("self:"+name);
    }else{
      const key=typeName(read(p,"@key:bool").key[0]);
      params.add(key);args.push(key+":bool");
    }
  }
  const assignments=parts(inside(h.init)),base=assignments.pop()!,keys:Row=[];
  const field=(k:string)=>{need(fields.has(k),"unknown expression flag "+k);return k;};
  const expr=assignments.map(entry=>{
    const k=field(entry[0]);
    keys.push(k);
    if(entry.length===1){need(params.has(k),"unbound flag");return k;}
    const value=read(entry,"@key:@@@value").value;
    const partsTS=parts(value,"||").map(arg=>{
      if(bind(arg,"true")||bind(arg,"false"))return arg[0];
      return "self."+field(read(arg,"self.@source").source[0]);
    });
    return k+": "+partsTS.join(" || ");
  });
  distinct(keys);
  const carry=[...fields].filter(f=>!keys.includes(f));
  let start;
  if(!args.length){read(base,".."+name+"::default()");start="default_context()";}
  else{
    need(args[0]==="self:"+name,"missing receiver");
    if(bind(base,"..self"))start="flags(self)";
    else{
      const op=typeName(read(base,"..self.@op()").op[0]);
      need(ops.has(op),"unknown update method");
      start=op+"(self)";
    }
  }
  if(args.length===1)ops.add(method);
  return {method,carry:start==="flags(self)"?carry:[],
    text:"    export function "+method+"("+args.join(", ")+"):"+name+" {\n        return {..."+start+",\n            "+
      expr.join(",\n            ")+(expr.length>1?",":"")+"}\n    }"};
}
function conditions(row:Row,{kinds,levels}:ReturnType<typeof expressionViews>,fields:Set<string>,ops:Set<string>){
  const a=read(row,"pub(crate) fn @method(self,@expr:&Expr)->@@result @@body");
  const result=a.result[0],body=inside(a.body),e=typeName(a.expr[0]);
  const flag=(k:string)=>{need(fields.has(k),"context flag "+k);return k;};
  const first=bind(body,`(self.@stmt&&!classify::expr_requires_semi_to_be_stmt(@expr))
    ||(self.@arm&&classify::expr_is_complete(@expr))`,a);
  if(first&&result==="bool"){
    flag(first.stmt[0]);flag(first.arm[0]);
    return print(first,`return (self.@stmt && !classify.expr_requires_semi_to_be_stmt(@expr))
            || (self.@arm && classify.expr_is_complete(@expr))`);
  }
  const second=bind(body,`self.@lit&&parser::contains_exterior_struct_lit(@expr)
    ||parser::needs_par_as_let_scrutinee(self.@op(@expr))`,a);
  if(second&&result==="bool"){
    flag(second.lit[0]);need(ops.has(second.op[0]),"precedence method");
    return print(second,`return self.@lit && parser.contains_exterior_struct_lit(@expr)
            || parser.needs_par_as_let_scrutinee(@op(self,@expr))`);
  }
  need(result==="ExprPrecedence","expected expression precedence");
  const out=["const {kind}="+e+";"];
  let t=body;
  while(t[0]==="if"){
    const end=t.indexOf("{"),head=t.slice(1,end);
    const context=bind(head,"self.@flag")??read(head,"!self.@flag");
    const tail=t.indexOf("}",end);
    const p=read(t.slice(end,tail+2),"{if let @@@pattern=@expr.kind{return ExprPrecedence::@value;}}",a);
    const plain:Row=[],guards:Row=[];
    for(const pat of parts(p.pattern,"|")){
      const k=read(pat,"ExprKind::@tag@@payload");
      need(kinds.has(k.tag[0]),"unknown expression variant");
      const tag="ExprKind."+k.tag[0];
      if(bind(k.payload,"(..)"))plain.push(tag);
      else if(bind(pat,"ExprKind::Yield(YieldKind::Prefix(..))"))guards.push("kind.tag==="+tag+"&&kind.yield_kind===YieldKind.Prefix");
      else{read(pat,"ExprKind::Range(None,..)");guards.push("kind.tag==="+tag+"&&kind.start===None");}
    }
    need(plain.length>0&&levels.has(p.value[0]),"missing variant or precedence level");
    out.push("if("+(head[0]==="!"?"!":"")+"self."+flag(context.flag[0])+"){",
      "    if(matches(kind.tag,"+plain.join(",")+")"+guards.map(x=>"\n                ||"+x).join("")+"){",
      "        return ExprPrecedence."+typeName(p.value[0])+";","    }","}");
    t=t.slice(tail+2);
  }
  read(t,"@expr.precedence()",a);
  out.push("return "+e+".precedence();");
  return out.join("\n        ");
}

export function expressionContext(tokens:Row,get:()=>RecordIndex){
  if(!["expr_requires_semi_to_be_stmt","YieldKind","ExprPrecedence","contains_exterior_struct_lit"].every(k=>tokens.includes(k)))return;
  const {items,imports,header,footer}=sections(tokens);
  if(!bind(imports,`use rustc_ast::util::classify;use rustc_ast::util::parser::{self,ExprPrecedence};
    use rustc_ast::{Expr,ExprKind,YieldKind};`))return;
  need(items.length===2,"expression context items");
  const a=read(items[0].body,"#[derive(Copy,Clone,Debug,Default)] pub(crate) struct @name @@fields");
  const impl=read(items[1].body,"impl @name @@body",a),name=typeName(a.name[0]);
  const fields=parts(inside(a.fields)).map(row=>typeName(read(row,"@k:bool").k[0]));
  distinct(fields);
  const ctx=get(),kinds=expressionViews(ctx),members=sections(inside(impl.body));
  // Keep Rust docs beside the member they describe, including multi-line
  // examples. Match spans against tokens before folding struct updates.
  let at=imports.length;
  const comments=new Map<number,Row>();
  let n=0;
  for(const token of tokens){
    if(token.startsWith("//"))comments.set(n,[...comments.get(n)??[],token]);
    else n++;
  }
  function notes(length:number){
    const lines:Row=[];
    for(let i=0;i<length;i++)for(const line of comments.get(at++)??[])lines.push("    "+line);
    return lines;
  }
  at+=items[0].body.length-a.fields.length+1;
  const decl=fields.flatMap(f=>[...notes(4),"    "+f+":bool;"]);
  at=imports.length+items[0].body.length+items[1].body.length-impl.body.length+1;
  need(!members.imports.length,"unexpected impl imports");
  const methods=members.items.map(it=>read(it.body,"pub(crate) fn @method @@args -> @result @@block"));
  const ops=new Set(methods.filter(h=>h.result[0]==="ExprPrecedence").map(h=>h.method[0]));
  const flags=new Set<string>(),set=new Set(fields),updates=new Set<string>();
  const body=methods.flatMap((h,i)=>{
    const row=members.items[i].body,u=update(row,name,set,updates);
    const docs=notes(row.length);
    if(u){for(const key of u.carry)flags.add(key);return [...docs,u.text];}
    const {expr}=read(h.args,"(self,@expr:&Expr)");
    return [...docs,"    export function "+typeName(h.method[0])+"(self:"+name+", "+typeName(expr[0])+":Expr):"+
      h.result[0]+" {\n        "+conditions(row,kinds,set,ops)+"\n    }"];
  });
  distinct([name,"default_context","flags",...methods.map(h=>h.method[0])]);
  const carry=fields.filter(k=>flags.has(k)).join(",");
  return [...header,'import {classify,parser,ExprPrecedence,Expr,ExprKind,YieldKind,bool,matches,None} from "'+ctx.relative(ctx.scope,"api")+'";',
    ...items[0].docs,"export interface "+name+" {",...decl,"}",
    ...items[1].docs,"export namespace "+name+" {",
    "    export function default_context():"+name+"{return {"+fields.map(k=>k+":false").join(",")+"}}",
    "    function flags(self:"+name+"){const {"+carry+"}=self;return {"+carry+"}}",
    ...body,...notes(1),"}",...footer,""].join("\n");
}
