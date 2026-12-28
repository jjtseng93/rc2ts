// Resolve repeated bound-name matches once, with one static callback site
// per source match. Tuple patterns preserve source order and the wildcard
// in the last arm, including the partially named cases.
import {basename} from "node:path";
import {bind,inside,print,read} from "./choice-head";
import {variantDiagnostic} from "./diagnostic-variants";
import {distinct,sections} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {reportInputs} from "./region-report-inputs";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

function boundMatch(group:Row,span:string,symbol:string,name:string,site:string){
  const v=read(inside(group),`
    ty::BoundRegionKind::Named(@id)=>{
      (Some(self.tcx().def_span(@id)),Some(self.tcx().item_name(@id)))
    }
    ty::BoundRegionKind::Anon|ty::BoundRegionKind::ClosureEnv=>(None,None),
    ty::BoundRegionKind::NamedForPrinting(_)=>{bug!(@@message)}`);
  const msg=stringToken(v.message[0]);
  need(msg!==undefined&&!/[{}]/.test(msg),"literal placeholder panic");
  distinct([v.id[0],"self","Some","pair"]);
  return print(v,`    let {a:${span},b:${symbol}}=${site}(${name},
        ty.BoundRegionKind.Named,(@id)=>pair(Some(self.tcx().def_span(@id)),Some(self.tcx().item_name(@id))),
        ty.BoundRegionKind.Anon,()=>pair(None,None),
        ty.BoundRegionKind.ClosureEnv,()=>pair(None,None),
        ty.BoundRegionKind.NamedForPrinting,()=>bug(`)+JSON.stringify(msg)+`),
    );`;
}

function arms(row:Row,span:string,vars:Map<string,string>,diag:string,variants:Map<string,Map<string,string>>){
  const code:Row=[];
  function constructor(expr:Row,bound:Set<string>){
    const a=read(expr,diag+"::@variant @@fields"),key=typeName(a.variant[0]);
    const fields=new Map(variants.get(key));
    need(fields.size,"known diagnostic variant");
    const values=parts(inside(a.fields),true).map(f=>{
      const id=typeName(f[0]),type=fields.get(id);
      need(fields.delete(id),"known field "+id);
      if(type==="null"){read(f,"@id:()");return id+":null";}
      need(f.length===1&&(id===span?type==="Span":bound.has(id)&&vars.get(id)===type),"incompatible diagnostic field "+id);
      return id;
    });
    need(!fields.size,"all diagnostic fields supplied");
    return diag+"."+key+"({"+values.join(",")+"})";
  }
  let i=0;
  while(row[i]==="("){
    const end=groupEnd(row,i);
    need(row[end]==="=>"&&row[end+1]==="{","tuple case");
    const tests=parts(row.slice(i+1,end-1),true);
    need(tests.length===vars.size,"matching tuple arity");
    const bound=new Set<string>(),checks:Row=[];
    for(const [pos,id] of [...vars.keys()].entries()){
      if(bind(tests[pos],"_"))continue;
      read(tests[pos],"Some("+id+")");
      bound.add(id);checks.push("isSome("+id+")");
    }
    need(checks.length,"nonempty pattern");
    i=groupEnd(row,end+1);
    code.push(checks.join("&&")+"?\n        "+constructor(row.slice(end+2,i-1),bound)+":");
    if(row[i]===",")i++;
  }
  const fallback=read(row.slice(i),"_=>@@@value,");
  code.push(constructor(fallback.value,new Set()));
  return code.join("\n        ");
}

export function regionReports(tokens:Row,index?:()=>RecordIndex){
  if(!index||!["ConcreteFailure","NamedForPrinting","RelateRegionParamBound","RePlaceholder","create_err"].every(k=>tokens.includes(k)))return;
  const {header,imports,items,footer}=sections(tokens);
  const a=bind(imports,`
    use rustc_data_structures::intern::Interned;
    use rustc_errors::Diag;
    use rustc_middle::ty::{self,RePlaceholder,Region};
    use rustc_span::bug;
    use crate::diagnostics::@diagnostic;
    use crate::error_reporting::infer::nice_region_error::@owner;
    use crate::infer::{RegionResolutionError,SubregionOrigin};
  `);
  if(!a)return;
  need(items.length===1,"one reporting impl");
  const b=read(items[0].body,`
    impl<'@life> @owner<'_,'@life>{
      pub(super) fn @report(&self)->Option<Diag<'@life>>{
        match &self.error{
          Some(RegionResolutionError::ConcreteFailure(
            SubregionOrigin::RelateRegionParamBound(@span,_),
            Region(Interned(RePlaceholder(ty::Placeholder{bound:ty::BoundRegion{kind:@sub,..},..}),_,)),
            Region(Interned(RePlaceholder(ty::Placeholder{bound:ty::BoundRegion{kind:@sup,..},..}),_,)),
          ))=>{
            let @span=*@span;
            let (@first,@left)=match *@sub @@lhs;
            let (@second,@right)=match *@sup @@rhs;
            let @diag=match (@first,@second,@left,@right) @@cases;
            Some(self.tcx().dcx().create_err(@diag))
          }
          _=>None,
        }
      }
    }`,a);
  const [span,sub,sup,first,second,left,right,diagnostic,owner]=[b.span,b.sub,b.sup,b.first,b.second,b.left,b.right,b.diagnostic,b.owner].map(r=>typeName(r[0]));
  const sites=["matchSub","matchSup"];
  distinct([span,sub,sup,first,second,left,right,diagnostic,owner,b.diag[0],b.report[0],b.life[0],...sites,
    "ty","RePlaceholder","pair","bug","Some","None","Option","isSome","Diag","RegionResolutionError","SubregionOrigin","error","self"]);
  const ctx=index(),family=variantDiagnostic(ctx,diagnostic);
  const value=arms(inside(b.cases),span,new Map([[first,"Span"],[second,"Span"],[left,"Symbol"],[right,"Symbol"]]),diagnostic,family.result);
  reportInputs(ctx,owner,family.provider,family.derive,sites);
  return [...header,`import { bug } from "@rc2ts/compat";
import type { Diag } from "${family.provider}";
import { ty, RePlaceholder, pair, matchSub, matchSup, Some, None, Option, isSome, ${owner}, RegionResolutionError, SubregionOrigin } from "./${basename(ctx.scope.file,".rs")}.api";
import { ${diagnostic} } from "${family.spec}";`,
    ...items[0].docs,...items[0].comments,print(b,`export function @report<@life>(self:@owner<@life>):Option<Diag<@life>>{
    let error=self.error;
    if(error?.kind!==RegionResolutionError.ConcreteFailure ||
       error.origin.kind!==SubregionOrigin.RelateRegionParamBound ||
       error.sub[0].kind!==RePlaceholder || error.sup[0].kind!==RePlaceholder) return None;
    let {${span==="span"?"span":"span:@span"}}=error.origin,@sub=error.sub[0].bound.kind,@sup=error.sup[0].bound.kind;`),
    boundMatch(b.lhs,first,left,sub,sites[0]),boundMatch(b.rhs,second,right,sup,sites[1]),
    "    let "+b.diag[0]+"="+value+";",
    print(b,"    return Some(self.tcx().dcx().create_err(@diag))"),"}",...footer,""].join("\n");
}
