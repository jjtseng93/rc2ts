// Resolve a grouped match against the defining enum. A grouped arm can
// only read fields with the same binding, type and representation. Both
// moves into the stack and argument-list extensions preserve their order.
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {arms,pattern,type Domain} from "./query-patterns";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

type Slots=[fields:string,inputs:string,action:string];
const types:Record<string,Slots>={
  Pat:["I::Ty;I::Pat","@child,@pat","pattern"],
  Array:["I::Ty;Const<I>","@child,@len","array"],
  Slice:["I::Ty","@child","child"],
  RawPtr:["I::Ty;Mutability","@child,_","child"],
  Ref:["Region<I>;I::Ty;Mutability","@lt,@child,_","ref"],
  Alias:["IsRigid;AliasTy<I>","_,@alias","alias_ty"],
  Dynamic:["I::BoundExistentialPredicates;Region<I>","@object,@lt","dynamic"],
  FnDef:["I::FunctionId;ty::Binder<I,I::GenericArgs>","_,@args","bound"],
  Tuple:["I::Tys","@args","types"],
  FnPtr:["ty::Binder<I,FnSigTys<I>>;FnHeader<I>","@sig,@header","signature"],
  UnsafeBinder:["UnsafeBinderInner<I>","@child","unsafe"],
  View:["I::AdtDef;I::GenericArgs;I::Ty","..","panic"],
};
for(const [name,id] of Object.entries({Adt:"AdtDef",Closure:"ClosureId",CoroutineClosure:"CoroutineClosureId",
  Coroutine:"CoroutineId",CoroutineWitness:"CoroutineId"}))types[name]=["I::"+id+";I::GenericArgs","_,@args","args"];
const constants:Record<string,Slots>={
  Value:["I::ValueConst","@value","value"],
  Expr:["I::ExprConst","@expr","expression"],
  Alias:["ty::IsRigid;ty::AliasConst<I>","_,@alias","ct"],
};

function effect(action:string,body:Row,a:Capture){
  function code(source:string,ts:string){
    requireShape(body,source,a);
    return substitute(ts,a);
  }
  switch(action){
    case "skip":return code("","return");
    case "panic":return code("unimplemented!()","return unimplemented()");
    case "child":return code("@stack.push(@child.into());","return @stack.push(k.ty.into())");
    case "ref":return code("@stack.push(@child.into());@stack.push(@lt.into());",`{
    @stack.push(k.ty.into())
    @stack.push(k.lt.into())
    return
}`);
    case "array":return code("@stack.push(@len.into());@stack.push(@child.into());",`{
    @stack.push(k.len.into())
    @stack.push(k.ty.into())
    return
}`);
    case "pattern":return code("@recurse::<@I>(@stack,@pat);@stack.push(@child.into());",`{
    @recurse<@I>(@stack,k.pat)
    @stack.push(k.ty.into())
    return
}`);
    case "alias_ty":case "ct":
      return code("@stack.extend(@alias.args.iter().rev());","return @stack.extend(k."+action+".args.iter().rev())");
    case "args":return code("@stack.extend(@args.iter().rev());","return @stack.extend(k.args.iter().rev())");
    case "bound":return code("@stack.extend(@args.no_bound_vars().unwrap().iter().rev());",
      "return @stack.extend(k.args.no_bound_vars().unwrap().iter().rev())");
    case "types":return code("@stack.extend(@args.iter().rev().map(|@item|@item.into()))",
      "return @stack.extend(k.ts.iter().rev().map(@item=>@item.into()))");
    case "signature":return code("@stack.extend(@sig.skip_binder().inputs_and_output.iter().rev().map(|@item|@item.into()),);",
      "return @stack.extend(k.sig_tys.skip_binder().inputs_and_output.iter().rev().map(@item=>@item.into()))");
    case "unsafe":return code("@stack.push(@child.skip_binder().into());","return @stack.push(k.bound_ty.skip_binder().into())");
    case "value":return code("@stack.push(@value.ty().into())","return @stack.push(k.cv.ty().into())");
    case "expression":return code("@stack.extend(@expr.args().iter().rev())","return @stack.extend(k.expr.args().iter().rev())");
    case "dynamic":{
      const text=code(`@stack.push(@lt.into());
        @stack.extend(@object.iter().rev().filter_map(|@predicate|{
          let (@args,@opt)=match @predicate.skip_binder(){
            ty::ExistentialPredicate::Trait(@tr)=>(@tr.args,None),
            ty::ExistentialPredicate::Projection(@p)=>(@p.args,Some(@p.term)),
            ty::ExistentialPredicate::AutoTrait(_)=>{return None;}
          };
          Some(@args.iter().rev().chain(@opt.map(|@term|match @term.kind(){
            ty::TermKind::Ty(@child)=>@child.into(),
            ty::TermKind::Const(@ct)=>@ct.into(),
          })))
        }).flatten(),);`,`{
    @stack.push(k.lt.into())
    @stack.extend(k.obj.iter().rev().filter_map(@predicate=>{
        let p=@predicate.skip_binder()
        let @args,@opt
        switch(p.tag){
            case ty.ExistentialPredicate.Trait:
                @args=p.tr.args; @opt=None;break
            case ty.ExistentialPredicate.Projection:
                @args=p.args; @opt=Some(p.term);break
            case ty.ExistentialPredicate.AutoTrait:return None
        }
        return Some(@args.iter().rev().chain(map(@opt,@term=>{
            let t=@term.kind()
            switch(t.tag){
                case ty.TermKind.Ty:return t.ty.into()
                case ty.TermKind.Const:return t.ct.into()
            }
        })))
    }).flatten())
    return
}`);
      distinct([a.predicate,a.args,a.opt,a.term,a.stack,"ty","None","Some","map","t","p"]);
      return text;
    }
    default:throw SyntaxError("unsupported stack operation");
  }
}

export function stackArms(row:Row,domain:Domain,names:Capture,mark:()=>Row){
  const table=domain.path==="ty"?types:constants,left=new Set(domain.variants.keys());
  const planned:Row[]=[];
  for(const arm of arms(row)){
    const a={...names},labels:Row=[];
    let action="";
    for(const pat of arm.patterns){
      const {name,names:fields}=pattern(pat,domain),entry=domain.variants.get(name)!;
      need(left.delete(name),"duplicate stack variant "+name);
      const slots=Object.hasOwn(table,name)?table[name]:undefined;
      if(slots){
        const [payload,params]=slots;
        need(entry.tuple?.map(field=>field.join("")).join(";")===payload,"stack fields "+name);
        requireShape(pat,domain.path+"::"+name+"("+params+")",a);
        distinct([a.stack,...fields.map(f=>f.name)]);
      }else need(!fields.length,"unexpected stack bindings "+name);
      const op=slots?.[2]??"skip";
      need(!action||action===op,"mixed stack actions");
      action=op;
      if(op==="panic")labels.push(...mark());
      labels.push("case "+domain.path.replaceAll("::",".")+"."+name+":");
    }
    const code=effect(action,arm.body,a),last=labels.pop();
    planned.push([...labels,last+code]);
  }
  need(!left.size,"incomplete kind traversal");
  return planned.flat().map(line=>line.split("\n").map(t=>"                "+t).join("\n")).join("\n");
}
