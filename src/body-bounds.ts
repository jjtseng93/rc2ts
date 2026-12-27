// Generic arguments of a method belong to the method, independently of
// the trait and the implementation's lifetime or type parameters.
import {ensure,readType,type BodyInputs} from "./body-inputs";
import {parameters,sameBinding,type Vars} from "./input-shapes";
import {metadataAttribute} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {memberName,pathAt,recordFields,typeName} from "./record-fields";
import type {RecordBinding,RecordScope} from "./record-index";
import {implementations} from "./receiver-inputs";
import {equal,formals,members,method,region,subst,ty,types,type Type,type Method} from "./receiver-types";

export function bindMethod(scope:RecordScope,fn:Method,outer:Vars){
  const env=parameters(fn.generics,outer);
  const params=fn.generics.map(p=>{
    const key=region(p);
    if(p.length===(p[0]==="'"?2:1))return {key};
    const bound=pathAt(p,2),trait=scope.find(bound.path);
    ensure(p[1]===":"&&bound.end===p.length&&trait?.kind==="trait"&&trait.owner.local&&
      !formals(trait).params.length,"unsupported method bound "+p.join(""));
    env.bounds.set(key,{trait,args:[],bindings:new Map()});
    return {key,trait,path:bound.path};
  });
  return {env,params};
}
type Bound=ReturnType<typeof bindMethod>;
export function checkMethod(expected:Bound,actual:Bound){
  ensure(expected.params.length===actual.params.length,"method arity");
  for(const [i,p] of expected.params.entries()){
    const q=actual.params[i];
    ensure(p.key.startsWith("$")===q.key.startsWith("$")&&
      (p.trait?sameBinding(q.trait,p.trait):!q.trait),"method bounds");
    expected.env.types.set(p.key,ty(q.key));
  }
}
export function methodParams(bound:Bound,view:BodyInputs,local:boolean){
  return bound.params.map(p=>{
    if(!p.trait)return p.key;
    const target=local?view.use(p.path,p.trait):view.internal(ty(p.trait.name,[],p.trait));
    return p.key+" extends "+target;
  });
}

export function traitDispatch(view:BodyInputs,b:RecordBinding,required:Map<string,Method>){
  // Keep the input method on the receiver. Check its declared trait
  // implementation, argument identities and each caller-supplied bound.
  ensure(!formals(b).params.length,"generic dispatch requires a concrete trait");
  return (base:Type,key:string,values:Type[],vars:Vars)=>{
    const owner=base.binding,spec=required.get(key);
    ensure(owner&&spec&&!base.args.length&&spec.receiver==="shared","unsupported trait call");
    const matches:Method[]=[];
    for(const {trait,row,open} of implementations(owner)){
      if(!trait.length){
        for(const item of members(row,open))ensure(item.row[item.start]!=="fn"||item.row[item.start+1]!==key,"shadowed method "+key);
        continue;
      }
      if(trait.length!==1||!sameBinding(owner.owner.find(trait),b))continue;
      for(const item of members(row,open)){
        if(item.row[item.start]!=="fn"||item.row[item.start+1]!==key)continue;
        const fn=method(item,true,true);
        ensure(fn?.body?.length&&fn.receiver===spec.receiver&&fn.params.length===values.length&&
          !fn.predicates.length&&item.attrs.every(a=>metadataAttribute(a))&&!item.vis,"trait call signature");
        matches.push(fn);
      }
    }
    const [fn]=matches;
    ensure(matches.length===1&&spec.params.length===values.length,"expected unique method "+key);
    const outer=parameters([]);outer.types.set("Self",base);
    const a=bindMethod(b.owner,spec,outer),m=bindMethod(owner.owner,fn,outer);
    checkMethod(a,m);
    const model=fn.params.map((p,i)=>{
      const want=readType(b.owner,spec.params[i].type,a.env);
      const got=readType(owner.owner,p.type,m.env);
      ensure(equal(want,got),"trait call argument");
      return got;
    });
    const actual=new Map<string,Type>();
    for(const {key:k,trait} of m.params){
      const arg=model.findIndex(t=>!t.binding&&t.name===k);
      const value=values[arg],bound=value&&vars.bounds.get(value.name);
      ensure(value&&!value.binding&&!value.args.length&&vars.types.has(value.name)&&
        (!trait||sameBinding(bound?.trait,trait)),"unverified method argument "+k);
      actual.set(k,ty(value.name));
    }
    ensure(model.every((t,i)=>equal(subst(t,actual),values[i])),"mismatched trait call");
    const result=readType(owner.owner,fn.result,m.env);
    ensure(equal(result,readType(b.owner,spec.result,a.env)),"trait call result");
    const params=methodParams(m,view,false),args=fn.params.map((p,i)=>memberName(p.name)+": "+view.internal(model[i]));
    view.member(owner,key,key+types(params)+"("+args.join(", ")+"): "+view.internal(result)+";");
    return subst(result,actual);
  };
}

export function unpackRecord(view:BodyInputs,env:Vars,pattern:Row,value:Type){
  const b=value.binding,path=pathAt(pattern);
  ensure(b?.kind==="struct"&&pattern[path.end]==="{"&&pattern.at(-1)==="}"&&
    sameBinding(view.scope.find(path.path),b),"unresolved record pattern");
  const {row,start}=b.owner.source().items.get(b.name)!,g=formals(b);
  ensure(row[start]==="struct"&&row[g.end]==="{","not a named struct");
  const fields=recordFields(row.slice(g.end+1,-1)),used=new Set<string>(),names=new Set<string>();
  const entries=parts(pattern.slice(path.end+1,-1)),rest=entries.at(-1)?.join("")==="..";
  if(rest)entries.pop();
  const slots=entries.map(r=>{
    const key=memberName(r[0]),field=fields.get(key);
    ensure(!used.has(key)&&field&&view.scope.accessible(b.owner,field.vis)&&
      (r.length===1||r.length===3&&r[1]===":"),"invalid pattern field "+key);
    used.add(key);
    const ignored=r[2]==="_";
    let name=ignored?"_":typeName(r[2]??key);
    if(ignored)while(names.has(name))name+="_";
    ensure(!names.has(name),"duplicate pattern binding");
    names.add(name);
    if(ignored)view.member(b,key,"readonly "+key+": unknown;");
    const type=ignored?undefined:view.field(value,key,env);
    return {name,type,ts:name===key?name:key+": "+name};
  });
  ensure(rest||used.size===fields.size,"missing pattern field");
  return slots;
}
