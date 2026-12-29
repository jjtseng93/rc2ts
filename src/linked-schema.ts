// Bind storage by its upstream contracts. A local type with the same
// spelling, or an iterator whose order differs from the slice, must fail.
import {bitSetContract} from "./bit-set-contract";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import {growableStorage} from "./indexed-schema";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {implementations} from "./receiver-inputs";
import {decl,formals,members} from "./receiver-types";
import type {RecordBinding,RecordScope} from "./record-index";
import {requireShape,shape} from "./record-repetitions";
import {need} from "./traversal-model";

export const linkedSpecifier="@rc2ts/linked";
export function verifyEvent(scope:RecordScope,key:string,args:Row,level:"debug"|"warn"|"trace"="debug"){
  const m=scope.macro(key.split("::"));
  need(m?.name===level&&m.owner.id==="tracing::macros","unverified "+level+" macro");
  const expanded=scope.expand(key.split("::"),args);
  need(expanded&&/^\$crate:tracing-/.test(expanded[0]),"missing "+level+" expansion");
  const crate=expanded[0],c=new MethodSyntax(expanded);
  c.need(crate,"::","event","!","(","target",":","module_path","!","(",")",",",crate,"::","Level","::",level.toUpperCase(),",");
  const fields=args[0]==="?"&&c.accept("{");
  c.need(...args);
  if(fields)c.need("}");
  c.need(")");
  c.done();
}
export function api(b:RecordBinding,name:string){
  let match:Row|undefined;
  for(const {row,open,trait} of implementations(b)){
    if(trait.length)continue;
    for(const d of members(row,open)){
      const f=d.row.slice(d.start);
      if(d.vis!=="pub"||!(f[0]==="const"?f[1]==="fn"&&f[2]===name:f[0]==="fn"&&f[1]===name))continue;
      need(!match,"ambiguous storage method");match=f;
    }
  }
  need(match,"missing storage method "+name);return match;
}
export function linkedStorage(scope:RecordScope){
  const vec=binding(scope,"IndexVec","struct"),idx=binding(scope,"Idx","trait"),slice=binding(scope,"IndexSlice","struct");
  need(growableStorage(vec,idx).has("usize"),"missing usize storage");
  const [[i],[t]]=formals(vec).params;
  requireShape(api(vec,"new"),"const fn new()->Self { @vec::from_raw(Vec::new()) }",{vec:vec.name});
  const deref=shape(api(vec,"as_slice"),"fn as_slice(&self)->&@slice<@i,@t> { @slice::from_raw(&self.@raw) }",{i,t});
  need(deref&&sameBinding(vec.owner.find([deref.slice]),slice),"unexpected slice provider");
  requireShape(api(vec,"ensure_contains_elem"),`fn ensure_contains_elem(&mut self,@v:@i,@fill:impl FnMut()->@t)->&mut @t {
    let @n=@v.index()+1;if self.len()<@n {self.@raw.resize_with(@n,@fill);} &mut self[@v] }`,{i,t,raw:deref.raw});
  const bits=binding(scope,"DenseBitSet","struct");
  need(sameBinding(bitSetContract(bits),idx),"unexpected bitset index");
  const c=shape(api(bits,"count"),"fn count(&self)->usize { @sum(&self.@words) }");
  need(c,"unknown bit count");
  const storage=decl(bits);
  requireShape(storage.row.slice(storage.start),"struct @set<@p>{@size:usize,@words:Box<[@word]>,@marker:@phantom<@p>,}",c);
  const count=decl(binding(bits.owner,c.sum,"fn"));
  requireShape(count.row.slice(count.start),"fn @sum(@slice:&[@word])->usize { @slice.iter().map(|@v| @v.count_ones() as usize).sum() }",c);
  for(const k of ["bool","usize"])need(scope.primitive(k),"shadowed "+k);
  for(const k of ["Option","Vec","vec","Some","None","Iterator","ExactSizeIterator","FnMut","debug_assert","assert_eq","Clone","Copy","PartialEq","Eq"])
    need(scope.prelude(k),"shadowed "+k);
}
