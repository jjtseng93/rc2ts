// Keep library identity attached to a Term even when the caller imported
// the container under a different name. Only a configured declaration may
// select the matching host implementation.
import {bodyDeclaration,type FnItem,type ImplItem} from "./body-declarations";
import type {Term} from "./body-values";
import {arrayBacking,arrayIteration,arrayLiteral,storageType,thinLiteral} from "./body-smallvec";
import {sameBinding} from "./input-shapes";
import {recordDeclarations,type Declaration,type RecordBinding,type RecordScope} from "./record-index";
import {identifierName,tsName} from "./rust-tokens";
import type {Row} from "./item-syntax";
import type {Use} from "./use";

export type ContainerKind="Cell"|"RefCell"|"ThinVec"|"SmallVec"|"Arc"|"Rc";
export type Container={kind:ContainerKind;source:RecordBinding;local?:string};
const libraries=new Map<string,ContainerKind>([
  ["core::cell::Cell","Cell"],["core::cell::RefCell","RefCell"],
  ["alloc::sync::Arc","Arc"],["alloc::rcs::arc::Arc","Arc"],
  ["alloc::rc::Rc","Rc"],["alloc::rcs::rc::Rc","Rc"]
]);
const runtime=(kind:ContainerKind)=>kind==="Cell"?"@rc2ts/compat":kind==="RefCell"?"@rc2ts/sync":"@rc2ts/collections";
function check(ok:unknown,message:string):asserts ok{if(!ok)throw SyntaxError(message);}
const sources=new WeakMap<RecordScope,ReturnType<typeof recordDeclarations>>();
const verified=new WeakMap<RecordScope,Map<string,Set<string>>>();
function declarations(scope:RecordScope){
  let existing=sources.get(scope);
  if(!existing){
    const row=scope.registry?scope.packageTokens?.():scope.libraryTokens?.();
    check(row,"missing configured library source "+scope.id);
    if(scope.registry&&scope.id==="smallvec")check(arrayBacking(scope,row),"unverified SmallVec Array implementation");
    existing=recordDeclarations(row);
    sources.set(scope,existing);
  }
  return existing;
}
export function container(b:RecordBinding|undefined):Container|undefined{
  if(!b||b.owner.local||b.kind!=="struct")return;
  const owner=b.owner;
  const id=owner.id+"::"+b.name;
  const kind=owner.registry?id==="thin_vec::ThinVec"&&/^thin-vec-\d/.test(owner.registry)?"ThinVec":
    id==="smallvec::SmallVec"&&/^smallvec-\d/.test(owner.registry)?"SmallVec":undefined:
    b.external===id?libraries.get(id):undefined;
  if(!kind)return;
  let known=verified.get(owner);
  if(!known)verified.set(owner,known=new Map());
  if(!known.has(kind)){
    check(sameBinding(owner.find([b.name]),b),"stale library binding "+id);
    const entry=declarations(owner).items.get(kind);
    check(entry?.vis==="pub"&&entry.row[entry.start]==="struct","undeclared library type "+id);
    const item=bodyDeclaration(entry,{signaturesOnly:true});
    check(item.kind==="struct"&&item.name===kind&&!item.predicates.length&&item.params[0]?.kind==="type"&&
      !item.params[0].default&&(kind==="SmallVec"?item.params[0].bounds.length===1&&
        item.params[0].bounds[0].row.join("")==="Array":
        item.params[0].bounds.every(p=>p.row.join("")==="?Sized"))&&
      (item.params.length===1||(kind==="Arc"||kind==="Rc")&&item.params.length===2&&
        item.params[1].kind==="type"&&item.params[1].default?.row.join("")==="Global"&&
        item.params[1].bounds.map(p=>p.row.join("")).join("")==="Allocator"),
      "unsupported library parameters "+id);
    known.set(kind,new Set());
  }
  return {kind,source:b};
}
export function containerTerm(c:Container,args:Term[]):Term{
  check(args.length===1&&!args[0].region&&!/^\d+$/.test(args[0].name),"invalid type argument to "+c.kind);
  if(c.kind==="SmallVec"){
    const a=args[0];
    check(a.name==="array"&&!a.borrow&&!a.parameter&&!a.def&&!a.binding&&a.args.length===1&&
      a.length!==undefined&&Number.isSafeInteger(a.length)&&a.length>=0,"unsupported SmallVec backing array");
  }
  return {name:c.kind,args,container:c};
}
export function sameContainer(a:Term,b:Term){
  const left=a.container,right=b.container;
  return left&&right?left.kind===right.kind&&sameBinding(left.source,right.source):left===right;
}

function member(d:Declaration,name:string){
  const {row,start}=d;
  if(row[start]==="type")return row[start+1]==="Target";
  let i=start;
  while(["const","unsafe","async","extern","default"].includes(row[i]))i++;
  return row[i]==="fn"&&identifierName(row[i+1])===name;
}
function signature(hit:ImplItem,fn:FnItem){
  const names=new Map(hit.params.map((p,i)=>[p.name,i?"A":"T"]));
  const norm=(words:Row)=>words.map(w=>names.get(w)??w).join("");
  const params=hit.params.map(p=>norm(p.row)).join(",");
  const owner=norm(hit.self.row);
  const predicate=fn.predicates.map(p=>norm(p.row)).join(",");
  const trait=hit.trait&&norm(hit.trait.row);
  const args=fn.args.map(a=>norm(a.type.row));
  if(fn.receiver)args.unshift(fn.receiver.kind);
  const output=fn.result?norm(fn.result.row):"()";
  return {params,owner,trait,args:args.join(","),output,predicate};
}
type Required={args:string;out:string;trait?:string;bound?:string;target?:string};
function expected(kind:ContainerKind,name:string):Required|undefined{
  const shared=kind==="Rc"||kind==="Arc";
  if(kind==="SmallVec"){
    const bound="T:Array";
    switch(name){
      case "new":return {args:"",out:"SmallVec<T>",bound};
      case "default":return {args:"",out:"SmallVec<T>",trait:"Default",bound};
      case "with_capacity":return {args:"usize",out:"SmallVec<T>",bound};
      case "inline_size":return {args:"shared",out:"usize",bound};
      case "from_buf":return {args:"T",out:"SmallVec<T>",bound};
      case "from_vec":return {args:"Vec<T::Item>",out:"SmallVec<T>",bound};
      case "into_vec":return {args:"owned",out:"Vec<T::Item>",bound};
      case "insert":return {args:"mut,usize,T::Item",out:"()",bound};
      case "remove":case "swap_remove":return {args:"mut,usize",out:"T::Item",bound};
      case "truncate":return {args:"mut,usize",out:"()",bound};
      case "len":case "is_empty":case "push":case "pop":case "clear":
      case "as_slice":case "as_mut_slice":case "deref":case "deref_mut":{
        const op=expected("ThinVec",name)!;
        const expand=(s:string)=>s.replaceAll("T","T::Item");
        return {bound,args:expand(op.args),out:expand(op.out),target:op.target&&expand(op.target),
          trait:op.trait&&"ops::"+op.trait};
      }
    }
    return;
  }
  if(name==="new")return {args:kind==="ThinVec"?"":"T",out:kind+"<T>"};
  if(kind==="Cell"){
    if(name==="get")return {args:"shared",out:"T",bound:"T:Copy"};
    if(name==="set")return {args:"shared,T",out:"()"};
    if(name==="replace")return {args:"shared,T",out:"T"};
    if(name==="clone")return {args:"shared",out:"Cell<T>",trait:"Clone",bound:"T:Copy"};
  }
  if(kind==="RefCell"&&(name==="borrow"||name==="borrow_mut"))
    return {args:"shared",out:name==="borrow"?"Ref<'_,T>":"RefMut<'_,T>",bound:"T:?Sized"};
  if(shared){
    if(name==="ptr_eq")return {args:"&Self,&Self",out:"bool",bound:"T:?Sized"};
    if(name==="clone")return {args:"shared",out:kind+"<T>",trait:"Clone",bound:"T:?Sized"};
    if(name==="deref")return {args:"shared",out:"&T",trait:"Deref",bound:"T:?Sized",target:"T"};
    if(name==="as_ref")return {args:"shared",out:"&T",trait:"AsRef<T>",bound:"T:?Sized"};
  }
  if(kind==="ThinVec"){
    switch(name){
      case "default":return {args:"",out:"ThinVec<T>",trait:"Default"};
      case "with_capacity":return {args:"usize",out:"ThinVec<T>"};
      case "len":return {args:"shared",out:"usize"};
      case "is_empty":return {args:"shared",out:"bool"};
      case "push":return {args:"mut,T",out:"()"};
      case "pop":return {args:"mut",out:"Option<T>"};
      case "clear":return {args:"mut",out:"()"};
      case "reserve":return {args:"mut,usize",out:"()"};
      case "as_slice":return {args:"shared",out:"&[T]"};
      case "as_mut_slice":return {args:"mut",out:"&mut[T]"};
      case "deref":return {args:"shared",out:"&[T]",trait:"Deref",target:"[T]"};
      case "deref_mut":return {args:"mut",out:"&mut[T]",trait:"DerefMut"};
    }
  }
}
function checkTrait(owner:RecordScope,name:string){
  if(name==="AsRef<T>")return owner.libraryItem?.("AsRef")==="core::convert::AsRef";
  if(name==="Default")return owner.libraryItem?.(name)==="core::default::Default";
  if(name==="ops::Deref"||name==="ops::DerefMut"){
    const b=owner.find(name.split("::"));
    return b?.kind==="trait"&&b.name===name.slice(5)&&
      (b.external==="core::ops::deref::"+b.name||b.external==="core::ops::"+b.name);
  }
  const id=owner.libraryItem?.(name);
  if(name==="Clone")return id==="core::clone::Clone";
  if(name==="Copy")return id==="core::marker::Copy";
  return id==="core::ops::deref::"+name||id==="core::ops::"+name;
}
export function containerIteration(t:Term):Term{
  const c=t.container;
  check((c?.kind==="SmallVec"||c?.kind==="ThinVec")&&!t.pointee,"unverified container IntoIterator receiver");
  const owner=c.source.owner,keys=verified.get(owner)?.get(c.kind);
  check(keys&&sameBinding(owner.find([c.source.name]),c.source),"unverified "+c.kind);
  const key="into_iter:"+(t.borrow??"owned");
  if(!keys.has(key)){
    check(arrayIteration(owner,declarations(owner).implementations,c.kind,t.borrow),"unverified "+c.kind+" "+key);
    keys.add(key);
  }
  return {...t,name:"Vec",args:c.kind==="SmallVec"?[t.args[0].args[0]]:t.args,container:undefined};
}
export function requireOperation(c:Container,name:string){
  const {kind,source:b}=c,owner=b.owner;
  const keys=verified.get(owner)?.get(kind);
  check(keys&&sameBinding(owner.find([b.name]),b),"unverified "+kind);
  if(keys.has(name))return;
  const want=expected(kind,name);
  check(want,"unsupported "+kind+"."+name);
  if(kind==="SmallVec"&&(name==="from_vec"||name==="into_vec"))
    check(owner.find(["Vec"])?.external==="alloc::vec::Vec","unverified SmallVec vector representation");
  let matches=0;
  for(const entry of declarations(owner).implementations){
    const row=entry.row,end=row.indexOf("{",entry.start);
    if(end<0||!row.slice(entry.start,end).includes(kind)||!row.includes(name))continue;
    const item=bodyDeclaration(entry,{signaturesOnly:true,member:d=>member(d,name)});
    if(item.kind!=="impl"||item.negative||item.modifiers.length||item.predicates.length||
       item.params.some(p=>p.kind!=="type"||p.default||p.attrs.length))continue;
    const methods=item.items.filter((f):f is FnItem=>f.kind==="fn"&&f.name===name);
    for(const fn of methods){
      const actual=signature(item,fn);
      if(actual.trait!==want.trait||actual.owner!==kind+"<T>"&&actual.owner!==kind+"<T,A>")continue;
      const allocator=actual.owner.endsWith(",A>");
      const bound=(want.bound??"T")+(allocator?",A:"+(name==="clone"?"AllocatorClone":"Allocator"):"");
      const result=actual.output==="Self"?actual.owner:actual.output;
      const output=allocator&&want.out===kind+"<T>"?actual.owner:want.out;
      check((want.trait?!fn.vis&&checkTrait(owner,want.trait):fn.vis==="pub")&&
        actual.params===bound&&(bound!=="T:Copy"||checkTrait(owner,"Copy"))&&
        fn.row.at(-1)==="}"&&!fn.receiver?.type&&!fn.receiver?.lifetime&&!fn.variadic&&
        !fn.params.length&&fn.modifiers.every(m=>m==="const")&&actual.args===want.args&&result===output&&
        (!actual.predicate||kind==="Cell"&&name==="set"&&actual.predicate==="T:[const]Destruct"),
        "incompatible library method "+kind+"."+name);
      if(want.target){
        const targets=item.items.filter(i=>i.kind==="type"&&i.name==="Target");
        const first=targets[0];
        check(targets.length===1&&first.kind==="type"&&first.target&&
          first.target.row.map(x=>x===item.params[0].name?"T":x).join("")===want.target,"invalid library Deref target");
      }
      matches++;
    }
  }
  check(matches===1,"missing or ambiguous library method "+kind+"."+name);
  keys.add(name);
}

type Import={container:Container;local:string;used:boolean;runtime:boolean;macro?:true};
export class BodyContainers{
  private readonly entries=new Map<string,Import>();
  private readonly projections=new Set<string>();
  constructor(private readonly scope:RecordScope,private readonly used:Set<string>){}
  has(name:string){return this.entries.has(name);}
  argument(c:Container,inner:Term,render:(t:Term)=>string){
    return "<"+(c.kind==="SmallVec"?storageType(inner,render):render(inner))+">";
  }
  reserve(name:string){this.projections.add(name);}
  register(u:Use){
    const b=this.scope.find(u.path);
    const macro=b?.kind==="macro"&&!!b.owner.registry&&b.name===b.owner.id&&
      (b.name==="smallvec"||b.name==="thin_vec");
    const c=container(macro?b.owner.find([b.name==="thin_vec"?"ThinVec":"SmallVec"]):b);
    if(!c)return false;
    const local=tsName(u.local);
    check(!this.entries.has(local)&&sameBinding(this.scope.find([u.local]),macro?b:c.source),"shadowed import "+u.local);
    this.entries.set(local,{container:c,local,used:false,runtime:macro,macro:macro||undefined});
    return true;
  }
  named(c:Container,path:Row){
    const local=path.length===1&&tsName(path[0]);
    if(!local)return c;
    const imp=this.entries.get(local);
    if(!imp)return c;
    check(!imp.macro&&sameBinding(imp.container.source,c.source),"ambiguous container "+local);
    imp.used=true;
    return {...c,local};
  }
  thin(path:Row){
    const m=this.scope.macro(path);
    if(m?.name!=="thin_vec"||m.owner.id!=="thin_vec"||!m.owner.registry)return;
    const c=container(m.owner.find(["ThinVec"]));
    check(c?.kind==="ThinVec"&&c.source.owner===m.owner&&thinLiteral(m),"incompatible thin_vec! definition");
    return c;
  }
  literal(path:Row,want:Term|undefined,empty:boolean){
    const thin=this.thin(path),c=thin??want?.container;
    if(!c||want?.borrow)return;
    if(thin){
      requireOperation(c,empty?"new":"with_capacity");
      if(!empty)requireOperation(c,"push");
    }else{
      if(c.kind!=="SmallVec")return;
      const m=this.scope.macro(path);
      if(m?.name!=="smallvec"||m.owner!==c.source.owner)return;
      check(arrayLiteral(m,empty),"incompatible smallvec! definition");
      requireOperation(c,"new");
      if(!empty)for(const op of ["push","inline_size","from_vec"])requireOperation(c,op);
    }
    const key=path.length===1?tsName(path[0]):undefined;
    const local=key&&this.entries.has(key)?key:undefined;
    return {call:this.reference({...c,local},true,true),thin};
  }
  reference(c:Container,asValue=false,macro?:true){
    let entry=c.local?this.entries.get(c.local):
      Array.from(this.entries.values()).find(i=>i.macro===macro&&sameBinding(i.container.source,c.source));
    if(!entry){
      let local:string=macro?(c.kind==="ThinVec"?"thin_vec":"smallvec"):c.kind;
      while(this.used.has(local)||this.entries.has(local)||this.projections.has(local))local="$"+local;
      this.used.add(local);
      this.entries.set(local,entry={container:c,local,used:false,runtime:false,macro});
    }
    check(entry.macro===macro&&sameBinding(entry.container.source,c.source),"conflicting container "+entry.local);
    entry.used=true;
    if(asValue)entry.runtime=true;
    return entry.local;
  }
  internal(c:Container){
    this.reference(c);
    return 'import("'+runtime(c.kind)+'").'+c.kind;
  }
  publish(){
    const imports=new Map<string,string[]>();
    for(const {container:{kind},local,used,runtime:asValue,macro} of this.entries.values()){
      check(used,"unconsumed library import "+local);
      const spec=runtime(kind),list=imports.get(spec)??[];
      const name=macro?(kind==="ThinVec"?"thin_vec":"smallvec_items"):kind;
      list.push((asValue?"":"type ")+name+(name===local?"":" as "+local));
      imports.set(spec,list);
    }
    return Array.from(imports,([spec,items])=>'import { '+items.join(", ")+' } from "'+spec+'";');
  }
}
