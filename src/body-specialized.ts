// A method may exist only on a particular instantiation of the input.
// Keep that restriction in its TS receiver and recheck the indexed Rust
// signature there. A lifetime nested in the concrete argument (List<Tag<'a>>)
// is inferred from its matching type argument.
import type {BodyInference,InferredMethod} from "./body-inference";
import type {BodyObligations,MethodProjection} from "./body-obligations";
import type {Term,Variables} from "./body-values";
import {ensure} from "./body-inputs";

function instance(reader:BodyInference,receiver:Term){
  const nominal=reader.generic(receiver),outer=nominal.args;
  ensure(outer.length>0&&outer.length===receiver.args.length,"missing specialized receiver parameters");
  const regions=new Map<string,Term>(),params:string[]=[];
  for(const [i,t] of receiver.args.entries()){
    const formal=outer[i];
    ensure(!!t.region===!!formal.region,"mismatched receiver parameter");
    if(t.region){
      ensure(t.parameter&&t.name!=="$_"&&t.name!=="$static"&&!regions.has(t.name),"ambiguous receiver lifetime "+t.name);
      regions.set(t.name,formal);
    }
  }
  const bind=(t:Term):Term=>{
    ensure(!t.borrow&&!t.pointee&&!t.container&&!t.projection&&!t.traitKey&&!t.callKind,
      "unsupported specialized argument "+t.name);
    if(t.region){
      if(t.name==="$static")return t;
      ensure(t.parameter&&t.name!=="$_","anonymous specialized lifetime");
      let bound=regions.get(t.name);
      if(!bound){
        let name="$region"+params.length;
        while(params.includes(name)||outer.some(v=>v.name===name))name+="_";
        bound={name,region:true,parameter:true,args:[]};
        regions.set(t.name,bound);
        params.push(name);
      }
      return bound;
    }
    ensure(!t.parameter&&t.binding?.owner.local&&t.def&&t.def.kind!=="trait"&&!t.binding.symbolType&&
      t.def.params.length===t.args.length,"expected concrete nominal argument "+t.name);
    return {...t,args:t.args.map(bind)};
  };
  const args=receiver.args.map(bind);
  ensure(args.some(t=>!!t.binding),"missing concrete receiver argument");
  return {on:{...nominal,args},params};
}

export function specializeInput(reader:BodyInference,proof:BodyObligations,receiver:Term,
    actual:InferredMethod,mutable:boolean,concrete:Variables,provided?:Term[]):MethodProjection{
  const {fn}=actual;
  ensure(!actual.trait&&!actual.impl.trait&&fn.receiver&&!fn.params.length,
    "unsupported specialized method "+fn.name);
  const {on,params}=instance(reader,receiver);
  const formal=reader.method(on,fn.name,{mutable,static:false,strict:true});
  ensure(formal&&formal.fn.receiver&&!formal.trait,"missing specialized method "+fn.name);
  // project() compares owners, impl rows, method rows and actual arguments,
  // then proves the bounds under each of the two substitutions.
  const signature=proof.project(receiver,actual,formal,concrete,provided);
  return {...signature,params,on};
}

// Use a non-distributive test in both directions. Each concrete caller
// supplies only its applicable methods, even for multiple specializations
// of an identically named method. Receiver lifetime slots already have
// binders and are checked by the nested type arguments that mention them.
export function instanceGuard(generic:Term,on:Term,regions:string[],print:(t:Term)=>string){
  const infer=(t:Term):Term=>t.region&&regions.includes(t.name)?{...t,name:"infer "+t.name}:
    t.args.length?{...t,args:t.args.map(infer)}:t;
  const tuple=(args:Term[])=>"["+args.map(print).join(", ")+"]";
  const slots=on.args.filter(t=>!t.region),params=tuple(generic.args.filter(t=>!t.region));
  const pattern=tuple(slots.map(infer)),actual=tuple(slots);
  return params+" extends "+pattern+" ? "+actual+" extends "+params+" ?";
}
