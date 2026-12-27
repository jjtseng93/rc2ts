import {basename} from "node:path";
// A consumer of a reachability mask needs the DFS itself. Keep the iterator
// methods in source order and attach them to each fresh cursor at construction.
import {binding} from "./flow-bindings";
import {groups,item} from "./fragment";
import {indexBrand} from "./index-type";
import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape,requireShape,type Capture} from "./record-repetitions";
import {availableMethods} from "./shared-storage";
import {checkSimilarity} from "./similarity";
import {publicField} from "./visitor-body";
import {indexOrigin} from "./visitor-records";
import {substitute} from "./visitor-walker";

function check(test:unknown,what:string):asserts test{
  if(!test)throw SyntaxError("unverified preorder "+what);
}

function indexed(root:RecordScope,walk:RecordScope,a:Capture){
  const body=binding(root,a.bodyType,"struct"),entry=binding(root,a.entry,"struct");
  const key=binding(root,a.index,"struct"),origin=indexOrigin(root,a.index);
  check(origin&&origin.name===a.start&&sameBinding(walk.find([a.index]),key)&&
    sameBinding(walk.find([a.bodyType]),body)&&sameBinding(walk.find([a.entry]),entry),"types");
  requireShape(publicField(body,a.blocks).type,"@storage<'@life>",a);
  const store=binding(root,a.storage,"struct");
  signature(root,substitute(`impl<'@life> Index<@index> for @bodyType<'@life> {
    type Output=@entry<'@life>;
    #[inline] fn index(&self,index:@index)->&@entry<'@life>{&self.@blocks[index]}
  }`,a));
  signature(store.owner,substitute("type Target=IndexSlice<@index,@entry<'@life>>;",a));
  requireShape(publicField(entry,a.header).type,"@headerType<'@life>",a);
  const header=binding(root,a.headerType,"struct");
  const op=availableMethods(header).get(a.successors)?.fn;
  check(op?.receiver==="shared"&&!op.params.length&&op.body,"successor iterator");
  requireShape(op.body,"self.@kind.@successors()",a);
  requireShape(op.result,"@iterator<'_>",a);
  const iter=header.owner.find([a.iterator]);
  check(iter?.kind==="type"&&iter.name===a.iterator,"iterator type");
  const defs=iter.owner===header.owner?iter.owner.source():iter.owner.inlineSource?.(header.owner);
  const alias=defs?.items.get(iter.name);
  check(alias?.vis==="pub"&&sameBinding(iter.owner.find([a.index]),key),"iterator element type");
  requireShape(alias.row.slice(alias.start),"type @iterator<'@region>=impl DoubleEndedIterator<Item=@index>+'@region;",a);
  check(walk.find(["DenseBitSet"])?.owner.id==="rustc_index::bit_set","bit set");
  return origin;
}

export function preorderView(index:RecordIndex,root:RecordScope,walk:RecordScope,name:string){
  const t=walk.source().tokens;
  const reach=item(t,"fn",name);
  const a=shape(reach.tokens,`pub fn @reach(@arg:&@bodyType<'_>)->DenseBitSet<@index>{
    let mut @cursor=@pre(@arg);while let Some(_)=@cursor.next(){} @cursor.@seen
  }`);
  check(a&&t.slice(0,5).join("")==="usesuper::*;","reachability");
  const start=item(t,"fn",a.pre);
  requireShape(start.tokens,`pub fn @pre<'@borrow,'@life>(@input:&'@borrow @bodyType<'@life>)->@kindName<'@borrow,'@life>{
    @kindName::new(@input,@start)
  }`,a);
  const def=item(t,"struct",a.kindName),impl=item(t,"impl",a.kindName);
  requireShape(def.tokens,`pub struct @kindName<'@borrow,'@life>{
    @body:&'@borrow @bodyType<'@life>,@seen:DenseBitSet<@index>,@work:Vec<@index>,
  }`,a);
  requireShape(impl.tokens,`impl<'@borrow,'@life> @kindName<'@borrow,'@life>{
    pub fn new(@body:&'@borrow @bodyType<'@life>,@root:@index)->@kindName<'@borrow,'@life>{
      let @work=vec![@root];
      @kindName{@body,@seen:DenseBitSet::new_empty(@body.@blocks.len()),@work}
    }
  }`,a);
  const methods=groups(t,"impl","Iterator").filter(m=>m.head.includes(a.kindName));
  check(methods.length===1,"iterator");
  const [it]=methods;
  requireShape(it.head,"impl<'@borrow,'@life> Iterator for @kindName<'@borrow,'@life>",a);
  const next=item(it.body,"fn","next"),hint=item(it.body,"fn","size_hint");
  const end=it.body.indexOf(";")+1;
  requireShape(it.body.slice(0,end),"type Item=(@index,&'@borrow @entry<'@life>);",a);
  check(it.body.slice(end).join("")===[...next.tokens,...hint.tokens].join(""),"iterator members");
  requireShape(next.tokens,`fn next(&mut self)->Option<(@index,&'@borrow @entry<'@life>)>{
    while let Some(@key)=self.@work.pop(){
      if !self.@seen.insert(@key){continue;}
      let @data=&self.@body[@key];
      self.@work.extend(@data.@header.@successors());
      return Some((@key,@data));
    }
    None
  }`,a);
  requireShape(hint.tokens,`fn size_hint(&self)->(usize,Option<usize>){
    let @lo=0;let @hi=self.@body.@blocks.len();(@lo,Some(@hi))
  }`,a);
  const origin=indexed(root,walk,a);
  const output=substitute(`import { @bodyType, @start, @index, @entry, DenseBitSet, Vec, usize, Option, Some, None } from "./${basename(walk.file,".rs")}.api";

type @kindName<$@borrow, $@life> = {
    @body: @bodyType<$@life>,
    @seen: DenseBitSet<@index>,
    @work: Vec<@index>,
} & typeof Iterator;

const @kindName = {
    new<$@borrow, $@life>(@body: @bodyType<$@life>, @root: @index): @kindName<$@borrow, $@life> {
        let @work = Vec.of(@root);
        return { @body, @seen: DenseBitSet.new_empty(@body.@blocks.len()), @work, ...Iterator };
    }
};

export function @pre<$@borrow, $@life>(@input: @bodyType<$@life>): @kindName<$@borrow, $@life> {
    return @kindName.new(@input, @start);
}

const Iterator = { next, size_hint };

function next<$@borrow, $@life>(this: @kindName<$@borrow, $@life>): Option<[@index, @entry<$@life>]> {
    let self = this;
    while (!self.@work.is_empty()) {
        let @key = self.@work.pop()!;
        if (!self.@seen.insert(@key)) { continue; }
        let @data = self.@body.@blocks.at(@key);
        self.@work.extend(@data.@header.@successors());
        return Some([@key, @data]);
    }
    return None;
}

function size_hint<$@borrow, $@life>(this: @kindName<$@borrow, $@life>): [usize, Option<usize>] {
    let @lo = 0;
    let @hi = this.@body.@blocks.len();
    return [@lo, Some(@hi)];
}

export function @reach(@arg: @bodyType<unknown>): DenseBitSet<@index> {
    let @cursor = @pre(@arg);
    while (@cursor.next()) {}
    return @cursor.@seen;
}
`,a);
  const source=[t.slice(0,5),def.tokens,impl.tokens,start.tokens,it.tokens,reach.tokens].map(s=>s.join(" ")).join("\n");
  const report=checkSimilarity(walk.id+"::"+name,source,output);
  const types=index.inputs(walk,[
    'import type { Iterator, Indexed } from "@rc2ts/collections";',
    "export type "+a.index+" = number & "+indexBrand(root.id+"::"+a.index)+";",
    substitute(`export interface @headerType<$@life> { @successors(): Iterator<@index>; }
export interface @entry<$@life> { @header: @headerType<$@life>; }
export interface @bodyType<$@life> {
    @blocks: Pick<Indexed<@index, @entry<$@life>>, "len" | "at">;
}
`,a),
  ].join("\n"));
  const contract=index.provide(walk,"api",[
    'export { DenseBitSet, BufferVec as Vec } from "@rc2ts/collections";',
    'export { Some, None, type Option, type usize } from "@rc2ts/compat";',
    'import type { '+a.index+' } from '+JSON.stringify(types)+';',
    origin.ts,
    'export type { '+[a.bodyType,a.index,a.entry,a.headerType].join(", ")+' } from '+JSON.stringify(types)+';',""
  ].join("\n"));
  return {report,contract,spec:index.provide(walk,"preorder",output),a};
}
