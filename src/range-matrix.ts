// Typed rows of sets. Check the ordinary IndexVec/IndexSlice operations
// through their defining modules before binding them to the vector adapter.
import {binding} from "./flow-bindings";
import {growableStorage} from "./indexed-schema";
import type {Row} from "./item-syntax";
import {api} from "./linked-schema";
import {formals,members} from "./receiver-types";
import {indent} from "./record-code";
import {memberName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";

export function rowStorage(scope:RecordScope){
  const vec=binding(scope,"IndexVec","struct"),idx=binding(scope,"Idx","trait"),slice=binding(vec.owner,"IndexSlice","struct");
  const scalar=growableStorage(vec,idx);
  need(scalar.has("usize")&&scalar.has("u32"),"dense index types");
  const [[i],[t]]=formals(vec).params,env={i,t};
  requireShape(api(vec,"new"),"const fn new()->Self{@vec::from_raw(Vec::new())}",{vec:vec.name});
  requireShape(api(vec,"ensure_contains_elem"),`fn ensure_contains_elem(&mut self,@v:@i,@fill:impl FnMut()->@t)->&mut @t{
    let @len=@v.index()+1;
    if self.len()<@len{self.raw.resize_with(@len,@fill);}
    &mut self[@v]
  }`,{...env});
  for(const mut of [true,false]){
    const k=mut?"get_mut":"get",m=mut?"mut ":"";
    requireShape(api(slice,k),`fn ${k}<@r:IntoSliceIdx<@i,[@t]>>(&${m}self,@index:@r,)->
      Option<&${m}<@r::Output as SliceIndex<[@t]>>::Output>{self.raw.${k}(@index.into_slice_idx())}`,{...env});
  }
  requireShape(api(slice,"iter_enumerated"),`fn iter_enumerated(&self)->impl DoubleEndedIterator<Item=(@i,&@t)>+ExactSizeIterator{
    let _=@i::new(self.len());self.raw.iter().enumerate().map(|(@n,@v)|(@i::new(@n),@v))
  }`,{...env});
  need(slice.owner.source().uses.some(row=>shape(row,"use std::slice::GetDisjointMutError::*;"))&&
    slice.owner.prelude("panic")&&!slice.owner.macro(["panic"]),"disjoint vector bounds");
  requireShape(api(slice,"pick2_mut"),`fn pick2_mut(&mut self,@a:@i,@b:@i)->(&mut @t,&mut @t){
    let(ai,bi)=(@a.index(),@b.index());
    match self.raw.get_disjoint_mut([ai,bi]){
      Ok([@a,@b])=>(@a,@b),
      Err(OverlappingIndices)=>panic!("Indices {ai:?} and {bi:?} are not disjoint!"),
      Err(IndexOutOfBounds)=>{panic!("Some indices among ({ai:?}, {bi:?}) are out of bounds")}
    }
  }`,{...env});
}

const actions=[
  ["build","pub fn @build(@width:usize)->@matrix<@R,@C>{@matrix{@rows:IndexVec::new(),@width}}",
    `static @build<@R extends Idx, @C extends Idx>(@width: usize): @matrix<@R, @C> {
    return new @matrix({ @store: IndexVec.new(), @width })
}`],
  ["keys","pub fn @keys(&self)->impl Iterator<Item=@R>{self.@rows.indices()}",
    "@keys() { return this.@store.indices() }"],
  ["lookup","pub fn @lookup(&self,@id:@R)->Option<&@set<@C>>{self.@rows.get(@id)}",
    "@lookup(@id: @R): Option<@set<@C>> { return this.@store.get(@id) }"],
  ["pairs","pub fn @pairs(&self)->impl Iterator<Item=(@R,&@set<@C>)>{self.@rows.iter_enumerated()}",
    "@pairs() { return this.@store.iter_enumerated() }"],
  ["reset","pub fn @reset(&mut self,@id:@R){if let Some(@id)=self.@rows.get_mut(@id){@id.@clear();}}",
    "@reset(@id: @R) { this.@store.get_mut(@id)?.@clear() }"],
  ["ensure","fn @ensure(&mut self,@id:@R)->&mut @set<@C>{self.@rows.ensure_contains_elem(@id,||@set::@make(self.@width))}",
    `private @ensure(@id: @R): @set<@C> {
    let self = this
    return self.@store.ensure_contains_elem(@id, () => @set.@make(self.@width))
}`],
  ["merge","pub fn @merge(&mut self,@id:@R,@src:&@set<@C>)->bool where @C:Step,{self.@ensure(@id).@union(@src)}",
    "@merge(@id: @R, @src: @set<@C>): boolean { return this.@ensure(@id).@union(@src) }"],
  ["combine",`pub fn @combine(&mut self,@read:@R,@write:@R)->bool where @C:Step,{
    if @read==@write||self.@rows.get(@read).is_none(){return false;}
    self.@ensure(@write);
    let (@src,@dst)=self.@rows.pick2_mut(@read,@write);
    @dst.@union(@src)
  }`,`@combine(@read: @R, @write: @R): boolean {
    let self = this
    if (@read == @write || self.@store.get(@read) === None) { return false }
    self.@ensure(@write)
    let [@src, @dst] = self.@store.pick2_mut(@read, @write)
    return @dst.@union(@src)
}`],
  ["apart",`pub fn @apart(&self,@a:@R,@b:@R)->bool where @C:Step,{
    let (Some(@a),Some(@b))=(self.@rows.get(@a),self.@rows.get(@b))else{return true;};
    @a.@disjoint(@b)
  }`,`@apart(@a: @R, @b: @R): boolean {
    let self = this
    let [first, second] = [self.@store.get(@a), self.@store.get(@b)]
    if (first === None || second === None) { return true }
    return first.@disjoint(second)
}`],
  ["fill","pub fn @fill(&mut self,@id:@R){self.@ensure(@id).@all();}",
    "@fill(@id: @R) { this.@ensure(@id).@all() }"],
  ["test","pub fn @test(&self,@id:@R,@point:@C)->bool{self.@lookup(@id).is_some_and(|@r|@r.@has(@point))}",
    "@test(@id: @R, @point: @C): boolean { return this.@lookup(@id)?.@has(@point) ?? false }"]
];
for(const op of ["push_range","add","append","append_range"]){
  const interval=op.endsWith("_range"),returns=op==="add";
  actions.push(["row_"+op,
    `pub fn @row_${op}(&mut self,@id:@R,@point:${interval?"impl RangeBounds<@C>+Clone":"@C"})${returns?"->bool":""}{
        self.@ensure(@id).@${op}(@point)${op==="push_range"?";":""}
    }`,
    `@row_${op}(@id: @R, @point: ${interval?"RangeBounds<@C>":"@C"})${returns?": boolean":""} {
    let self = this
    ${returns?"return ":""}self.@ensure(@id).@${op}(@point)
}`]);
}

export function matrix(decl:Row,impl:Row,env:Capture,notes:(n:number)=>Row){
  const a:Capture={...env};
  requireShape(decl,`#[derive(Clone)]pub struct @matrix<@R,@C>where @R:Idx,@C:Idx,{
    @rows:IndexVec<@R,@set<@C>>,@width:usize,}`,a);
  const pos=impl.indexOf("{");
  requireShape(impl.slice(0,pos),"impl<@R:Idx,@C:Step+Idx>@matrix<@R,@C>",a);
  const methods=[...members(impl,pos)],used=new Set(methods.map(m=>m.row[m.start+1]));
  a.store=a.rows+(used.has(a.rows)?"_":"");
  need(used.size===methods.length&&used.size===actions.length&&
    [a.store,a.width,"constructor"].every(n=>!used.has(n))&&a.store!==a.width,"matrix fields");
  const code=(text:string,c=a)=>text.replace(/@(\w+)/g,(_,k)=>memberName(c[k]));
  const ts=[...notes(decl.length+pos),code(`export interface @matrix<@R, @C> {
    @store: IndexVec<@R, @set<@C>>
    @width: usize
}

export class @matrix<@R extends Idx, @C extends Idx> extends RowFields<@R, @C> {`)];
  let offset=decl.length+pos+1;
  for(const m of methods){
    offset+=m.row.length;
    const hit=actions.find(([,p])=>shape(m.row,p,{...a}));
    need(hit,"matrix operation "+m.row[m.start+1]);
    const [key,p,render]=hit,v={...a};requireShape(m.row,p,v);
    need(!a[key]&&!["first","second"].some(k=>v.a===k||v.b===k),"matrix binding");
    if(key==="test")need(v.point!==v.r,"matrix predicate binding");
    a[key]=v[key];
    ts.push(...notes(offset).map(l=>"    "+l),indent(code(render,v)));
  }
  ts.push(code(`    clone(): @matrix<@R, @C> {
        return new @matrix({ @store: this.@store.clone(), @width: this.@width })
    }`));
  return {code:ts.concat("}","").join("\n"),a};
}
