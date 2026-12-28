// Trait dictionaries for borrowed and owned diagnostic arguments. Preserve
// the implementation order, including the two repetition macros. Each
// method is compiled only after checking its original receiver and payload.
import {argumentFormats} from "./argument-formats";
import {distinct,sections} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {localModule} from "./scalar-cursor";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

type Item=ReturnType<typeof sections>["items"][number];
function emit(item:Item,text:string){
  return [...item.docs,...item.comments,text].join("\n");
}

function wrapper(items:Item[],a:Capture){
  const [decl,convert,dyn,generic,borrow]=items;
  requireShape(decl.body,"pub struct @name<'@life>(pub &'@life dyn fmt::Display);",a);
  requireShape(convert.body,`impl IntoDiagArg for @name<'_>{
    fn full_string(self)->DiagArgValue{self.0.to_string().full_string()}
  }`,a);
  const dynamic={...a},param={...a};
  requireShape(dyn.body,`impl<'@l>From<&'@l dyn fmt::Display>for @name<'@l>{
    fn from(@value:&'@l dyn fmt::Display)->Self{@name(@value)}
  }`,dynamic);
  requireShape(generic.body,`impl<'@l,@T:fmt::Display>From<&'@l @T>for @name<'@l>{
    fn from(@value:&'@l @T)->Self{@name(@value)}
  }`,param);
  requireShape(borrow.body,`impl<'@b,@E:Clone+IntoDiagArg>IntoDiagArg for &'@b @E{
    fn into_diag_arg(self,@path:&mut Option<std::path::PathBuf>)->DiagArgValue{self.clone().into_diag_arg(@path)}
    fn full_string(self)->DiagArgValue{self.clone().full_string()}
  }`,a);
  distinct([param.T,param.value,a.name,"fmt"]);
  need(dynamic.value!==a.name&&a.path!=="self","diagnostic shadowing");
  typeName(a.E);
  return [
    emit(decl,substitute(`export interface @name<$@life = unknown> {
    readonly inner: fmt.Display;
    full_string(): DiagArgValue;
}`,a)),
    emit(convert,substitute(`export function @name(inner: fmt.Display): @name {
    return {
        inner,
        full_string(): DiagArgValue {
            return owned(inner.to_string())
        }
    }
}`,a)),
    emit(dyn,substitute(`export function From_Display_for_@name(@value: fmt.Display): @name {
    return @name(@value)
}`,dynamic)),
    emit(generic,substitute(`export function From_${param.T}_for_@name<@T extends fmt.Display>(@value: @T): @name {
    return @name(@value)
}`,param)),
    emit(borrow,substitute(`impl.IntoDiagArg_for_ref = {
    into_diag_arg(self, @path: Option<std.path.PathBuf>): DiagArgValue {
        return self.clone().into_diag_arg(@path)
    },
    full_string(self): DiagArgValue {
        return self.clone().full_string()
    }
}`,a))
  ];
}

function repetition(item:Item,a:Capture,display:boolean){
  const b:Capture={};
  const body=display?"self.to_string().full_string()":`#[allow(irrefutable_let_patterns)]
    if let Ok(@n)=TryInto::<i32>::try_into(self){$crate::DiagArgValue::Number(@n)}
    else{self.to_string().full_string()}`;
  requireShape(item.body,`${display?"#[macro_export]":""}macro_rules! @rule{
    ($($@key:ty),+$(,)?)=>{
      $(impl $crate::IntoDiagArg for $@key{fn full_string(self)->$crate::DiagArgValue{${body}}})+
    }
  }`,b);
  const name=typeName(b.rule);
  a[display?"display":"number"]=name;
  if(display)return emit(item,`// #[macro_export]
export function ${name}<T extends fmt.Display | Edition>() {
    return function full_string(self: T): DiagArgValue {
        return owned(to_string(self))
    }
}`);
  distinct([b.n,"self","TryInto","DiagArgValue","owned"]);
  return emit(item,substitute(`function @rule<T extends bigint>() {
    return function full_string(self: T): DiagArgValue {
        let @n = TryInto.i32.try_into(self)
        if (@n.ok) {
            return DiagArgValue.Number(@n.value)
        } else {
            return owned(self.toString())
        }
    }
}`,b));
}

function invoke(item:Item,scope:RecordScope,a:Capture,display:boolean){
  const c=new MethodSyntax(item.body);
  c.need(display?a.display:a.number,"!");
  const types=parts(c.group("(")).map(t=>t.join(""));
  c.need(";");c.done();
  need(types.length&&new Set(types).size===types.length,"unique diagnostic types");
  if(display){
    const set=["std::io::Error","Box<dynstd::error::Error>","std::num::NonZero<u32>","Edition",
      "rustc_span::Ident","rustc_span::MacroRulesNormalizedIdent","ParseIntError","ExitStatus"];
    need(types.length===set.length&&types.every(t=>set.includes(t)),"display receiver");
    const names=types.map(t=>t.replace("Box<dyn","Box<").replaceAll("::","."));
    return emit(item,`export const using_display = ${a.display}<
    ${names.join(" | ")}
>()`);
  }
  for(const type of types)need(/^[iu](8|16|32|64|128|size)$/.test(type)&&scope.primitive(type),"integer "+type);
  need(types.includes("usize")&&types.includes("u32")&&types.includes("i32"),"diagnostic integer widths");
  a.widths=types.join(",");
  return emit(item,"export const for_number = "+a.number+"<"+types.join(" | ")+">()");
}

// Each row maps one concrete IntoDiagArg receiver to the standard-library
// steps its body can perform. Method signatures and success payloads are
// checked before assigning the dictionary entry.
type Rule={receiver:string,type:string,key:string,rust:string,code:string};
function cases():Rule[]{
  const rules:Rule[]=[];
  function push(receiver:string,type:string,key:string,rust:string,code:string){
    rules.push({receiver,type,key,rust,code});
  }
  push("bool","bool","bool",`if self{DiagArgValue::Str(Cow::Borrowed("true"))}
    else{DiagArgValue::Str(Cow::Borrowed("false"))}`,`    if (self) {
        return DiagArgValue.Str(Cow.Borrowed("true"))
    } else {
        return DiagArgValue.Str(Cow.Borrowed("false"))
    }`);
  push("char","char","char",'DiagArgValue::Str(Cow::Owned(format!("{self:?}")))',
    '    return DiagArgValue.Str(Cow.Owned(format("{self:?}", self)))');
  push("Vec<char>","Vec<char>","Vec_char",`DiagArgValue::StrListSepByAnd(
    self.into_iter().map(|@c|Cow::Owned(format!(@literal))).collect(),
  )`,`    return DiagArgValue.StrListSepByAnd(
        self.map(@c => Cow.Owned(format("{@c:?}", @c)))
    )`);
  push("rustc_span::Symbol","rustc_span.Symbol","rustc_span_Symbol",
    "self.to_ident_string().full_string()","    return owned(self.to_ident_string())");
  push("&'@l str","str","str","self.to_string().full_string()","    return owned(self.toString())");
  push("String","String","String","DiagArgValue::Str(Cow::Owned(self))","    return DiagArgValue.Str(Cow.Owned(self))");
  push("Cow<'@l,str>","Cow<str>","Cow","DiagArgValue::Str(Cow::Owned(self.into_owned()))",
    "    return DiagArgValue.Str(Cow.Owned(Cow.into_owned(self)))");
  for(const path of ["Path","PathBuf"])
    push(path==="Path"?"&'@l Path":path,path,path,"DiagArgValue::Str(Cow::Owned(self.display().to_string()))",
      "    return DiagArgValue.Str(Cow.Owned(self.display().to_string()))");
  for(const [path,type] of [["std::ffi::CString","ffi.CString"],["rustc_data_structures::small_c_str::SmallCStr","SmallCStr"]])
    push(path,type,path.replaceAll("::","_"),"DiagArgValue::Str(Cow::Owned(self.to_string_lossy().into_owned()))",
      "    return DiagArgValue.Str(Cow.Owned(self.as_c_str().to_string_lossy()))");
  push("Backtrace","Backtrace","Backtrace","DiagArgValue::Str(Cow::from(self.to_string()))",
    "    return DiagArgValue.Str(Cow.from(self.to_string()))");
  return rules;
}

function conversion(item:Item,rules:Rule[],decls:Row){
  const row=item.body,open=row.indexOf("{");
  const a:Capture={};
  const index=rules.findIndex(r=>shape(row.slice(0,open),
    "impl"+(r.receiver.includes("@l")?"<'@l>":"")+" IntoDiagArg for "+r.receiver,a));
  need(index>=0,"unsupported or duplicate argument receiver");
  const {key,rust,code,type}=rules.splice(index,1)[0];
  const literal=row.find(t=>t.startsWith('"'));
  requireShape(row.slice(open),"{fn full_string(self)->DiagArgValue{"+rust.replace("@literal",literal??"")+"}}",a);
  if(key==="Vec_char")need(literal===JSON.stringify("{"+a.c+":?}"),"captured debug argument");
  const slot="IntoDiagArg_for_"+key;
  decls.push("    declare "+slot+":IntoDiagArg<"+type+'>["full_string"];');
  return emit(item,["impl."+slot+" = function full_string(self): DiagArgValue {",substitute(code,a),"}"].join("\n"));
}

export function diagnosticArguments(tokens:Row,get?:()=>RecordIndex){
  if(!get||!["IntoDiagArg","StrListSepByAnd","macro_rules","try_into","fmt","to_string_lossy"].every(t=>tokens.includes(t)))return;
  const {items,header,imports,footer}=sections(tokens);
  if(!shape(imports,`use std::backtrace::Backtrace;use std::borrow::Cow;use std::fmt;use std::num::ParseIntError;
    use std::path::{Path,PathBuf};use std::process::ExitStatus;use rustc_span::edition::Edition;
    use crate::{DiagArgValue,IntoDiagArg};`))return;
  const rules=cases(),declarations:Row=[];
  need(items.length===9+rules.length,"diagnostic argument declarations");
  const ctx=get(),scope=ctx.scope,a:Capture={};
  const code=[...wrapper(items.slice(0,5),a),
    repetition(items[5],a,true),repetition(items[6],a,false),
    invoke(items[7],scope,a,true),invoke(items[8],scope,a,false),
    ...items.slice(9).map(item=>conversion(item,rules,declarations))];
  distinct([a.name,a.number,a.display,"impl","owned","using_display","for_number","DiagArgValue","IntoDiagArg","fmt","Box"]);
  const api=argumentFormats(ctx,declarations);
  ctx.provide(scope,"api",api);
  return [...header,
    'import { Backtrace, Cow, fmt, ParseIntError, Path, PathBuf, ExitStatus, Edition, DiagArgValue, IntoDiagArg, '+
    'impl, Option, std, rustc_span, Box, format, to_string, TryInto, '+a.widths+', full_string as owned } from '+
    JSON.stringify(localModule(scope,"api")),"",...code,"export { impl }",...footer,""].join("\n");
}
