// Match one method at a time. Reuse names captured at a call in the
// matching declaration, independent of declaration order. Keep the FnOnce
// body at the call site and specialize the wrapper on its closure signature.
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {indent} from "./record-code";
import {memberName} from "./record-fields";
import {members} from "./receiver-types";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
type Rule=[string,string,string];
export function render(t:string,a:Capture){
  return t.replace(/@(?:\{(\w+)\}|(\w+))/g,(_,p,k)=>memberName(a[p||k]));
}
const build:Rule[]=[
  ["build_is_empty",`pub fn @build_is_empty(&self) -> bool {
    self.@edges.is_empty()
}`,
    `@build_is_empty():bool{return self.@edges.is_empty()}`],
  ["build_elements",`pub fn @build_elements(&self) -> impl Iterator<Item = &T> {
    self.@elements.iter()
}`,
    `@build_elements():Vec<T>{return self.@elements.iter()}`],
  ["build_index",`fn @build_index(&self, @a: T) -> Option<@Index> {
    self.@elements.get_index_of(&@a).map(@Index)
}`,
    `@build_index(@a:T):Option<@Index>{return self.@elements.get_index_of(@a).map(@Index)}`],
  ["build_add_index",`fn @build_add_index(&mut self, @a: T) -> @Index {
    let (@index, @_added) = self.@elements.insert_full(@a);
    @Index(@index)
}`,
    `@build_add_index(@a:T):@Index{
    let [@index,@_added]=self.@elements.insert_full(@a);
    return @Index(@index)
}`],
  ["build_maybe_map",`pub fn @build_maybe_map<F, U>(&self, mut @f: F) -> Option<@TransitiveRelationBuilder<U>>
where
    F: FnMut(T) -> Option<U>,
    U: Clone + Debug + Eq + Hash + Copy,
{
    let mut @result = @TransitiveRelationBuilder::default();
    for @edge in &self.@edges {
        @result.@build_add(@f(self.@elements[@edge.source.0])?, @f(self.@elements[@edge.target.0])?);
    }
    Some(@result)
}`,
    `@build_maybe_map<U>(@f:(v:T)=>Option<U>):Option<ReturnType<typeof @TransitiveRelationBuilder.default<U>>>{
    const @result=@TransitiveRelationBuilder.default<U>();
    for(let @edge of self.@edges.values){
        let a=@f(self.@elements.at(@edge.source));if(a===None)return None;
        let b=@f(self.@elements.at(@edge.target));if(b===None)return None;
        @result.@build_add(a,b);
    }
    return @result
}`],
  ["build_add",`pub fn @build_add(&mut self, @a: T, @b: T) {
    let @a = self.@build_add_index(@a);
    let @b = self.@build_add_index(@b);
    let @edge = @Edge { source: @a, target: @b };
    self.@edges.insert(@edge);
}`,
    `@build_add(@a:T,@b:T){
    let @{a}_=this.@build_add_index(@a);
    let @{b}_=this.@build_add_index(@b);
    let @edge:@Edge={source:@{a}_,target:@{b}_};
    self.@edges.insert(@edge);
}`],
  ["build_freeze",`pub fn @build_freeze(self) -> @TransitiveRelation<T> {
    let mut @matrix = BitMatrix::new(self.@elements.len(), self.@elements.len());
    let mut @changed = true;
    while @changed {
        @changed = false;
        for @edge in &self.@edges {
            @changed |= @matrix.insert(@edge.source.0, @edge.target.0);
            @changed |= @matrix.union_rows(@edge.target.0, @edge.source.0);
        }
    }
    @TransitiveRelation { @builder: Frozen::freeze(self), @matrixField: Frozen::freeze(@matrix) }
}`,
    `@build_freeze(){
    let @matrix=BitMatrix.new(self.@elements.len(),self.@elements.len());
    let @changed=1;
    while(@changed){
        @changed=0;
        for(let @edge of self.@edges.values){
            @changed|=+@matrix.insert(@edge.source,@edge.target);
            @changed|=+@matrix.union_rows(@edge.target,@edge.source);
        }
    }
    return @TransitiveRelation({@builder:Frozen.freeze(cloneBuilder(self)),@matrixField:Frozen.freeze(@matrix)})
}`],
];
const view:Rule[]=[
  ["view_maybe_map",`pub fn @view_maybe_map<F, U>(&self, @f: F) -> Option<@TransitiveRelation<U>>
where
    F: FnMut(T) -> Option<U>,
    U: Clone + Debug + Eq + Hash + Copy,
{
    Some(self.@builder.@build_maybe_map(@f)?.@build_freeze())
}`,
    `@view_maybe_map<U>(@f:(v:T)=>Option<U>){
    return base.@build_maybe_map(@f)?.@build_freeze()??null
}`],
  ["view_contains",`pub fn @view_contains(&self, @a: T, @b: T) -> bool {
    match (self.@build_index(@a), self.@build_index(@b)) {
        (Some(@a), Some(@b)) => self.@view_with_closure(|@closure| @closure.contains(@a.0, @b.0)),
        (None, _) | (_, None) => false,
    }
}`,
    `@view_contains(@a:T,@b:T):bool{
    return match(base.@build_index(@a),base.@build_index(@b), (@a,@b)=>this.@view_with_closure.ok(@closure=>@closure.contains(@a,@b)), false)
}`],
  ["view_reachable_from",`pub fn @view_reachable_from(&self, @a: T) -> Vec<T> {
    match self.@build_index(@a) {
        Some(@a) => {
            self.@view_with_closure(|@closure| @closure.iter(@a.0).map(|@i| self.@elements[@i]).collect())
        }
        None => vec![],
    }
}`,
    `@view_reachable_from(@a:T):Vec<T>{
    return map_or(base.@build_index(@a),[],@a=>this.@view_with_closure.vec(@closure=>@closure.iter(@a).map(@i=>self.@elements.at(@i)).collect()))
}`],
  ["view_postdom_upper_bound",`pub fn @view_postdom_upper_bound(&self, @a: T, @b: T) -> Option<T> {
    let @mubs = self.@view_minimal_upper_bounds(@a, @b);
    self.@view_mutual_immediate_postdominator(@mubs)
}`,
    `@view_postdom_upper_bound(@a:T,@b:T):Option<T>{
    let @mubs=this.@view_minimal_upper_bounds(@a,@b);
    return this.@view_mutual_immediate_postdominator(@mubs)
}`],
  ["view_mutual_immediate_postdominator",`pub fn @view_mutual_immediate_postdominator(&self, mut @mubs: Vec<T>) -> Option<T> {
    loop {
        match @mubs[..] {
            [] => return None,
            [@mub] => return Some(@mub),
            _ => {
                let @m = @mubs.pop().unwrap();
                let @n = @mubs.pop().unwrap();
                @mubs.extend(self.@view_minimal_upper_bounds(@n, @m));
            }
        }
    }
}`,
    `@view_mutual_immediate_postdominator(@mubs:Vec<T>):Option<T>{
    for(;;){
        if(!@mubs.length)return None;if(@mubs.length===1)return Some(@mubs[0]);
        let @m=@mubs.pop()!;
        let @n=@mubs.pop()!;
        extend(@mubs,this.@view_minimal_upper_bounds(@n,@m));
    }
}`],
  ["view_minimal_upper_bounds",`pub fn @view_minimal_upper_bounds(&self, @a: T, @b: T) -> Vec<T> {
    let (Some(mut @a), Some(mut @b)) = (self.@build_index(@a), self.@build_index(@b)) else {
        return vec![];
    };
    if @a > @b {
        mem::swap(&mut @a, &mut @b);
    }
    let @lub_indices = self.@view_with_closure(|@closure| {
        if @closure.contains(@a.0, @b.0) {
            return vec![@b.0];
        }
        if @closure.contains(@b.0, @a.0) {
            return vec![@a.0];
        }
        let mut @candidates = @closure.intersect_rows(@a.0, @b.0);
        @pare_down(&mut @candidates, @closure);
        @candidates.reverse();
        @pare_down(&mut @candidates, @closure);
        @candidates
    });
    @lub_indices
        .into_iter()
        .rev()
        .map(|@i| self.@elements[@i])
        .collect()
}`,
    `@view_minimal_upper_bounds(@a:T,@b:T):Vec<T>{
    let @{a}_=base.@build_index(@a),@{b}_=base.@build_index(@b);
    if(@{a}_===None||@{b}_===None)return [];
    if(@{a}_>@{b}_)[@{a}_,@{b}_]=mem.swap(@{a}_,@{b}_);
    let @lub_indices=this.@view_with_closure.lub(@closure=>{
        if(@closure.contains(@{a}_,@{b}_))return [@{b}_];
        if(@closure.contains(@{b}_,@{a}_))return [@{a}_];
        let @candidates=@closure.intersect_rows(@{a}_,@{b}_);
        @pare_down(@candidates,@closure);
        @candidates.reverse();
        @pare_down(@candidates,@closure);
        return @candidates
    });
    return Vec.into_iter(@lub_indices).rev().map(@i=>self.@elements.at(@i)).collect()
}`],
  ["view_parents",`pub fn @view_parents(&self, @a: T) -> Vec<T> {
    let Some(@a) = self.@build_index(@a) else {
        return vec![];
    };
    let @ancestors = self.@view_with_closure(|@closure| {
        let mut @ancestors = @closure.intersect_rows(@a.0, @a.0);
        @ancestors.retain(|&@e| !@closure.contains(@e, @a.0));
        @pare_down(&mut @ancestors, @closure);
        @ancestors.reverse();
        @pare_down(&mut @ancestors, @closure);
        @ancestors
    });
    @ancestors
        .into_iter()
        .rev()
        .map(|@i| self.@elements[@i])
        .collect()
}`,
    `@view_parents(@a:T):Vec<T>{
    let @{a}_=base.@build_index(@a);
    if(@{a}_===None)return [];
    let @ancestors=this.@view_with_closure.up(@closure=>{
        let @ancestors=@closure.intersect_rows(@{a}_,@{a}_);
        @ancestors=retain(@ancestors,@e=>!@closure.contains(@e,@{a}_));
        @pare_down(@ancestors,@closure);
        @ancestors.reverse();
        @pare_down(@ancestors,@closure);
        return @ancestors
    });
    return Vec.into_iter(@ancestors).rev().map(@i=>self.@elements.at(@i)).collect()
}`],
  ["view_minimal_scc_representative",`pub fn @view_minimal_scc_representative(&self, @a: T) -> T {
    match self.@build_index(@a) {
        Some(@a_i) => self.@view_with_closure(|@closure| {
            @closure
                .iter(@a_i.0)
                .find(|@i| @closure.contains(*@i, @a_i.0))
                .map_or(@a, |@i| self.@elements[@i])
        }),
        None => @a,
    }
}`,
    `@view_minimal_scc_representative(@a:T):T{
    let @a_i=base.@build_index(@a);
    if(@a_i===None)return @a;
    return this.@view_with_closure.scc(@closure=>{
        return @closure.iter(@a_i).find(@i=>@closure.contains(@i,@a_i)).map_or(@a,@i=>self.@elements.at(@i))
    })
}`],
  ["view_with_closure",`fn @view_with_closure<OP, R>(&self, @op: OP) -> R
where
    OP: FnOnce(&BitMatrix<usize, usize>) -> R,
{
    @op(&self.@matrixField)
}`,
    `@view_with_closure:new FnOnce<BitMatrix<usize,usize>>(relation.@matrixField)`],
  ["view_base_edges",`pub fn @view_base_edges(&self) -> impl Iterator<Item = (T, T)> {
    self.@edges
        .iter()
        .map(move |@edge| (self.@elements[@edge.source.0], self.@elements[@edge.target.0]))
}`,
    `@view_base_edges(){
    return self.@edges.iter().map(@edge=>[self.@elements.at(@edge.source),self.@elements.at(@edge.target)])
}`],
];
export function prune(row:Row,names:Capture){
  const a={...names};
  requireShape(row,`fn @pare_down(@candidates: &mut Vec<usize>, @closure: &BitMatrix<usize, usize>) {
    let mut @i = 0;
    while let Some(&@candidate_i) = @candidates.get(@i) {
        @i += 1;
        let mut @j = @i;
        let mut @dead = 0;
        while let Some(&@candidate_j) = @candidates.get(@j) {
            if @closure.contains(@candidate_i, @candidate_j) {
                @dead += 1;
            } else {
                @candidates[@j - @dead] = @candidate_j;
            }
            @j += 1;
        }
        @candidates.truncate(@j - @dead);
    }
}`,a);
  distinct([a.candidates,a.closure,a.i,a.candidate_i,a.j,a.dead,a.candidate_j]);
  return render(`function @pare_down(@candidates:Vec<usize>,@closure:BitMatrix<usize,usize>){
    let @i=0;
    for(let @candidate_i of @candidates){
        @i+=1;
        let @j=@i;
        let @dead=0;
        while(@j<@candidates.length){let @candidate_j=@candidates.at(@j)!;
            if(@closure.contains(@candidate_i,@candidate_j)){
                @dead+=1;
            }else{
                @candidates.splice(@j-@dead,1,@candidate_j);
            }
            @j+=1;
        }
        @candidates.splice(@j-@dead);
    }
}`,a);
}

export function queries(builder:boolean,row:Row,a:Capture,offset:number,notes:(n:number)=>Row){
  const open=row.indexOf("{"),rules=new Map(builder?build.map(([id,p,t])=>[id,[p,t]]):view.map(([id,p,t])=>[id,[p,t]]));
  requireShape(row.slice(0,open),"impl<T:Eq+Hash+Copy> "+(builder?"@TransitiveRelationBuilder":"@TransitiveRelation")+"<T>",a);
  let pos=offset+open+1;
  const used:Row=[],code:Row=[];
  for(const m of members(row,open)){
    let matched=false;
    for(const [id,[pattern,ts]] of rules){
      const vars=shape(m.row,pattern,{...a});
      if(!vars)continue;
      const local:Row=[];
      for(const [name,value] of Object.entries(vars)){
        if(name.startsWith("build_")||name.startsWith("view_")||name==="pare_down")a[name]=value;
        else if(!Object.hasOwn(a,name))local.push(value);
      }
      if(id==="build_maybe_map")local.push("a","b");
      for(const k of ["a","b"])if(ts.includes("@{"+k+"}_"))local.push(vars[k]+"_");
      distinct([...local,"self","base","relation","None","Some","match","map_or","mem","Vec","extend","BitMatrix","Frozen",
        "retain","cloneBuilder",a.TransitiveRelationBuilder,a.TransitiveRelation,a.Index,...(a.pare_down?[a.pare_down]:[])]);
      used.push(vars[id]);rules.delete(id);
      pos+=m.row.length;
      code.push([...notes(pos),render(ts,vars)].join("\n"));
      matched=true;break;
    }
    need(matched,"unsupported edge query "+m.row[m.start+1]);
  }
  need(!rules.size,"missing edge query");
  distinct([...used,"clone","constructor",...(builder?[]:[a.build_is_empty,a.build_elements])]);
  const head=builder?`function impl<T>(self:@TransitiveRelationBuilder<T>):Build<T>{
    return {`:`function @TransitiveRelation<T>(relation:@TransitiveRelation<T>):Deref<T>{
    const self=deref(relation), base=impl(self);
    return Deref(base,{
        clone(){return clone(relation)},`;
  return [render(head,a),indent(indent(code.join(",\n"))),builder?"    }":"    })","}"].join("\n");
}
