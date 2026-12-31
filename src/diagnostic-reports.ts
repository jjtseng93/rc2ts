// Mixed modules can contain both derived payloads and hand-written
// dispatch. Require a checked action for every declaration and impl.
import {implementationItems} from "./associated-impl-syntax";
import {bind,inside,read} from "./choice-head";
import {implementation,members,msg,record,text} from "./diagnostic-action";
import {patternAction} from "./diagnostic-patterns";
import {ParserActions} from "./diagnostic-parser";
import {deriveBodies} from "./diagnostic-derive";
import {DiagnosticDisplays} from "./diagnostic-display";
import {diagnosticInputs} from "./diagnostic-derive-inputs";
import {DiagnosticSchema,type RecordLayout} from "./diagnostic-schema";
import {definition} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {Declaration,RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import type {Use,ResolveUse} from "./use";

const q=JSON.stringify;
function enumArms(b:RecordLayout,arms:Row,lint:boolean,lints:Set<string>){
  const names=new Set(b.payloads.map(p=>p.name)),out:Row=[];
  for(let i=0;i<arms.length;){
    const end=lint?i+5:groupEnd(arms,i+4);
    const a=read(arms.slice(i,end),lint?"@name::@variant=>@lint":"@name::@variant=>{msg!(@@message)}",{name:[b.name]});
    const id=typeName(a.variant[0]);
    need(names.delete(id),"unexpected variant "+id);
    const value=lint?typeName(a.lint[0]):msg(a.message);
    if(lint)lints.add(value);
    out.push("case "+b.name+"."+id+": return "+value+";");
    i=end;
    if(arms[i]===",")i++;
    else need(!lint||i===arms.length,"missing match separator");
  }
  need(out.length&&!names.size,"incomplete diagnostic match");
  return out;
}
const subHead="impl Subdiagnostic for @name {fn add_to_diag(self,diag:&mut Diag<'_>){";
const head="fn into_diag(self,dcx:DiagCtxtHandle<'@life>,level:Level)->Diag<'@life>{let mut diag=Diag::new(dcx,level,";
function manual(model:DiagnosticSchema,row:Row,lints:Set<string>){
  const s=model.scope,sub=bind(row,subHead+"@@@body}}");
  if(sub){
    const b=record(model,sub,"struct");
    need(!b.params.length,"unsupported generic subdiagnostic");
    const a=bind(sub.body,"diag.span_label(self.@first,@@label);diag.span_label(self.@second,format!(@@pattern,self.@value),);");
    const lines:Row=[];
    if(a){
      members(b,a,{first:"Span",second:"Span",value:"Symbol"});
      const pair=text(a.pattern).split("{}");
      need(pair.length===2&&!pair.some(x=>/[{}]/.test(x))&&s.prelude("format"),"single Display placeholder");
      lines.push("diag.span_label(self."+a.first+", "+q(text(a.label))+");",
        "diag.span_label(self."+a.second+", "+q(pair[0])+" + self."+a.value+".to_string() + "+q(pair[1])+");");
    }else{
      const x=read(sub.body,`diag.span_label(self.@field,msg!(@@label),);
        diag.multipart_suggestion(msg!(@@message),vec![
          (self.@field.shrink_to_lo(),String::from(@@prefix)),
          (self.@field.shrink_to_hi(),String::from(@@suffix)),],Applicability::@applicability,);`);
      members(b,x,{field:"Span"});
      definition(s,"Applicability","enum","rustc_lint_defs");
      need(["MachineApplicable","MaybeIncorrect","HasPlaceholders","Unspecified"].includes(x.applicability[0])&&
        s.prelude("String")&&s.prelude("vec"),"multipart suggestion inputs");
      lines.push("diag.span_label(self."+x.field+", "+msg(x.label)+");",
        "diag.multipart_suggestion("+msg(x.message)+", [",
        "    { span: self."+x.field+".shrink_to_lo(), snippet: "+q(text(x.prefix))+" },",
        "    { span: self."+x.field+".shrink_to_hi(), snippet: "+q(text(x.suffix))+" },",
        "], "+q(x.applicability[0])+");");
    }
    return {b,sub:true,ts:implementation(b,"add_to_diag<$a>(self: "+b.type+", diag: Diag<$a>): void",lines)};
  }
  const builtin=bind(row,"impl @name{pub(crate) fn @method(&self)->&'static Lint{match self @@arms}}");
  if(builtin){
    const b=record(model,builtin,"enum"),arms=enumArms(b,inside(builtin.arms),true,lints);
    return {b,ts:implementation(b,typeName(builtin.method[0])+"(self: "+b.type+"): Lint",["switch (self) {",indent(arms.join("\n")),"}"])};
  }
  const match=bind(row,"impl<'@life,@param:std::fmt::Debug>Diagnostic<'@life>for @name<@param>{"+head+
    "match self.@kind @@arms,);diag.span_label(self.@span,self.@paramValue.to_string());diag}}");
  if(match){
    const b=record(model,match,"struct"),p=typeName(match.param[0]);
    const kind=b.payloads[0].fields.get(match.kind[0])?.raw,tag=kind&&model.records.get(kind);
    need(tag&&tag.kind==="enum"&&!tag.derive&&b.params.join()===p,"unverified assertion type");
    members(b,match,{span:"Span",kind:tag.type,paramValue:"AssertKind<"+p+">"});
    const arms=enumArms(tag,inside(match.arms),false,lints),life="$"+typeName(match.life[0]);
    const signature="into_diag<"+life+", "+p+" extends Debug>(self: "+b.type+", dcx: DiagCtxtHandle<"+life+">, level: Level, at: Loc): Diag<"+life+">";
    return {b,ts:implementation(b,signature,[
      "let diag = Diag.new(dcx, level, (() => {",
      "    switch (self."+match.kind+") {",indent(indent(arms.join("\n"))),"    }","})(), at);",
      "diag.span_label(self."+match.span+", self."+match.paramValue+".to_string());",
      "return diag;"])};
  }
  const a=read(row,"impl<'@life> Diagnostic<'@life> for @name<'_,'_>{"+head+`msg!(@@message),);
    diag.span_label(self.@label,msg!(@@labelText));
    if let Some(@value)=self.@sub{diag.subdiagnostic(@value);}
    diag.span_help(self.@help,msg!(@@helpText));
    diag.arg(@@key1,self.@prefix);
    diag.arg(@@key2,self.@cx.def_path_str(self.@def));
    diag.arg(@@key3,self.@suffix);
    diag}}`);
  const b=record(model,a,"struct"),p=b.params.map(x=>"'"+x.slice(1));
  need(p.length===2&&b.params.every(x=>x.startsWith("$")&&x!=="$diag")&&s.prelude("Some"),"borrowed diagnostic inputs");
  const f=b.payloads[0].fields.get(a.sub[0]),child=f&&model.records.get(f.inner);
  need(child?.derive==="Subdiagnostic"&&!child.params.length,"missing diagnostic note");
  members(b,a,{cx:"TyCtxt<"+p[1]+">",label:"Span",sub:"Option<"+child.name+">",help:"Span",
    prefix:"&"+p[0]+"str",def:"DefId",suffix:"&"+p[0]+"str"});
  const k=[text(a.key1),text(a.key2),text(a.key3)];
  need(new Set(k).size===k.length,"duplicate diagnostic arguments");
  const signature="into_diag<$diag, "+b.params.join(", ")+">(self: "+b.type+", dcx: DiagCtxtHandle<$diag>, level: Level, at: Loc): Diag<$diag>";
  return {b,nested:child.name+"_add_to_diag",ts:implementation(b,signature,[
    "let diag = Diag.new(dcx, level, "+msg(a.message)+", at);",
    "diag.span_label(self."+a.label+", "+msg(a.labelText)+");",
    "if (self."+a.sub+" !== null) {",
    "    "+child.name+"_add_to_diag(self."+a.sub+", diag);","}",
    "diag.sub(Sublevel.Help, "+msg(a.helpText)+", MultiSpan.from_span(self."+a.help+"));",
    "diag.arg("+q(k[0])+", self."+a.prefix+");",
    "diag.arg("+q(k[1])+", self."+a.cx+".def_path_str(self."+a.def+"));",
    "diag.arg("+q(k[2])+", self."+a.suffix+");",
    "return diag;"])};
}
function imports(ctx:RecordIndex,groups:Use[][],model:DiagnosticSchema,lints:Set<string>){
  const s=ctx.scope,lines:Row=[],used=new Set(model.used),api=q(ctx.relative(s,"api"));
  const requested=new Set<string>(),locals=new Set<string>();
  if(used.has("AssertKind"))used.add("Debug");
  if(used.has("Edition")){
    used.add("LATEST_STABLE_EDITION");used.add("was_invoked_from_cargo");
  }
  if(used.has("Token")){
    need(used.has("MetaVarKind")&&used.has("Symbol"),"incompatible token inputs");
    used.add("token");used.add("InvisibleOrigin");used.add("token_to_string");
    used.add("DocToken");used.add("InvisibleToken");
  }else need(!used.has("MetaVarKind"),"missing token input");
  if(used.has("char"))used.add("debug_char");
  if(used.has("RustcPatCtxt")){
    need(!used.has("TyCtxt")&&!used.has("DefId")&&used.has("Ty"),"incompatible pattern context inputs");
    used.add("ty");used.add("ErrCode");used.add("IntoDiagArg");
  }
  used.add("Loc");used.add("MultiSpan");used.add("Sublevel");
  for(const group of groups){
    const exports:Row=[];
    for(const u of group){
      const path=u.path.join("::"),id=u.local;
      need(!u.renamed&&(!u.selfImport||id==="ty"&&path==="rustc_middle::ty"||id==="token"&&path==="rustc_ast::token")&&!requested.has(path),
        "renamed or repeated diagnostic input");
      requested.add(path);
      if(u.glob){
        need(path==="rustc_errors::codes","unknown diagnostic glob");
        continue;
      }
      if(path==="rustc_macros::Diagnostic"||path==="rustc_macros::Subdiagnostic")continue;
      need(!u.vis&&id===u.path.at(-1)&&!locals.has(id),"invalid diagnostic import");
      locals.add(id);
      const direct=s.find(u.path),local=s.find([id]);
      need(direct&&local&&direct.owner===local.owner&&direct.name===id&&local.name===id&&
        direct.kind===local.kind,"shadowed import "+path);
      if(id==="msg"){
        const macro=s.macro([id]);
        need(macro?.owner.id==="rustc_macros"&&macro.name===id,"shadowed message macro");
        signature(macro.owner,"#[proc_macro]pub fn msg(input:TokenStream)->TokenStream{diagnostics::msg_macro(input)}");
      }else if(["Diag","DiagCtxtHandle","Level","Diagnostic","Subdiagnostic"].includes(id)){
        definition(s,id,id==="Level"?"enum":id.endsWith("iagnostic")?"trait":"struct",
          ["Level","DiagCtxtHandle"].includes(id)?"rustc_errors":"rustc_errors::diagnostic");
        if(id.endsWith("iagnostic"))continue;
      }else if(id==="pprust"||id==="IntoDiagArg"||id==="SuggestionStyle"){
        need(id==="pprust"&&path==="rustc_ast_pretty::pprust"&&model.used.has("Token")||
          id==="IntoDiagArg"&&path==="rustc_errors::IntoDiagArg"&&model.arguments.size||
          id==="SuggestionStyle"&&path==="rustc_errors::SuggestionStyle"&&model.used.has("char"),
          "invalid parser diagnostic import "+path);
        continue;
      }else if(id==="Applicability"||id==="Lint"||lints.has(id)){
        need(path==="rustc_lint_defs::builtin::"+id&&lints.has(id)||path==="rustc_errors::Applicability"||path==="rustc_lint_defs::Lint",
          "invalid lint or suggestion provider "+path);
        if(id!=="Applicability"||!used.delete(id))continue;
      }else need(used.delete(id),"unhandled diagnostic import "+path);
      exports.push(id);
    }
    if(exports.length)lines.push("import { "+exports.join(", ")+" } from "+api+";");
  }
  for(const id of ["Diag","DiagCtxtHandle","Level","msg","Diagnostic","Subdiagnostic"])
    need(locals.has(id),"missing diagnostic import "+id);
  if(model.used.has("MultiSpan"))need(locals.has("MultiSpan"),"missing MultiSpan import");
  for(const id of ["Span","Symbol","Ident","DefId","Ty","TyCtxt","DiagSymbolList","AssertKind",
      "ty","RustcPatCtxt","DiagArgValue","Uncovered","Cow","token","MetaVarKind","InvisibleOrigin","Token",
      "LATEST_STABLE_EDITION","Edition","Applicability"])
    need(!used.has(id),"missing input import "+id);
  for(const item of model.records.values())if(item.derive)
    need(requested.has("rustc_macros::"+item.derive),"unverified derive import "+item.derive);
  if(lints.size)need(locals.has("Lint"),"missing lint input");
  for(const name of lints)need(requested.has("rustc_lint_defs::builtin::"+name),"missing lint "+name);
  lines.push("import { "+[...used,...lints,...lints.size?["Lint"]:[]].join(", ")+" } from "+api+";");
  return lines;
}

export function derivedReports(tokens:Row,index:()=>RecordIndex){
  if(!["derive","Diagnostic","Subdiagnostic","add_to_diag","into_diag"].every(key=>tokens.includes(key)))return;
  const module=implementationItems(tokens,["struct","enum","impl"]);
  if(!module)return;
  const ctx=index(),s=ctx.scope,declarations=module.items.filter(e=>e.kind!=="impl").map(e=>e.d);
  const model=new DiagnosticSchema(s,declarations),lints=new Set<string>(),manualSubs=new Set<string>();
  const pending=new Set([...model.records.values()].filter(b=>!b.derive));
  const exported=new Set<string>();
  function claim(name:string){
    need(!exported.has(name),"conflicting diagnostic output "+name);
    exported.add(name);
  }
  for(const b of model.records.values()){
    claim(b.name);
    if(b.tagged)claim(b.name+"Value");
    if(b.tupleClass)claim(b.tupleClass);
    if(b.debug)claim(b.name+"_fmt");
    if(b.copy)claim(b.name+"_clone");
    if(b.eq)claim(b.name+"_eq");
    if(b.derive){
      claim(b.name+(b.derive==="Diagnostic"?"_into_diag":"_add_to_diag"));
    }
  }
  const output:Row=[],parser=new ParserActions(model),nested=parser.nested;
  for(const {d,kind,at} of module.items){
    output.push(...module.notes(at+1));
    if(kind==="impl"){
      const method:{b:RecordLayout;sub?:boolean;nested?:string;related?:RecordLayout;ts:string;additional?:boolean}=
        patternAction(model,d.row)??parser.action(d.row)??manual(model,d.row,lints);
      need(method.additional?!!method.b.derive:pending.delete(method.b),"repeated diagnostic implementation");
      if(method.related)need(pending.delete(method.related),"conflicting nested diagnostic layout");
      claim(method.b.name+"_"+d.row[d.row.indexOf("fn")+1]);
      if(method.sub)manualSubs.add(method.b.name);
      if(method.nested)nested.add(method.nested);
      output.push(method.ts);
    }else output.push(model.records.get(d.row[d.start+1])!.declaration);
  }
  need(!pending.size,"incomplete diagnostic actions");
  parser.finish();
  const header=imports(ctx,module.groups,model,lints),sub=[...model.records.values()].some(r=>r.derive==="Subdiagnostic");
  const available=new Set(manualSubs);
  if(model.used.has("Uncovered"))available.add("Uncovered");
  expansion(ctx,model,lints,sub,available,manualSubs);
  const spec=q(ctx.relative(s,"derive"));
  if(nested.size)header.push("import { "+[...nested].join(", ")+" } from "+spec+";");
  output.push("export * from "+spec+";");
  return [...header,"",output.join("\n\n"),...module.notes(Infinity),""].join("\n");
}

export function expansion(ctx:RecordIndex,model:DiagnosticSchema,lints:Set<string>,sub:boolean,
    available:Set<string>,manualSubs:Set<string>,key="api",extra?:{api:Row;methods:Set<string>},dispatch:Row=[]){
  const s=ctx.scope,methods=deriveBodies(model,available);
  diagnosticInputs(ctx,model,lints,sub,key,extra?.api);
  const api=["Diag","DiagCtxtHandle","Level","ErrCode","Loc","msg","Sublevel","MultiSpan","MultipartSpan","IntoDiagArg"];
  if(sub)api.push("format_diag_message");
  if(model.primaryList)api.push("primary_spans");
  if(model.used.has("Edition"))api.push("edition_string");
  if(model.used.has("DiagSymbolList"))api.push("symbol_list");
  if(model.used.has("Uncovered"))api.push("Uncovered_add_to_diag");
  if(model.used.has("DiagArgValue"))api.push("fluent_value");
  if(model.used.has("char"))api.push("debug_char");
  if(extra)api.push(...extra.methods);
  if(model.hidden.size)for(const id of ["Span","Symbol","str"])if(model.used.has(id))api.push(id);
  // Use named, statically resolved functions. The two modules can refer
  // to one another's items, but read them only when a method is invoked.
  const runtime=[...manualSubs].map(name=>name+"_add_to_diag");
  for(const name of model.arguments)runtime.push(name+"_full_string");
  for(const b of model.records.values())if(b.tagged){
    if(model.staticTags)need(!b.copy&&!b.tupleClass,"non-structural diagnostic variant");
    else runtime.push(b.name);
  }
  for(const b of model.records.values())if(b.tupleClass)runtime.push(b.tupleClass);
  ctx.provide(s,"derive",[
    "import type * as inputs from "+q(ctx.relative(s))+";",
    ...[...model.records.values()].some(b=>b.debug)?
      ['import { Debug, type Formatter, type Result } from "@rc2ts/atomic-words";']:[],
    ...runtime.length?["import { "+runtime.join(", ")+" } from "+q(ctx.relative(s))+";"]:[],
    "import { "+api.join(", ")+" } from "+q(ctx.relative(s,key))+";",
    methods,...dispatch,
    ""
  ].join("\n"));
}

// Share the same model with callers translating other, non-derived
// declarations in the module. The caller retains all source item order.
export function diagnosticPayloads(ctx:RecordIndex,rows:Declaration[],
    {allowPrivate=false,classes=false}:{allowPrivate?:boolean;classes?:boolean}={}){
  const display=new DiagnosticDisplays(ctx);
  const model=new DiagnosticSchema(ctx.scope,rows,false,{
    publicPayloads:!allowPrivate,privatePayloads:allowPrivate,classPayloads:classes,
    project:(r,p)=>display.project(r,p)
  });
  const derives=new Set<string>(),names=new Set<string>();
  function claim(name:string){
    need(!names.has(name),"conflicting diagnostic output "+name);
    names.add(name);
  }
  for(const b of model.records.values()){
    need(b.derive&&!b.copy&&!b.debug&&b.params.every(t=>t.startsWith("$")),"invalid diagnostic payload");
    derives.add(b.derive);
    claim(b.name);
    if(b.tagged)claim(b.name+"Value");
    claim(b.name+(b.derive==="Diagnostic"?"_into_diag":"_add_to_diag"));
  }
  const inputs=new Set([...model.used,...display.imports]);
  for(const id of inputs)claim(id);
  for(const id of derives)claim(id);
  model.staticTags=true;
  return {model,inputs,derives,emit(key="rt",dispatch:Row=[]){
    expansion(ctx,model,new Set(),derives.has("Subdiagnostic"),new Set(),new Set(),key,display,dispatch);
  },sources:display.sources};
}

// Pure derives have no handwritten impls. Keep the exported record
// declarations here and import the generated methods from .derive, with
// the same expansion and runtime checks used for mixed modules.
export function publicDiagnostics(tokens:Row,resolveUse:ResolveUse){
  const module=implementationItems(tokens,["struct","enum"],false);
  if(!module?.items.length||!resolveUse.recordIndex||module.items.some(({d})=>
    !d.attrs[0]?.some(t=>t==="Diagnostic"||t==="Subdiagnostic")))return;
  const ctx=resolveUse.recordIndex(),s=ctx.scope;
  need(s.derive?.("Diagnostic","diag")?.id==="rustc_macros","unexpected diagnostic derive provider");
  const imports=module.groups.flat();
  // Retain the existing class API of simple public records. Projected
  // inputs are structural interfaces whose methods live on the caller.
  const classes=imports.every(u=>["rustc_macros::Diagnostic","rustc_span::Span"].includes(u.path.join("::")));
  const {model,derives,inputs,emit,sources}=diagnosticPayloads(ctx,module.items.map(e=>e.d),{classes});
  const out:Row=[],codes=new Set<string>();
  let simple=true;
  for(const {d,at} of module.items){
    const b=model.records.get(d.row[d.start+1])!;
    for(const p of b.payloads){
      for(const a of p.attrs)if(a.code&&a.name==="diag")codes.add(a.code);
      for(const f of p.fields.values())if(f.wrapper||f.attrs.some(a=>
        !["primary_span","label","note","help"].includes(a.name)))simple=false;
    }
    out.push(...module.notes(at+1),b.declaration);
  }
  const expected=new Map(sources);
  for(const name of derives)expected.set(name,"rustc_macros::"+name);
  for(const id of ["Span","Symbol","Ident"])if(inputs.has(id))expected.set(id,"rustc_span::"+id);
  for(const id of codes)expected.set(id,"rustc_errors::"+id);
  const available=["Tagged","Vec","Option","std","Box","str","bool","usize","u32","u64","i128","u128","char"];
  for(const t of inputs)need(available.includes(t)||expected.has(t),"unsupported public diagnostic input "+t);
  for(const u of imports){
    need(!u.renamed&&!u.selfImport&&!u.glob&&u.local===u.path.at(-1)&&
      expected.get(u.local)===u.path.join("::")&&expected.delete(u.local),"invalid diagnostic import "+u.local);
  }
  need(!expected.size,"missing diagnostic import "+[...expected.keys()].join(", "));
  const header:Row=[];
  const direct=(u:Use)=>{
    const after:Row=[];
    const lines=resolveUse({uses:[u],modules:[],derives,helperDerives:derives,
      typeUses:new Map(u.local==="Span"?[["Span",new Set([0])]]:[])},after);
    need(lines.length===1&&!after.length,"expected a single diagnostic input");
    header.push(lines[0].replace(/^import type /,"import "));
  };
  // Preserve the nominal Span import for simple spans. Suggestions and
  // span lists also require the checked span operations of the runtime.
  const span=simple&&inputs.delete("Span");
  if(span)definition(s,"Span","struct","rustc_span::span_encoding");
  let runtime=false;
  for(const u of imports){
    if(span&&u.local==="Span")direct(u);
    else if(!inputs.size&&derives.has(u.local))direct(u);
    else if(inputs.size&&!runtime){
      header.push("import { "+[...inputs].join(", ")+" } from "+q(ctx.relative(s,"rt"))+";");
      runtime=true;
    }
  }
  emit();
  return [...header,"",out.join("\n\n"),...module.notes(Infinity),""].join("\n");
}
