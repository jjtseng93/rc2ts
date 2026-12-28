import {includes} from "./clock-inputs";
// The host side implements the external Fluent API. The compiler's
// registration callback remains an ordinary translated Rust function.
import {print,read} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

function registry(s:RecordScope,path:string,kind:string,crate:string){
  const parts=path.split("::"),b=s.find(parts);
  need(b?.owner.registry===crate&&b.kind===kind&&b.name===parts.at(-1),"unresolved Fluent input "+path);
  return b.owner;
}
const ver="fluent-bundle-0.16.0";
export function fluentInputs(ctx:RecordIndex){
  const s=ctx.scope;
  const owner=definition(s,"register_functions","fn","rustc_error_messages");
  for(const name of ["DiagArgMap","DiagArgName","DiagArg"])definition(s,name,"type",owner.id);
  definition(s,"DiagMessage","enum",owner.id);
  definition(s,"IntoDiagArg","trait",owner.id);
  definition(s,"Style","enum","rustc_errors");
  need(s.find(["Cow"])?.owner.id==="alloc::borrow","borrow::Cow");
  const root=registry(s,"fluent_bundle","mod",ver);
  const args=registry(s,"FluentArgs","struct",ver);
  const resource=registry(s,"FluentResource","struct",ver);
  registry(s,"langid","fn","unic-langid-macros-impl-0.9.6");
  need(registry(s,"fluent_bundle::FluentBundle","type",ver)===root&&
    registry(owner,"fluent_bundle","mod",ver)===root,"shared FluentBundle");
  registry(owner,"FluentValue","enum",ver);
  for(const name of ["debug","trace"]){
    const m=s.macro([name]);
    need(m?.name===name&&m.owner.registry==="tracing-0.1.44","tracing macro "+name);
  }
  need(includes(args.packageTokens?.()??[],"pub fn with_capacity(capacity:usize)->Self"),"Fluent args");
  need(includes(resource.packageTokens?.()??[],"pub fn try_new(source:String)->Result<Self,(Self,Vec<ParserError>)>"),"Fluent resource");
  need(includes(root.packageTokens?.()??[],"pub type FluentBundle<R> =bundle::FluentBundle<R,intl_memoizer::IntlLangMemoizer>;"),"Fluent root");
  signature(owner,"pub type DiagArgMap=FxIndexMap<DiagArgName,DiagArgValue>;");
  signature(owner,"pub type DiagArg<'iter> =(&'iter DiagArgName,&'iter DiagArgValue);");
  signature(owner,"pub type DiagArgName=Cow<'static,str>;");
  signature(owner,"pub enum DiagMessage{Str(Cow<'static,str>),Inline(Cow<'static,str>),}");
  signature(owner,"pub enum DiagArgValue{Str(Cow<'static,str>),Number(i32),StrListSepByAnd(Vec<Cow<'static,str>>),}");
  signature(owner,"DiagArgValue::Str(s)=>From::from(s),DiagArgValue::Number(n)=>From::from(n),");
  signature(owner,"pub use fluent_bundle::{self,FluentArgs,FluentError,FluentValue};");
  signature(owner,"fn into_diag_arg(self,_path:&mut Option<std::path::PathBuf>)->DiagArgValue where Self:Sized,{self.full_string()}");
  const conversion=owner.child("diagnostic_impls");
  signature(conversion,'if let Ok(n)=TryInto::<i32>::try_into(self){$crate::DiagArgValue::Number(n)}else{self.to_string().full_string()}');
  signature(conversion,'if self{DiagArgValue::Str(Cow::Borrowed("true"))}else{DiagArgValue::Str(Cow::Borrowed("false"))}');
  const reg=owner.source().items.get("register_functions");
  need(reg,"registration body");
  const a=read(reg.row,`pub fn @fn<R,M>(@target:&mut fluent_bundle::bundle::FluentBundle<R,M>){
    @target.add_function(@@key,|@params,@named|match @params {
      [FluentValue::String(@a),FluentValue::String(@b)]=>format!("{}",(@a==@b)).into(),
      _=>FluentValue::Error,
    }).expect(@@err);
  }`);
  const key=stringToken(a.key[0]),err=stringToken(a.err[0]);
  need(key&&/^[A-Z][A-Z0-9_]*$/.test(key)&&err,"Fluent function name and error");
  distinct([a.fn[0],a.target[0],a.params[0],a.named[0],a.a[0],a.b[0],"FluentValue","Object","String"]);
  const ts='import { fluent_bundle, FluentValue } from "@rc2ts/host";\n'+print(a,`export function @fn<R, M>(@target: fluent_bundle.bundle.FluentBundle<R, M>) {
    @target.add_function(%key%, (@params, @named) => {
        const [@a, @b] = @params;
        return @params.length === 2 && FluentValue.isString(@a) && FluentValue.isString(@b)
            ? String(Object.is(@a, @b)) : FluentValue.Error;
    }).expect(%err%);
}
`).replace(/%(key|err)%/g,(_,name)=>JSON.stringify(name==="key"?key:err));
  checkSimilarity(owner.id+"::"+a.fn[0],"pub use fluent_bundle::{self,FluentValue};"+reg.row.join(" "),ts);
  return {register:ctx.provide(owner,"fluent",ts),style:ctx.typeImport(s,["Style"])};
}
