// Unit enums with ordered AllVariants and exhaustive string, classification
// and stability methods. Lower groups in source order without guessing from
// the case of the spelling, or relying on JS reverse enum mappings.
import {inside,read} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import {matchArms} from "./fragment";
import {parts,type Row} from "./item-syntax";
import {strings} from "./libpath-inputs";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {requestInputs} from "./request-inputs";
import {need} from "./traversal-model";

function unit(row:Row,tokens:Row){
  const e=read(row,`#[derive(Copy,Clone,PartialEq,Eq,Debug)]#[derive(AllVariants)]pub enum @name @@cases`);
  const id=typeName(e.name[0]),names=parts(inside(e.cases),true).map(v=>{
    need(v.length===1,"contiguous unit variant");
    return typeName(v[0]);
  });
  // Preserve field documentation next to the matching ordinal. A merged
  // enum/namespace deoptimizes every reverse mapping in Native AOT.
  distinct([...names,"tag","ALL_VARIANTS","name","category","is_stable","from_str","fmt"]);
  const decl='export type '+id+' = Ordinal<"'+id+'">;';
  const lines=['const tag = ordinal<"'+id+'">;', "export const"];
  let at=tokens.findIndex((word,i)=>word==="enum"&&tokens[i+1]===id)+3;
  for(const [i,name] of names.entries()){
    while(tokens[at]?.startsWith("//"))lines.push("    "+tokens[at++]);
    need(tokens[at++]===name,"unexpected enum row");
    if(tokens[at]===",")at++;
    lines.push("    "+name+" = tag("+i+")"+(i===names.length-1?";":","));
  }
  while(tokens[at]?.startsWith("//"))lines.push(tokens[at++]);
  need(tokens[at]==="}","unparsed enum member");
  lines.push("export const ALL_VARIANTS: readonly "+id+"[] = [",indent(names.join(",\n")),"];");
  const all=lines.join("\n");
  return {id,names,decl,all};
}

function methods(row:Row,kind:ReturnType<typeof unit>,category:ReturnType<typeof unit>){
  const a=read(row,`impl @K{
    fn name(self)->&'static str{use @K::*;match self @@names}
    fn category(self)->@C{use @K::*;match self @@groups}
    fn is_stable(self)->bool{use @K::*;match self @@stability}
    fn from_str(s:&str)->Option<Self>{Self::ALL_VARIANTS.iter().find(|kind|kind.name()==s).copied()}
  }`,{K:[kind.id],C:[category.id]});
  function translate(name:string,ty:string,arms:Row,toValue:(v:Row)=>string){
    const remaining=new Set(kind.names);
    const body=matchArms(inside(arms)).map(({pattern,value})=>{
      const tags=pattern.filter((word,i)=>{
        if(i%2){need(word==="|","unit alternation");return false;}
        need(remaining.delete(word),"missing or duplicate variant: "+word);
        return true;
      });
      need(tags.length&&pattern.length%2===1,"unit pattern");
      return tags.map(x=>"case "+x+":").join("\n")+" return "+toValue(value)+";";
    });
    need(!remaining.size,"non-exhaustive "+name);
    return `export function ${name}(self: ${kind.id}): ${ty} {
    switch (self) {
${indent(indent(body.join("\n")))}
    }
    throw Error();
}`;
  }
  const cases=[
    translate("name","str",a.names,v=>{
      const text=stringToken(v[0]);need(v.length===1&&text!==undefined,"variant name");return JSON.stringify(text);
    }),
    translate("category",category.id,a.groups,v=>{
      const tag=read(v,"@C::@tag",{C:a.C}).tag[0];
      need(category.names.includes(tag),"missing category");
      return category.id+"."+tag;
    }),
    translate("is_stable","bool",a.stability,v=>{
      need(v.length===1&&["true","false"].includes(v[0]),"stability predicate");return v[0];
    }),
  ];
  return cases;
}

function interpolate(raw:string,key:string,value:string){
  const text:string=JSON.parse(raw);
  const pieces=text.split("{"+key+"}");
  need(pieces.length===2&&pieces.every(x=>!/[{}]/.test(x)),"single message argument");
  return [JSON.stringify(pieces[0]),value,JSON.stringify(pieces[1])].join(" + ");
}

function parseHelp(row:Row){
  const {values:[sep,text],tokens}=strings(row);
  const name=read(tokens,`pub(crate) static @help:LazyLock<String> = LazyLock::new(||{
      let print_kinds=PrintKind::ALL_VARIANTS.iter().map(|kind|kind.name()).collect::<Vec<_>>().join("*");
      format!("*",)
  });`).help[0];
  return `export const ${typeName(name)}: LazyLock<String> = LazyLock.new(() => {
    const print_kinds = PrintKind.ALL_VARIANTS.map(kind => PrintKind.name(kind)).join(${sep});
    return ${interpolate(text,"print_kinds","print_kinds")};
});`;
}

function collector(row:Row,guard:Row,help:Row,tags:Row){
  const {values:[cpu,feature,key,prefix,bad,duplicate],tokens}=strings(row);
  const a=read(tokens,`pub fn @entry(early_dcx:&EarlyDiagCtxt,cg:&mut CodegenOptions,unstable_opts:&UnstableOptions,
    matches:&getopts::Matches,allowed:&[PrintCategory],)->Vec<PrintRequest>{
    let mut prints=Vec::<PrintRequest>::new();
    if cg.target_cpu.as_deref()==Some("*"){
      prints.push(PrintRequest{kind:PrintKind::@cpu,out:OutFileName::Stdout,arg:None,});
      cg.target_cpu=None;
    };
    if cg.target_feature=="*"{
      prints.push(PrintRequest{kind:PrintKind::@feature,out:OutFileName::Stdout,arg:None,});
      cg.target_feature=String::new();
    }
    let mut printed_paths=FxHashSet::default();
    prints.extend(matches.opt_strs("*").into_iter().map(|req|{
      let (req,out)=split_out_file_name(&req);
      let (kind,arg)=if let Some(mnemonic)=req.strip_prefix("*"){
        @guard(early_dcx,unstable_opts,PrintKind::@tag);
        if let Some(mnemonic)=mnemonic.strip_prefix(':')&&!mnemonic.is_empty(){
          (PrintKind::@tag,Some(mnemonic.to_string()))
        }else{early_dcx.early_fatal("*",);}
      }else if let Some(print_kind)=PrintKind::from_str(req)&&allowed.contains(&print_kind.category()){
        @guard(early_dcx,unstable_opts,print_kind);
        (print_kind,None)
      }else{
        let is_nightly=nightly_options::match_is_nightly_build(matches);
        @unknown(early_dcx,req,is_nightly,allowed)
      };
      let out=out.unwrap_or(OutFileName::Stdout);
      if let OutFileName::Real(path)=&out{
        if !printed_paths.insert(path.clone()){early_dcx.early_fatal(format!("*",path.display(),));}
      }
      PrintRequest{kind,out,arg}
    }));
    prints
  }`);
  const g=strings(guard);
  read(g.tokens,`fn @guard(early_dcx:&EarlyDiagCtxt,unstable_opts:&UnstableOptions,print_kind:PrintKind,){
    if !print_kind.is_stable()&&!unstable_opts.unstable_options {early_dcx.early_fatal(format!("*"));}
  }`,a);
  const {values:[single,sep,error,detail,special,hint,manual],tokens:d}=strings(help);
  read(d,`fn @unknown(early_dcx:&EarlyDiagCtxt,req:&str,is_nightly:bool,allowed:&[PrintCategory],)->!{
    let prints=PrintKind::ALL_VARIANTS.iter().filter(|kind|is_nightly||kind.is_stable())
      .filter(|kind|allowed.contains(&kind.category())).map(|kind|format!("*")).collect::<Vec<_>>().join("*");
    let mut diag=early_dcx.early_struct_fatal(format!("*"));
    diag.help(format!("*"));
    if req=="*"{diag.help("*");}
    if allowed==PrintCategory::ALL_VARIANTS{diag.help("*");}
    diag.emit_fatal()
  }`,a);
  need([a.cpu,a.feature,a.tag].every(x=>tags.includes(x[0])),"missing print kind");
  const check=typeName(a.guard[0]),unknown=typeName(a.unknown[0]);
  distinct([...tags,check,unknown,typeName(a.entry[0])]);
  return [`export function ${a.entry}(
    early_dcx: EarlyDiagCtxt,
    cg: CodegenOptions,
    unstable_opts: UnstableOptions,
    matches: getopts.Matches,
    allowed: readonly PrintCategory[],
): Vec<PrintRequest> {
    const prints: Vec<PrintRequest> = [];
    if (cg.target_cpu === ${cpu}) {
        prints.push({ kind: PrintKind.${a.cpu}, out: OutFileName.Stdout, arg: None });
        cg.target_cpu = None;
    }
    if (cg.target_feature === ${feature}) {
        prints.push({ kind: PrintKind.${a.feature}, out: OutFileName.Stdout, arg: None });
        cg.target_feature = "";
    }
    const printed_paths = FxHashSet.default();
    for (const raw of matches.opt_strs(${key})) {
        const [req, file] = split_out_file_name(raw);
        let kind: PrintKind, arg: Option<String>;
        if (req.startsWith(${prefix})) {
            ${check}(early_dcx, unstable_opts, PrintKind.${a.tag});
            const mnemonic = req.slice(${(JSON.parse(prefix) as string).length});
            if (mnemonic.startsWith(":") && mnemonic.length > 1) {
                kind = PrintKind.${a.tag};
                arg = Some(mnemonic.slice(1));
            } else {
                early_dcx.early_fatal(${bad});
            }
        } else {
            const print_kind = PrintKind.from_str(req);
            if (print_kind !== None && allowed.includes(PrintKind.category(print_kind))) {
                ${check}(early_dcx, unstable_opts, print_kind);
                kind = print_kind;
                arg = None;
            } else {
                const is_nightly = nightly_options.match_is_nightly_build(matches);
                ${unknown}(early_dcx, req, is_nightly, allowed);
            }
        }
        const out = file ?? OutFileName.Stdout;
        if (out !== OutFileName.Stdout) {
            if (!printed_paths.insert(path_key(out))) {
                early_dcx.early_fatal(${interpolate(duplicate,"","out")});
            }
        }
        prints.push({ kind, out, arg });
    }
    return prints;
}`,
`function ${check}(early_dcx: EarlyDiagCtxt, unstable_opts: UnstableOptions, print_kind: PrintKind) {
    if (!PrintKind.is_stable(print_kind) && !unstable_opts.unstable_options) {
        early_dcx.early_fatal(${interpolate(g.values[0],"print_kind","PrintKind.name(print_kind)")});
    }
}`,
`function ${unknown}(
    early_dcx: EarlyDiagCtxt,
    req: str,
    is_nightly: bool,
    allowed: readonly PrintCategory[],
): never {
    const names: string[] = [];
    for (const kind of PrintKind.ALL_VARIANTS) {
        if (is_nightly || PrintKind.is_stable(kind)) {
            if (allowed.includes(PrintKind.category(kind))) names.push(${interpolate(single,"kind","PrintKind.name(kind)")});
        }
    }
    const prints = names.join(${sep});
    const diag = early_dcx.early_struct_fatal(${interpolate(error,"req","req")});
    diag.help(${interpolate(detail,"prints","prints")});
    if (req === ${special}) {
        diag.help(${hint});
    }
    if (Bun.deepEquals(allowed, PrintCategory.ALL_VARIANTS)) {
        diag.help(${manual});
    }
    return diag.emit_fatal();
}`];
}

export function printRequests(t:Row,get:()=>RecordIndex){
  if(!t.includes("ALL_VARIANTS")||!t.includes("split_out_file_name")||!t.includes("AllVariants"))return;
  const m=sections(t);
  need(m.items.length===9,"request declarations");
  read(m.imports,`use std::fmt;use std::sync::LazyLock;use rustc_data_structures::fx::FxHashSet;
    use crate::EarlyDiagCtxt;use crate::config::{CodegenOptions,OutFileName,UnstableOptions,nightly_options,split_out_file_name,};
    use crate::macros::AllVariants;`);
  const [record,k,c,impl,display,lazy,collect,guard,unknown]=m.items.map(i=>i.body);
  read(record,`#[derive(Clone,PartialEq,Debug)]pub struct PrintRequest{
    pub kind:PrintKind,pub out:OutFileName,pub arg:Option<String>,}`);
  const kind=unit(k,t),category=unit(c,t);
  need(kind.id==="PrintKind"&&category.id==="PrintCategory","request enums");
  read(display,"impl fmt::Display for PrintKind{fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{self.name().fmt(f)}}");
  const cases=methods(impl,kind,category);
  const help=parseHelp(lazy),fns=collector(collect,guard,unknown,kind.names);
  const imports=requestInputs(get());
  const at=(i:number,body:string)=>[...m.items[i].docs,...(i===1||i===2?[]:m.items[i].comments),body].join("\n");
  return [...m.header,...imports,"",at(0,`export interface PrintRequest {
    kind: PrintKind,
    out: OutFileName,
    arg: Option<String>,
}`),"",at(1,kind.decl),"",at(2,category.decl),"",
    "export namespace PrintCategory {\n"+indent(category.all)+"\n}",
    "",
    at(3,"export namespace PrintKind {\n"+indent([kind.all,...cases,`export function from_str(s: str): Option<PrintKind> {
    return PrintKind.ALL_VARIANTS.find(kind => PrintKind.name(kind) === s) ?? None;
}`,at(4,`export function fmt(self: PrintKind, f: fmt.Formatter): fmt.Result {
    return f.write_str(PrintKind.name(self));
}`)].join("\n\n"))+"\n}"),"",at(5,help),"",
    ...fns.map((body,i)=>at(i+6,body)+(i+1<fns.length?"\n":"")),...m.footer,""].join("\n");
}
