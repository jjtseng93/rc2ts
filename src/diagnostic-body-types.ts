// Types used at the boundary between handwritten diagnostic code and
// expanded trait methods. Terms retain ownership and borrow information.
import {bodyDeclaration,type Field,type FnItem,type Item,type EnumItem} from "./body-declarations";
import {BodyLocations} from "./body-location";
import {readPattern} from "./body-pattern";
import {StandardBindings} from "./body-standard-bindings";
import {borrowed,ident,term,unit,variables,type Signature,type Term,type Variables,type FieldAccess} from "./body-values";
import type {BodyType} from "./body-type";
import type {DiagnosticSchema} from "./diagnostic-schema";
import {definition} from "./expansion-bridge";
import {metadataAttribute} from "./item-attributes";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import type {Use} from "./use";
import {need} from "./traversal-model";

const roles=new Map<string,[string,string]>([
  ["Session",["struct","rustc_session::session"]],["ParseSess",["struct","rustc_session::parse"]],
  ["Symbol",["struct","rustc_span::symbol"]],["Span",["struct","rustc_span::span_encoding"]],
  ["Diag",["struct","rustc_errors::diagnostic"]],["DiagCtxtHandle",["struct","rustc_errors"]],
  ["MultiSpan",["struct","rustc_error_messages"]],["DiagMessage",["enum","rustc_error_messages"]],
  ["GateIssue",["enum","rustc_feature"]],["LitError",["enum","rustc_ast::util::literal"]],
  ["ErrorGuaranteed",["struct","rustc_span"]],["Level",["enum","rustc_errors"]],
]);
const scoped=new Set(["Session","ParseSess","Diag","DiagCtxtHandle","StashedDiag","EmittingDiag"]);
export type DiagnosticTerm=Term&{sink?:"EmittingDiag"|"StashedDiag";lifetime?:string};
export const sink=(t:Term):DiagnosticTerm["sink"]=>(t as DiagnosticTerm).sink;
export const atSink=(t:Term,sink:DiagnosticTerm["sink"]):DiagnosticTerm=>({...t,sink});

export class DiagnosticBindings extends StandardBindings{
  readonly tracked=new Set<FnItem>();
  readonly locations:BodyLocations;
  readonly owners=new WeakMap<Variables,FnItem>();
  readonly resolved=new Set<string>();
  readonly env=new Set<string>();
  readonly keys=new Set<string>();
  readonly calls=new Set<string>();
  readonly codes=new Set<string>();
  readonly featureNames=new Set<string>();
  readonly lints=new Set<string>();
  readonly manual=new Set<string>();
  readonly methodsOn=new Map<string,Map<string,Signature>>();
  readonly callbacks=new Set<string>();
  readonly registrants=new Set<FnItem>();
  readonly classes=new Set<string>();
  readonly sessionImports=new Set<string>();
  readonly apiImports=new Set<string>();
  readonly itemsByName=new Map<string,EnumItem>();
  readonly slots=new Map<Field,string>();
  constructor(ctx:RecordIndex,items:Item[],source:string,readonly model:DiagnosticSchema){
    super(ctx,items);
    this.locations=new BodyLocations(ctx.sourcePath,source);
    for(const d of items){
      if(d.kind==="fn")this.registrants.add(d);
      if(d.kind==="impl")for(const f of d.items)if(f.kind==="fn")this.registrants.add(f);
    }
  }
  // The positional constructor is the public contract. Give each slot
  // a descriptive property when the source destructures it consistently.
  // Keep scalar and object slots distinct across the entire enum.
  private tupleSlots(item:EnumItem){
    const choices=new Map<Field,Set<string>>();
    for(const f of this.registrants)for(const statement of f.body??[]){
      if(statement.kind!=="expr"||statement.value.kind!=="match")continue;
      for(const arm of statement.value.arms){
        const p=readPattern(arm.pattern);
        if(p.kind!=="ctor"||p.path.segments.length!==2||p.path.segments[0]!==item.name)continue;
        const variant=item.cases.find(d=>d.name===p.path.segments[1]);
        if(!variant||p.items.length!==variant.fields.length)continue;
        p.items.forEach((binding,i)=>{
          if(binding.kind!=="binding")return;
          const field=variant.fields[i],names=choices.get(field)??new Set<string>();
          names.add(ident(binding.name));
          choices.set(field,names);
        });
      }
    }
    const types=new Map<string,string>();
    for(const v of item.cases){
      const used=new Set(["tag","constructor","__proto__"]);
      for(const [i,field] of v.fields.entries()){
        const choicesForField=choices.get(field),ty=field.type.row.join("");
        let key=choicesForField?.size===1?[...choicesForField][0]:"";
        const reserved=()=>used.has(key)||types.has(key)&&types.get(key)!==ty;
        if(!key||reserved())key=(field.type.row.at(-1)??"field")+"_"+i;
        while(reserved())key="$"+key;
        used.add(key);
        types.set(key,ty);
        this.slots.set(field,key);
      }
    }
  }
  check(name:string){
    if(this.resolved.has(name))return;
    const role=roles.get(name);
    need(role&&!this.local.has(name),"unrecognized diagnostic role "+name);
    const owner=definition(this.ctx.scope,name,...role);
    if(name==="Session"||name==="ParseSess")signature(owner,"pub fn dcx(&self)->DiagCtxtHandle<'_>");
    if(name==="Symbol")signature(owner,"pub fn as_str(&self)->&str");
    if(name==="LitError"){
      const d=owner.source().items.get(name);
      need(d?.vis==="pub","unavailable diagnostic error enum");
      const item=bodyDeclaration(d);
      need(item.kind==="enum"&&!item.params.length&&!item.predicates.length&&
        item.cases.every(a=>a.form==="tuple"&&!a.discriminant&&!a.attrs.length&&a.fields.every(f=>
          !f.attrs.length&&["&'staticstr","Symbol","u32"].includes(f.type.row.join("")))),
        "invalid literal error enum");
      definition(owner,"Symbol","struct","rustc_span::symbol");
      need(owner.primitive("str")&&owner.primitive("u32"),"invalid literal error fields");
      this.itemsByName.set(name,item);
      this.tupleSlots(item);
    }
    this.resolved.add(name);
  }
  role(name:string):Term{
    this.check(name);
    return {...term(name),def:this.itemsByName.get(name)};
  }
  protected override consumedGlob(u:Use){
    return u.path.join("::")==="rustc_errors::codes"&&this.codes.size>0&&
      [...this.codes].every(id=>this.ctx.scope.find([id])?.owner.id==="rustc_errors::codes");
  }
  reference(receiver:string){
    need(this.lints.size&&/^[A-Za-z_]\w*\.reason$/.test(receiver),"unverified lint reason");
    const owner=this.ctx.scope.find([[...this.lints][0]])!.owner.parent?.();
    signature(owner,`pub fn reference(&self)->String{match self{
      Self::FutureReleaseSemanticsChange(release_fcw)|Self::FutureReleaseError(release_fcw)|Self::Custom(_,release_fcw)=>release_fcw.to_string(),`);
    const t=owner!.source().tokens,at=t.findIndex((v,i)=>v==="ReleaseFcw"&&t[i-1]==="for"&&t[i-2]==="Display");
    const token=t[t.indexOf("write",at)+5];
    const fmt=stringToken(token);
    need(at>0&&fmt&&fmt.includes("{issue_number}")&&!/[{}]/.test(fmt.replaceAll("{issue_number}","")),"unsupported release reference");
    signature(owner,`impl Display for ReleaseFcw{fn fmt(&self,f:&mut std::fmt::Formatter<'_>)->std::fmt::Result{
      let issue_number=self.issue_number;
      write!(f,${token})
    }}`);
    const issue=receiver+".FutureReleaseError.issue_number";
    const rendered=fmt.split("{issue_number}").map(s=>JSON.stringify(s)).join(" + "+issue+" + ");
    return '("FutureReleaseError" in '+receiver+" ? "+rendered+" : "+this.helper("unreachable")+"())";
  }
  override resolve(t:BodyType|undefined,vars:Variables,scope=this.ctx.scope):Term{
    if(!t)return unit;
    if(t.row.join("")==="NonZero<u32>"){
      need(scope.primitive("u32")&&scope.find(["NonZero"])?.external==="core::num::nonzero::NonZero",
        "invalid issue number");
      return term("NonZero",term("u32"));
    }
    if(t.kind==="impl"){
      const b=t.bounds[0];
      need(t.bounds.length===1&&b.kind==="trait"&&b.path.segments.join("")==="Into"&&
        b.path.args.length===1&&b.path.args[0].length===1&&scope.prelude("Into"),"unsupported opaque parameter");
      const arg=b.path.args[0][0],name=arg.row[0];
      need(arg.row.length===1&&(name==="MultiSpan"||name==="DiagMessage")&&t.row.join("")==="implInto<"+name+">",
        "unverified Into parameter");
      return term("Into",this.role(name));
    }
    if(t.kind==="reference"&&t.target.kind==="path"&&roles.has(t.target.row[0])){
      need(!t.lifetime||t.lifetime==="_"||vars.has("$"+t.lifetime),"unbound input lifetime");
      return borrowed(this.resolve(t.target,vars,scope),t.mutable?"mut":"shared");
    }
    if(t.kind==="path"&&roles.has(t.row[0])){
      const name=t.row[0];
      need(scope===this.ctx.scope&&(["Diag","DiagCtxtHandle"].includes(name)?
        t.row.length===5&&t.row[1]==="<"&&t.row[2]==="'"&&t.row[4]===">"&&
          (t.row[3]==="_"||vars.has("$"+t.row[3])):t.row.length===1),"invalid input "+t.row.join(""));
      const role:DiagnosticTerm=this.role(name);
      if(t.row.length===5&&t.row[3]!=="_")role.lifetime="$"+t.row[3];
      return role;
    }
    return super.resolve(t,vars,scope);
  }
  override spelling(t:Term):string{
    if(sink(t)){
      this.sessionImports.add(sink(t)!);
      return sink(t)+"<$a>";
    }
    if(t.name==="NonZero"){
      this.apiImports.add("NonZero");
      this.apiImports.add("u32");
      return "NonZero<u32>";
    }
    if(t.name==="Into"){
      this.sessionImports.add("Into");
      return "Into<"+this.spelling(t.args[0])+">";
    }
    if(t.name==="Loc"){
      this.apiImports.add("Loc");
      return "Loc";
    }
    if(roles.has(t.name)||t.name==="EmittingDiag"||t.name==="StashedDiag"){
      const api=["Span","MultiSpan","Diag","DiagCtxtHandle","Level"].includes(t.name);
      (api?this.apiImports:this.sessionImports).add(t.name);
      return t.name+(scoped.has(t.name)?"<"+((t as DiagnosticTerm).lifetime??"$a")+">":"");
    }
    if(this.model.records.has(t.name)||this.manual.has(t.name))return t.name;
    return super.spelling(t);
  }
  override signature(fn:FnItem,outer?:Variables):Signature{
    if(!this.registrants.has(fn)){
      const sig=super.signature(fn,outer);
      this.owners.set(sig.vars,fn);
      return sig;
    }
    need(!fn.modifiers.length&&!fn.predicates.length&&!fn.variadic&&fn.body&&!fn.params.length,
      "unsupported diagnostic function signature "+fn.name);
    for(const a of fn.attrs){
      if(a.join("")==="track_caller"){
        need(!this.tracked.has(fn),"duplicate track_caller");
        this.tracked.add(fn);
      }else need(metadataAttribute(a),"unsupported diagnostic function attribute");
    }
    const vars=variables(fn,outer),args=fn.args.map(a=>this.resolve(a.type,vars)),result=this.resolve(fn.result,vars);
    this.owners.set(vars,fn);
    const roots=args.filter(t=>t.name==="Session"||t.name==="ParseSess");
    need(roots.length<=1,"ambiguous diagnostic session lifetime");
    if(roots.length)need(roots[0].borrow==="shared","session reference required");
    const context=outer?.has("Self")&&args[0]?.name==="DiagCtxtHandle";
    if(result.name==="Diag")need(roots.length||context,"unbound diagnostic context lifetime");
    const sig:Signature={fn,vars,args,result:result.name==="Diag"&&roots[0]?.name==="ParseSess"?
      atSink(result,"EmittingDiag"):result};
    if(roots.length||context)sig.inputRegions=[(result as DiagnosticTerm).lifetime??"$a"];
    return sig;
  }
  override field(t:Term,key:string,fields?:Field[]):FieldAccess{
    const simple=(name:string)=>({name:key,type:term(name)});
    if(t.name==="Session"){
      if(key==="opts")return simple("Options");
      if(key==="unstable_features")return simple("UnstableFeatures");
    }
    if(t.name==="Options"&&key==="unstable_opts")return simple("UnstableOptions");
    if(t.name==="UnstableOptions"&&key==="ui_testing")return simple("bool");
    if(t.name==="Lint"){
      if(key==="desc")return {name:key,type:borrowed(term("str"),"shared")};
      if(key==="future_incompatible")return {name:key,type:term("Option",term("FutureIncompatibleInfo"))};
    }
    if(t.name==="FutureIncompatibleInfo"&&key==="reason")return simple("FutureIncompatibilityReason");
    if(t.name==="LitError"&&fields){
      const f=fields.find(f=>f.name===key);
      need(f,"unknown literal field");
      need(this.slots.has(f),"missing literal projection");
      return {name:this.slots.get(f),type:this.resolve(f.type,new Map())};
    }
    return super.field(t,key,fields);
  }
}
