import {inside,read} from "./choice-head";
import {displayWrite} from "./display-write";
import {distinct,sections} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {printInputs} from "./pattern-print-inputs";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

function literal(token:Row){
  const s=stringToken(token[0]);need(s!==undefined,"string literal");
  return JSON.stringify(s);
}

function separator(row:Row){
  const k=read(row,`fn @name()->impl FnMut()->&'static str{
    let mut @first=true;
    move ||{if @first{@first=false;@@a}else{@@b}}
  }`);
  const first=typeName(k.first[0]),name=typeName(k.name[0]);
  return {name,ts:`function ${name}(){
    let ${first}=true
    return ()=>{
        if(${first}){
            ${first}=false
            return ${literal(k.a)}
        } else {
            return ${literal(k.b)}
        }
    }
}`};
}

function slice(row:Row,sep:string){
  const k=read(row,`pub(crate) fn @name(
    f:&mut impl fmt::Write,prefix:&[String],has_dot_dot:bool,suffix:&[String],
  )->fmt::Result{
    let mut @next=@sep();
    write!@@open?;
    for p in prefix.iter(){write!@@left?;}
    if has_dot_dot{write!@@dots?;}
    for p in suffix.iter(){write!@@right?;}
    write!@@close
  }`,{sep:[sep]});
  const next=typeName(k.next[0]),local=next===sep?next+"_":next,name=typeName(k.name[0]);
  const vars={[next+"()"]:local+"()"};
  return {name,ts:`export function ${name}(f:fmt.Write,prefix:readonly string[],has_dot_dot:bool,suffix:readonly string[]):fmt.Result{
    let ${local}=${sep}()
    let r
    if(!(r=${displayWrite(k.open,{})}).ok)return r
    for(let p of prefix){
        if(!(r=${displayWrite(k.left,{...vars,p:"p"})}).ok)return r
    }
    if(has_dot_dot){
        if(!(r=${displayWrite(k.dots,vars)}).ok)return r
    }
    for(let p of suffix){
        if(!(r=${displayWrite(k.right,{...vars,p:"p"})}).ok)return r
    }
    return ${displayWrite(k.close,{})}
}`};
}

function reference(row:Row){
  const k=read(row,`pub(crate) fn @name<'tcx>(f:&mut impl fmt::Write,ty:Ty<'tcx>,subpattern:&str,)->fmt::Result{
    match ty.kind(){
      ty::Ref(_,_,mutbl)=>{write!@@ref?;}
      _=>bug!(@@err),
    }
    write!@@pattern
  }`);
  const name=typeName(k.name[0]),err=stringToken(k.err[0]);
  need(err&&/^[^{}]*\{ty\}[^{}]*$/.test(err),"type error format");
  return {name,ts:`export function ${name}<tcx>(f:fmt.Write,ty:Ty<tcx>,subpattern:str):fmt.Result{
    let kind=ty.kind()
    if(kind.tag===Ref){
        let r=${displayWrite(k.ref,{"mutbl.prefix_str()":"Mutability.prefix_str(kind.mutbl)"})}
        if(!r.ok)return r
    }else bug(${literal(k.err)},ty)
    return ${displayWrite(k.pattern,{subpattern:"subpattern"})}
}`};
}

function structure(row:Row,sep:string,ctx:RecordIndex){
  const k=read(row,`pub(crate) fn @fnName<'tcx>(f:&mut impl fmt::Write,tcx:TyCtxt<'_>,ty:Ty<'tcx>,
      enum_info:&EnumInfo<'tcx>,subpatterns:&[FieldPat],)->fmt::Result{
    let variant_and_name=match *enum_info @@select;
    let mut @next=@sep();
    if let Some((variant,name))=&variant_and_name @@variant
    let num_fields=variant_and_name.as_ref().map_or(subpatterns.len(),|(v,_)|v.fields.len());
    if num_fields!=0||variant_and_name.is_none() @@positional
    Ok(())
  }`,{sep:[sep]});
  const route=read(inside(k.select),`EnumInfo::Enum{adt_def,variant_index}=>{
    let variant=adt_def.variant(variant_index);
    let adt_did=adt_def.did();
    let name=if tcx.is_diagnostic_item(sym::@first,adt_did)||tcx.is_diagnostic_item(sym::@second,adt_did){
        variant.name.to_string()
    }else{
        ty::print::@guard!(format!(@@pattern,tcx.def_path_str(adt_def.did()),variant.name))
    };
    Some((variant,name))
  }
  EnumInfo::NotEnum=>ty.ty_adt_def().and_then(|adt_def|{
    Some((adt_def.non_enum_variant(),tcx.def_path_str(adt_def.did())))
  }),`);
  const named=read(inside(k.variant),`write!@@name?;
    if variant.ctor.is_none(){
      write!@@open?;
      let mut printed=0;
      for &FieldPat{field,ref pattern,is_wildcard} in subpatterns{
        if is_wildcard{continue;}
        let field_name=variant.fields[field].name;
        write!@@field?;
        printed+=1;
      }
      let is_union=ty.ty_adt_def().is_some_and(|adt|adt.is_union());
      if printed<variant.fields.len()&&(!is_union||printed==0){write!@@dots?;}
      return write!@@close;
    }`);
  const positional=read(inside(k.positional),`write!@@open?;
    for FieldPat{pattern,..} in subpatterns{write!@@field?;}
    if matches!(ty.kind(),ty::Tuple(..))&&num_fields==1{write!@@trailing?;}
    write!@@close?;`);
  const name=typeName(k.fnName[0]),first=typeName(route.first[0]),second=typeName(route.second[0]);
  const next=typeName(k.next[0]),local=next===sep?next+"_":next,vars={[next+"()"]:local+"()"};
  need(first!==second&&/^[^{}]*\{\}[^{}]*\{\}[^{}]*$/.test(stringToken(route.pattern[0])??""),"two-part path");
  const {helper,mode,value,api}=printInputs(ctx,"ty::print::"+route.guard[0],[first,second]);
  return {name,helper,mode,api,ts:`export function ${name}<tcx>(
    f:fmt.Write,
    tcx:TyCtxt<tcx>,
    ty:Ty<tcx>,
    enum_info:EnumInfo<tcx>,
    subpatterns:readonly FieldPat[],
):fmt.Result{
    let variant_and_name
    if("Enum" in enum_info){
        let {adt_def,variant_index}=enum_info.Enum
        let variant=adt_def.variant(variant_index)
        let adt_did=adt_def.did()
        let name=tcx.is_diagnostic_item(sym.${first},adt_did)
             ||tcx.is_diagnostic_item(sym.${second},adt_did)
           ?variant.name.toString()
           :withGuard(${helper},${mode}.${value},()=>format(${literal(route.pattern)},tcx.def_path_str(adt_def.did()),variant.name))
        variant_and_name=Some({variant,name})
    }else{
        let adt_def=ty.ty_adt_def()
        variant_and_name=adt_def?Some({variant:adt_def.non_enum_variant(),name:tcx.def_path_str(adt_def.did())}):None
    }
    let ${local}=${sep}()
    let r
    if(variant_and_name){
        let {variant,name}=variant_and_name
        if(!(r=${displayWrite(named.name,{name:"name"})}).ok)return r
        if(variant.ctor===None){
            if(!(r=${displayWrite(named.open,{})}).ok)return r
            let printed=0
            for(let {field,pattern,is_wildcard} of subpatterns){
                if(is_wildcard){
                    continue
                }
                let field_name=variant.fields.at(field)!.name
                if(!(r=${displayWrite(named.field,{...vars,field_name:"field_name",pattern:"pattern"})}).ok)return r
                printed+=1
            }
            let is_union=ty.ty_adt_def()?.is_union()
            if(printed<variant.fields.length&&(!is_union||printed==0)){
                if(!(r=${displayWrite(named.dots,vars)}).ok)return r
            }
            return ${displayWrite(named.close,{})}
        }
    }
    let num_fields=variant_and_name?.variant.fields.length??subpatterns.length
    if(num_fields!=0||!variant_and_name){
        if(!(r=${displayWrite(positional.open,{})}).ok)return r
        for(let {pattern} of subpatterns){
            if(!(r=${displayWrite(positional.field,{...vars,pattern:"pattern"})}).ok)return r
        }
        if(ty.kind().tag===Tuple&&num_fields==1){
            if(!(r=${displayWrite(positional.trailing,{})}).ok)return r
        }
        if(!(r=${displayWrite(positional.close,{})}).ok)return r
    }
    return Ok(undefined)
}`};
}

export function patternPrint(t:Row,get:()=>RecordIndex){
  if(!["EnumInfo","FieldPat","write","VariantIdx"].every(x=>t.includes(x)))return;
  const m=sections(t),ctx=get();
  read(m.imports,`use std::fmt;use rustc_abi::{FieldIdx,VariantIdx};
    use rustc_middle::ty::{self,AdtDef,Ty,TyCtxt};use rustc_span::{bug,sym};`);
  need(m.items.length===6,"pattern printer items");
  const [field,counter,info,group,ref,list]=m.items;
  read(field.body,`#[derive(Clone,Debug)] pub(crate) struct FieldPat{
    pub(crate) field:FieldIdx,pub(crate) pattern:String,pub(crate) is_wildcard:bool,
  }`);
  read(info.body,`#[derive(Clone,Debug)] pub(crate) enum EnumInfo<'tcx>{
    Enum{adt_def:AdtDef<'tcx>,variant_index:VariantIdx},NotEnum,
  }`);
  const sep=separator(counter.body),ptr=reference(ref.body),seq=slice(list.body,sep.name);
  const rec=structure(group.body,sep.name,ctx);
  const bindings=["fmt","FieldIdx","VariantIdx","AdtDef","Ty","TyCtxt","bug","sym","bool","write",
    "Some","None","Ok","str","Ref","Tuple","withGuard","format",rec.mode,rec.helper,"Mutability"];
  distinct([...bindings,sep.name,ptr.name,seq.name,rec.name,"FieldPat","EnumInfo"]);
  const body=[`export interface FieldPat {
    field:FieldIdx,
    pattern:string,
    is_wildcard:bool,
}`,sep.ts,`export type EnumInfo<tcx>={Enum:{adt_def:AdtDef<tcx>,variant_index:VariantIdx}}|{NotEnum:null}`,
    rec.ts,ptr.ts,seq.ts];
  return [...m.header,`import {${bindings.join(", ")}} from "${ctx.relative(ctx.scope,"api")}";`,
    ...m.items.flatMap((v,i)=>["",...v.docs,...v.comments,body[i]]),...m.footer,""].join("\n");
}
