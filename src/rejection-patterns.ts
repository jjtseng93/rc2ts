import {inside,read} from "./choice-head";
import {parts,top} from "./fragment";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import type {Patterns} from "./type-patterns";

export type Notes=(indent:number,...anchor:string[])=>string;

// A branch ending in a block may omit its comma. In particular, commas
// inside the nested right-hand match never separate left-hand variants.
export function* arms(block:Row){
  const t=inside(block);
  for(let i=0;i<t.length;){
    const arrow=top(t,"=>",i),start=arrow+1;
    need(arrow>i&&start<t.length,"pattern arm");
    const brace=t[start]==="match"?top(t,"{",start):start;
    const end=t[brace]==="{"?groupEnd(t,brace):top(t,",",start);
    need(end>start,"arm expression");
    yield {pattern:t.slice(i,arrow),expr:t.slice(start,end)};
    i=end+Number(t[end]===",");
  }
}

export function shape(pattern:Row,kinds:Patterns){
  const name=pattern[2],fields=kinds.get(name);
  need(fields&&pattern[0]==="ty"&&pattern[1]==="::","type pattern "+name);
  const args=pattern.length>3?parts(inside(pattern.slice(3),"(")):[];
  const rest=args.at(-1)?.join("")==="..";
  if(rest)args.pop();
  need(rest?args.length<=fields.length:args.length===fields.length,"type pattern arity "+name);
  const names=args.map((arg,i)=>{
    need(arg.length===1,"simple payload");
    return arg[0]==="_"?"_"+i:typeName(arg[0]);
  });
  need(new Set(names).size===names.length,"payload shadow");
  return {name,names,slots:fields.map(f=>f.name)};
}

function convert(name:string,expr:Row,names:Row,slots:Row,tags:Map<string,string>,simplify:string){
  const t=expr[0]==="{"?inside(expr):expr;
  if(t[0]==="None"){read(t,"None");return "None";}
  if(t[0]===simplify){
    read(t,simplify+"(cx,ty,treat_params)");
    need(names[0]==="ty"&&slots[0]==="ty","recursive type");
    return simplify+"(cx,ty,treat_params)";
  }
  if(t[0]==="Some"){
    const payload=inside(t.slice(1),"("),target=payload[2],result=tags.get(target);
    need(result!==undefined,"unknown result "+target);
    const ctor="SimplifiedType::"+target;
    const out="Some(SimplifiedType."+target;
    if(result===""){
      read(payload,ctor);
      return out+")";
    }
    const arg=inside(payload.slice(3),"("),index=names.indexOf(arg[0]);
    need(payload[0]==="SimplifiedType"&&payload[1]==="::"&&index>=0,"tuple argument");
    const slot=slots[index],source=names[index];
    const expressions:Record<string,[string,string]>={
      def:["DefId",".def_id().into()"],id:["DefId",".into()"],ts:["usize",".len()"],sig:["usize",".skip_binder().inputs().len()"],
      mut:["Mutability",""],int:["ty.IntTy",""],uint:["ty.UintTy",""],float:["ty.FloatTy",""],
    };
    const op=expressions[slot];
    need(op&&result===op[0],"constructor type "+target);
    read(arg,source+op[1]);
    return out+"("+source+op[1]+"))";
  }
  if(name==="Dynamic"){
    read(t,`match trait_info.principal_def_id(){
      Some(principal_def_id) if !cx.trait_is_auto(principal_def_id)=>{Some(SimplifiedType::Trait(principal_def_id.into()))}
      _=>Some(SimplifiedType::MarkerTraitObject),
    }`);
    need(names[0]==="trait_info"&&tags.get("Trait")==="DefId"&&tags.get("MarkerTraitObject")==="","trait object tags");
    return `{
            const principal_def_id=trait_info.principal_def_id();
            if(principal_def_id!==None&&!cx.trait_is_auto(principal_def_id)){
                return Some(SimplifiedType.Trait(principal_def_id.into()))
            }
            return Some(SimplifiedType.MarkerTraitObject)
        }`;
  }
  need(tags.get("Placeholder")==="","placeholder tag");
  if(name==="Param"){
    read(t,"match treat_params{TreatParams::AsRigid=>Some(SimplifiedType::Placeholder),TreatParams::InstantiateWithInfer=>None,}");
    return `{
            switch(treat_params){
                case TreatParams.AsRigid:return Some(SimplifiedType.Placeholder);
                case TreatParams.InstantiateWithInfer:return None;
            }
        }`;
  }
  need(name==="Alias","unknown constructor expression");
  read(t,`match treat_params{
    TreatParams::AsRigid if !ty.has_non_region_infer()||cx.next_trait_solver_globally()=>{Some(SimplifiedType::Placeholder)}
    TreatParams::AsRigid|TreatParams::InstantiateWithInfer=>None,
  }`);
  return `{
            if(treat_params===TreatParams.AsRigid&&(!t.has_non_region_infer()||cx.next_trait_solver_globally())){
                return Some(SimplifiedType.Placeholder)
            }
            return None;
        }`;
}

export function mappedArms(block:Row,kinds:Patterns,tags:Map<string,string>,simplify:string,notes:Notes){
  const out:Row=[],seen=new Set<string>();
  for(const arm of arms(block))for(const pattern of parts(arm.pattern,"|")){
    const {name,names,slots}=shape(pattern,kinds);
    need(!seen.has(name),"duplicate type arm");
    seen.add(name);
    const value=convert(name,arm.expr,names,slots,tags,simplify);
    out.push(notes(8,"ty","::",name)+"        [ty."+name+"]:("+names.join(",")+")=>"+value+",");
  }
  need(seen.size===kinds.size,"non-exhaustive type pattern");
  return out.join("\n");
}

export function selected(row:Row,kinds:Patterns){
  const options=parts(row,"|").map(pattern=>{
    const {name,names}=shape(pattern,kinds);
    need(names.every(n=>/^_\d+$/.test(n)),"nonbinding pattern");
    return name;
  });
  need(new Set(options).size===options.length,"duplicate pattern");
  return options;
}
export function cases(names:Row){return names.map(name=>"case ty."+name+":").join("");}

// In a product comparison, a failed right-hand match returns false *before*
// evaluating the guarded expression. Bind each payload just once per arm.
function compare(arm:{pattern:Row;expr:Row},kinds:Patterns){
  const lhs=shape(arm.pattern,kinds);
  const inner=read(arm.expr,"match rhs.kind() @@nested");
  const [yes,no,...other]=arms(inner.nested);
  need(yes&&no&&!other.length,"right hand comparison");
  read(no.pattern,"_");read(no.expr,"false");
  const rhs=shape(yes.pattern,kinds);
  need(lhs.name===rhs.name&&lhs.names.length===rhs.names.length,"same type constructor");
  const fields=(ns:Row)=>ns.flatMap((n,i)=>/^_\d+$/.test(n)?[]:[lhs.slots[i]+":"+n]).join(",");
  const left=fields(lhs.names),right=fields(rhs.names);
  const test=inside(yes.expr);
  const match=(slots:string,params:string,body:string)=>{
    const l=params.replaceAll("$","lhs"),r=params.replaceAll("$","rhs");
    need(lhs.slots.join()===slots&&left===l&&right===r,"typed pair "+lhs.name);
    read(test,body);
  };
  let expression:string;
  const recurse="self.types_may_unify_inner(lhs_ty,rhs_ty,depth)";
  const parameters="self.args_may_unify_inner(lhs_args,rhs_args,depth)";
  const zip="lhs.len()==rhs.len()&&iter::zip(lhs.iter(),rhs.iter()).all(|(lhs,rhs)|self.types_may_unify_inner(lhs,rhs,depth))";
  let prefix="";
  switch(lhs.slots.join()){
    case "reg,ty,mut":case "ty,mut":
      expression="lhs_mutbl==rhs_mutbl&&"+recurse;
      match(lhs.slots.join(),"ty:$_ty,mut:$_mutbl",expression);break;
    case "def,args":
      expression="lhs_def==rhs_def&&"+parameters;
      match("def,args","def:$_def,args:$_args",expression);break;
    case "ty,len":
      expression=recurse+"&&self.consts_may_unify_inner(lhs_len,rhs_len)";
      match("ty,len","ty:$_ty,len:$_len",expression);break;
    case "ts":expression=zip;match("ts","ts:$",expression);break;
    case "sig,hdr":
      expression="lhs_hdr==rhs_hdr&&"+zip.replaceAll("lhs.","lhs_sig_tys.").replaceAll("rhs.","rhs_sig_tys.");
      prefix="let lhs_sig_tys=lhs_sig_tys.skip_binder().inputs_and_output;let rhs_sig_tys=rhs_sig_tys.skip_binder().inputs_and_output;";
      match("sig,hdr","sig:$_sig_tys,hdr:$_hdr",prefix+expression);break;
    case "id,ba":
      expression="lhs_def_id==rhs_def_id&&self.args_may_unify_inner(lhs_args.no_bound_vars().unwrap(),rhs_args.no_bound_vars().unwrap(),depth,)";
      match("id,ba","id:$_def_id,ba:$_args",expression);break;
    case "id,args":
      expression="lhs_def_id==rhs_def_id&&"+parameters;
      match("id,args","id:$_def_id,args:$_args",expression);break;
    case "ub":
      expression="self.types_may_unify_inner(lhs_ty.skip_binder(),rhs_ty.skip_binder(),depth)";
      match("ub","ub:$_ty",expression);break;
    default:throw SyntaxError("unsupported product "+lhs.name);
  }
  const shadow=(fields:string)=>prefix?fields.replace("_sig_tys","_sig"):fields;
  return `          case ty.${lhs.name}:{
             let {${shadow(left)}}=l;
             if(r.tag===ty.${rhs.name}){
               let {${shadow(right)}}=r;
               ${prefix.replaceAll("_sig_tys.skip","_sig.skip")}return ${expression.replaceAll("==","===").replaceAll("::",".").replace("|(lhs,rhs)|","(lhs,rhs)=>")};
             }else return false;
          }`;
}

export function comparedArms(block:Row,kinds:Patterns,notes:Notes){
  const out:Row=[],seen=new Set<string>();
  let nonrigid=false;
  for(const arm of arms(block)){
    const pattern=arm.pattern,name=pattern[2];
    if(nonrigid){
      read(pattern,"ty::Alias(ty::IsRigid::No,_)");read(arm.expr,"true");nonrigid=false;continue;
    }
    const names=pattern.includes("|")?selected(pattern,kinds):[name];
    for(const k of names){need(kinds.has(k)&&!seen.has(k),"unique type pattern "+k);seen.add(k);}
    const start=notes(10,"ty","::",name);
    if(arm.expr[0]==="match"){out.push(start+compare(arm,kinds));continue;}
    const rule=(p:string,body:string,code:string)=>{
      read(pattern,p);read(arm.expr,body);out.push(start+"          "+cases(names)+code);
    };
    if(names.length>1){
      read(arm.expr,"lhs==rhs");out.push(start+"          "+cases(names)+"return lhs===rhs;");continue;
    }
    switch(name){
      case "Param":rule("ty::Param(lhs)","{INSTANTIATE_LHS_WITH_INFER||match rhs.kind(){ty::Param(rhs)=>lhs==rhs,_=>false,}}",
        "return self.INSTANTIATE_LHS_WITH_INFER||r.tag===ty.Param&&l.pm===r.pm;");break;
      case "Placeholder":rule("ty::Placeholder(lhs)","{matches!(rhs.kind(),ty::Placeholder(rhs) if lhs==rhs)}",
        "return r.tag===ty.Placeholder&&l.ph===r.ph;");break;
      case "Infer":rule("ty::Infer(var)","self.var_and_ty_may_unify(var,rhs)","return self.var_and_ty_may_unify(l.inf,rhs);");break;
      case "Alias":
        rule("ty::Alias(ty::IsRigid::Yes,lhs_alias)",`{INSTANTIATE_LHS_WITH_INFER||match rhs.kind(){
          ty::Alias(ty::IsRigid::Yes,rhs_alias)=>{lhs_alias.kind==rhs_alias.kind&&self.args_may_unify_inner(lhs_alias.args,rhs_alias.args,depth)}
          _=>false,
        }}`,`{
            let {rigid:is_rigid,alias:lhs_alias}=l;
            if(is_rigid===ty.IsRigid.Yes){
              if(self.INSTANTIATE_LHS_WITH_INFER)return true;
              if(r.tag===ty.Alias&&r.rigid===ty.IsRigid.Yes){
                let {alias:rhs_alias}=r;
                return lhs_alias.kind===rhs_alias.kind&&self.args_may_unify_inner(lhs_alias.args,rhs_alias.args,depth);
              }
              return false;
            }
            return true;
          }`);
        nonrigid=true;break;
      case "Slice":case "Pat":
        rule("ty::"+name+"(lhs_ty"+(name==="Pat"?",_":"")+")","{matches!(rhs.kind(),ty::"+name+"(rhs_ty"+(name==="Pat"?",_":"")+") if self.types_may_unify_inner(lhs_ty,rhs_ty,depth))}",
          "return r.tag===ty."+name+"&&self.types_may_unify_inner(l.ty,r.ty,depth);");break;
      case "Dynamic":rule("ty::Dynamic(lhs_preds,..)","{matches!(rhs.kind(),ty::Dynamic(rhs_preds,..) if lhs_preds.principal_def_id()==rhs_preds.principal_def_id())}",
        "{let {pr:lhs_preds}=l;return r.tag===ty.Dynamic&&lhs_preds.principal_def_id()===r.pr.principal_def_id()}");break;
      case "Bound":case "Error":rule("ty::"+name+"(..)","true","return true;");break;
      case "View":rule("ty::View(..)","unimplemented!()","return unimplemented();");break;
      default:throw SyntaxError("unknown comparison "+name);
    }
  }
  need(!nonrigid&&seen.size===kinds.size,"non-exhaustive comparison");
  return out.join("\n");
}
