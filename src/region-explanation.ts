// Translate unit enums with IntoDiagArg and apply them to an inline
// subdiagnostic. Keep the complete Fluent source, including nested selects.
import {basename} from "node:path";
import {bind,inside,read,print} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {variantTags} from "./lint-handler";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {explanationInputs} from "./explanation-inputs";
import {notesFor} from "./type-search";
import {need} from "./traversal-model";

export function regionExplanation(tokens:Row,index?:(()=>RecordIndex)){
  if(!index||!["IntoDiagArg","Subdiagnostic","find_anon_type","DiagMessageAddArg"].every(t=>tokens.includes(t)))return;
  const {header,imports,items,footer}=sections(tokens);
  if(!bind(imports,`use rustc_errors::formatting::DiagMessageAddArg;
    use rustc_errors::{Diag,IntoDiagArg,Subdiagnostic,msg};
    use rustc_hir::def_id::LocalDefId;
    use rustc_middle::ty::{self,TyCtxt};
    use rustc_span::{Span,bug,kw};
    use crate::error_reporting::infer::nice_region_error::find_anon_type;`))return;
  need(items.length===9,"description, arguments and explanation");
  const ctx=index(),s=ctx.scope,query=explanationInputs(ctx);
  const desc=read(items[0].body,`struct @desc<'@life>{span:Option<Span>,kind:&'@life str,arg:String,}`);
  const a=read(items[1].body,`impl<'@cx> @desc<'@cx>{
    fn new<'@t>(@tcx:TyCtxt<'@t>,@generic:LocalDefId,@region:ty::Region<'@t>,@alt:Option<Span>,)->Option<Self>{
      let (span,kind,arg)=match @region.kind(){
        ty::ReEarlyParam(@br)=>{
          let @scope=@tcx.parent(@tcx.generics_of(@generic).region_param(@br,@tcx).def_id).expect_local();
          let span=if let Some(@param)=@tcx.hir_get_generics(@scope).and_then(|@generics|@generics.get_named(@br.name)){
            @param.span
          }else{@tcx.def_span(@scope)};
          if @br.is_named(){(Some(span),@@named,@br.name.to_string())}
          else{(Some(span),@@anon,String::new())}
        }
        ty::ReLateParam(ref @fr)=>{
          if !@fr.kind.is_named(@tcx)&&let Some((@ty,_))=find_anon_type(@tcx,@generic,@region){
            (Some(@ty.span),@@found,String::new())
          }else{
            let @scope=@fr.scope.expect_local();
            match @fr.kind{
              ty::LateParamRegionKind::Named(@def)=>{
                let @name=@tcx.item_name(@def);
                let span=if let Some(@param)=@tcx.hir_get_generics(@scope).and_then(|@generics|@generics.get_named(@name)){
                  @param.span
                }else{@tcx.def_span(@scope)};
                if @name==kw::UnderscoreLifetime{(Some(span),@@anon,String::new())}
                else{(Some(span),@@named,@name.to_string())}
              }
              ty::LateParamRegionKind::Anon(_)=>{
                let span=Some(@tcx.def_span(@scope));
                (span,@@found,String::new())
              }
              _=>(Some(@tcx.def_span(@scope)),@@other,@region.to_string()),
            }
          }
        }
        ty::ReStatic=>(@alt,@@eternal,String::new()),
        ty::RePlaceholder(_)|ty::ReError(_)=>return None,
        ty::ReVar(_)|ty::ReBound(..)|ty::ReErased=>{bug!(@@unexpected,@region);}
      };
      Some(@desc{span,kind,arg})
    }
  }`,desc);
  const kinds=["named","anon","found","other","eternal","unexpected"].map(k=>literal(a[k]));
  need(kinds[5].split("{:?}").length===2&&!/[{}]/.test(kinds[5].replace("{:?}","")),"unexpected region argument");
  distinct(["kind","span","arg","paramKind","result","find_anon_type","Some","None","ty","kw","is_named",
    "bug","expect_local","LateParamRegionKind",...["desc","tcx","region","generic","alt","scope","br","param","fr","def","name"].map(k=>a[k][0])]);
  distinct(["span","arg","kind","result",a.ty[0]]);
  const description=print(a,`class @desc {
    constructor(readonly span:Option<Span>,readonly kind:string,readonly arg:string){}
    static new<@t>(@tcx:TyCtxt<@t>,@generic:LocalDefId,@region:Region<@t>,@alt:Option<Span>):Option<@desc>{
        let span:Option<Span>,kind:string,arg:string;
        let paramKind=@region.kind();
        switch(paramKind.tag){
            case ty.ReEarlyParam:{
                let @br=paramKind.early;
                let @scope=expect_local(@tcx.parent(@tcx.generics_of(@generic).region_param(@br,@tcx).def_id));
                let @param=@tcx.hir_get_generics(@scope)?.get_named(@br.name);
                span=@param?@param.span:@tcx.def_span(@scope);
                if(is_named(@br)){
                    kind=~0;arg=@br.name.toString();
                }else{
                    kind=~1;arg="";
                }
                break;
            }
            case ty.ReLateParam:{
                let @fr=paramKind.late;
                let result=!LateParamRegionKind.is_named(@fr.kind,@tcx)&&find_anon_type(@tcx,@generic,@region);
                if(result){
                    let [@ty]=result;
                    span=@ty.span;kind=~2;arg="";
                }else{
                    let @scope=expect_local(@fr.scope);
                    switch(@fr.kind.tag){
                        case "Named":{
                            let @def=@fr.kind.def_id;
                            let @name=@tcx.item_name(@def);
                            let @param=@tcx.hir_get_generics(@scope)?.get_named(@name);
                            span=@param?@param.span:@tcx.def_span(@scope);
                            if(@name===kw.UnderscoreLifetime){
                                kind=~1;arg="";
                            }else{
                                kind=~0;arg=@name.toString();
                            }
                            break;
                        }
                        case "Anon":
                            span=Some(@tcx.def_span(@scope));kind=~2;arg="";break;
                        default:
                            span=Some(@tcx.def_span(@scope));kind=~3;arg=@region.to_string();
                    }
                }
                break;
            }
            case ty.ReStatic:span=@alt;kind=~4;arg="";break;
            case ty.RePlaceholder:case ty.ReError:return None;
            case ty.ReVar:case ty.ReBound:case ty.ReErased:
                return bug(~5,@region.to_string());
        }
        return Some(new @desc(span,kind,arg));
    }
}`).replace(/~(\d)/g,(_,i)=>JSON.stringify(kinds[Number(i)]));
  const prefix=argument(s,items[2].body,items[4].body);
  const suffix=argument(s,items[3].body,items[5].body);
  const b=read(items[6].body,`pub(crate) struct @note<'@a>{desc:@desc<'@a>,prefix:@prefix,suffix:@suffix,}`,
    {desc:a.desc,prefix:[prefix.name],suffix:[suffix.name]});
  const n=read(items[7].body,`impl @note<'_>{
    pub(crate) fn new<'@t>(@tcx:TyCtxt<'@t>,@generic:LocalDefId,@region:ty::Region<'@t>,@alt:Option<Span>,
      prefix:@prefix,suffix:@suffix,)->Option<Self>{
      Some(Self{desc:@desc::new(@tcx,@generic,@region,@alt)?,prefix,suffix,})
    }
  }`,b);
  const diag=read(items[8].body,`impl Subdiagnostic for @note<'_>{
    fn add_to_diag(self,@diag:&mut Diag<'_>){
      let @msg=msg!(@@message)
        .arg(@@pref,self.prefix).arg(@@suff,self.suffix).arg(@@kind,self.desc.kind).arg(@@arg,self.desc.arg).format();
      if let Some(@span)=self.desc.span{@diag.span_note(@span,@msg);}else{@diag.note(@msg);}
    }
  }`,n);
  const names="DiagMessageAddArg,Builder,EagerDiagMessageBuilder,Diag,DiagArgValue,msg,LocalDefId,ty,TyCtxt,Region,Span,bug,kw,LateParamRegionKind,is_named,expect_local,Option,None,Some";
  distinct([...names.split(","),"find_anon_type",...["desc","note","prefix","suffix"].map(k=>typeName(b[k][0]))]);
  distinct(["prefix","suffix","desc","Some","None",...["tcx","generic","region","alt","note","desc"].map(k=>n[k][0])]);
  distinct(["self","None","inline","message","IntoDiagArgFor"+prefix.name,"IntoDiagArgFor"+suffix.name,"Builder","DiagMessageAddArg","EagerDiagMessageBuilder",diag.diag[0],diag.msg[0],diag.span[0]]);
  const values=["message","pref","suff","kind","arg"].map(k=>literal(diag[k]));
  need(new Set(values.slice(1)).size===4,"diagnostic argument names");
  const note=print(b,`export class @note {
    constructor(readonly desc:@desc,readonly prefix:@prefix,readonly suffix:@suffix){}`);
  const build=print(n,`    static new<@t>(@tcx:TyCtxt<@t>,@generic:LocalDefId,@region:Region<@t>,@alt:Option<Span>,
        prefix:@prefix,suffix:@suffix):Option<@note>{
        let desc=@desc.new(@tcx,@generic,@region,@alt);
        if(!desc)return None;
        return Some(new @note(desc,prefix,suffix));
    }`);
  const end=tokens.filter(t=>!t.startsWith("//")).length;
  const notes=notesFor(tokens,end-items[8].body.length,end);
  const add=print(diag,`    add_to_diag<tcx>(@diag:Diag<tcx>){
        let self=this;
        let message=DiagMessageAddArg.arg(inline(~0),~1,IntoDiagArgFor@prefix.full_string(self.prefix));
        Builder.arg(message,~2,IntoDiagArgFor@suffix.full_string(self.suffix));
        Builder.arg(message,~3,self.desc.kind);
        Builder.arg(message,~4,self.desc.arg);
        let @msg=EagerDiagMessageBuilder.format(message);
${notes.before("if let",8)}        let @span=self.desc.span;
        if(@span!==None){
            @diag.span_note(@span,@msg);
        }else{
            @diag.note(@msg);
        }
    }
}`).replace(/~(\d)/g,(_,i)=>JSON.stringify(values[Number(i)]));
  const lines=[...header,`import {${names.replace(",msg,",",msg as inline,")}} from "./${basename(s.file,".rs")}.api";`,
    `import {find_anon_type} from "${query}";`];
  const code=["",description,prefix.tags,suffix.tags,prefix.impl,suffix.impl,note,build,notes.fill(add)];
  for(const [i,item] of items.entries()){
    if(i>0&&i<7)lines.push("");
    lines.push(...item.docs,...(i===8?[]:item.comments));
    if(code[i])lines.push(code[i]);
  }
  return [...lines,...footer,""].join("\n");
}

function literal(row:Row){
  const value=stringToken(row[0]);
  need(row.length===1&&value!==undefined,"diagnostic string");
  return value;
}

function argument(scope:RecordScope,decl:Row,impl:Row){
  const d=read(decl,"pub(crate) enum @name @@variants");
  const name=typeName(d.name[0]);
  const variants=parts(inside(d.variants),true).map(p=>typeName(read(p,"@id").id[0]));
  distinct(variants);
  const remaining=new Set(variants);
  const a=read(impl,`impl IntoDiagArg for @name{
    fn full_string(self)->rustc_errors::DiagArgValue{
      let @kind=match self @@arms.into();
      rustc_errors::DiagArgValue::Str(@kind)
    }
  }`,d);
  const arms=parts(inside(a.arms),true).map(p=>{
    const q=read(p,"Self::@id=>@@value"),id=typeName(q.id[0]);
    need(remaining.delete(id),"unmatched argument variant "+id);
    return "            case "+name+"."+id+": return "+JSON.stringify(literal(q.value))+";";
  });
  need(!remaining.size&&arms.length>0,"exhaustive diagnostic argument match");
  return {name,tags:variantTags(scope,name),impl:`export class IntoDiagArgFor${name} {
    static full_string(self:${name}):DiagArgValue {
        switch(self){
${arms.join("\n")}
        }
    }
}`};
}
