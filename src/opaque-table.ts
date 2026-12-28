// Borrow the same interner handles at register and rollback. A list is
// interned, hence its object identity really is the underlying Eq key.
import {print,read} from "./choice-head";
import {definition,sections} from "./expansion-bridge";
import {indexMapAlias} from "./host-inputs";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {logProtocol} from "./undo-enum";

function checkInputs(ctx:RecordIndex){
  const s=ctx.scope;
  logProtocol(s);
  const map=s.find(["FxIndexMap"]);
  need(map?.owner.id==="rustc_data_structures::fx"&&indexMapAlias(map),"snapshot index map");
  need(s.find(["Deref"])?.owner.id==="core::ops::deref"&&s.macro(["instrument"])?.owner.id==="tracing_attributes"&&
    s.macro(["bug"])?.owner.id==="rustc_span::macros","table imports");
  const trait=definition(s,"rustc_type_ir::inherent::OpaqueTypeStorageEntries","trait","rustc_type_ir::inherent");
  signature(trait,"fn needs_reevaluation(self,canonicalized:usize)->bool;");
  const opaques=definition(s,"OpaqueTypeKey","type","rustc_middle::ty::opaque_types");
  signature(opaques,"pub type OpaqueTypeKey<'tcx>=rustc_type_ir::OpaqueTypeKey<TyCtxt<'tcx>>;");
  const key=definition(s,"rustc_type_ir::OpaqueTypeKey","struct","rustc_type_ir::opaque_ty");
  signature(key,"pub struct OpaqueTypeKey<I:Interner>{pub def_id:I::LocalOpaqueTyId,pub args:I::GenericArgs,}");
  signature(key,"impl<I:Interner> Eq for OpaqueTypeKey<I>{}");
  const attrs=key.source().items.get("OpaqueTypeKey")?.attrs;
  need(attrs?.some(a=>a[0]==="derive_where"&&["Debug","PartialEq","Copy","Hash"].every(n=>a.includes(n))),"opaque key derives");
  const cx=definition(s,"rustc_middle::ty::TyCtxt","struct","rustc_middle::ty::context");
  const interner=cx.child("impl_interner");
  signature(interner,"type LocalOpaqueTyId=LocalDefId;");
  signature(interner,"type GenericArgs=ty::GenericArgs<'tcx>;");
  const args=definition(s,"rustc_middle::ty::GenericArgs","struct","rustc_middle::ty::generic_args");
  signature(args,"pub struct GenericArgs<'tcx>(&'tcx GenericArgsUnsized<'tcx>);");
  signature(args,"pub type GenericArgsUnsized<'tcx>=List<GenericArg<'tcx>>;");
  const list=definition(s,"rustc_middle::ty::List","type","rustc_middle::ty::list");
  signature(list,"pub type List<T>=RawList<(),T>;");
  signature(list,"fn eq(&self,other:&RawList<H,T>)->bool{ptr::eq(self,other)}");
  const ty=definition(s,"Ty","struct","rustc_middle::ty");
  definition(s,"ProvisionalHiddenType","struct",ty.id);
  signature(ty,"pub struct ProvisionalHiddenType<'tcx>{pub span:Span,pub ty:Ty<'tcx>,}");
  const log=definition(s,"InferCtxtUndoLogs","struct","rustc_infer::infer::snapshot::undo_log");
  definition(s,"UndoLog","enum",log.id);
  const source=ctx.load(log);
  need(source?.includes("export class InferCtxtUndoLogs<")&&source.includes("DuplicateOpaqueType: []")&&
    source.includes("OpaqueTypes: [OpaqueTypeKey<tcx>, Option<ProvisionalHiddenType<tcx>>]"),"converted undo constructors");
  return ctx.relative(log);
}

export function opaqueTable(tokens:Row,index:()=>RecordIndex){
  if(!["OpaqueTypeStorage","OpaqueTypeStorageEntries","OpaqueTypeTable","InferCtxtUndoLogs","Deref"].every(k=>tokens.includes(k)))return;
  const {header,imports,items,footer}=sections(tokens);
  read(imports,`use std::ops::Deref;
    use rustc_data_structures::fx::FxIndexMap;
    use rustc_data_structures::undo_log::UndoLogs;
    use rustc_middle::ty::{OpaqueTypeKey,ProvisionalHiddenType,Ty};
    use rustc_span::bug;
    use tracing::instrument;
    use crate::infer::snapshot::undo_log::{InferCtxtUndoLogs,UndoLog};`);
  const log=checkInputs(index());
  const out=[...header,`import { FxIndexMap, Entries as Vec, usize, bool, Option, Some, None, assert, bug, instrument, Iterator, Tag, into, unwrap } from "@rc2ts/snapshot";
import type { OpaqueTypeKey, ProvisionalHiddenType, Ty } from "${log.replace(/[^/]+$/,s=>"@"+s)}";
import { InferCtxtUndoLogs, UndoLog } from "${log}";`];
  function next(){
    const item=items.shift();
    need(item,"table declaration");
    out.push("",...item.docs,...item.comments);
    return item.body;
  }
  read(next(),`#[derive(Default,Debug,Clone)]pub struct OpaqueTypeStorage<'tcx>{
    opaque_types:FxIndexMap<OpaqueTypeKey<'tcx>,ProvisionalHiddenType<'tcx>>,
    duplicate_entries:Vec<(OpaqueTypeKey<'tcx>,ProvisionalHiddenType<'tcx>)>,
  }`);
  out.push(`export class OpaqueTypeStorage<tcx> {
    opaque_types = new FxIndexMap<OpaqueTypeKey<tcx>, ProvisionalHiddenType<tcx>>();
    duplicate_entries = new Vec<[OpaqueTypeKey<tcx>, ProvisionalHiddenType<tcx>]>();
}`);
  read(next(),`#[derive(Default,Debug,Clone,Copy,PartialEq,Eq)]pub struct OpaqueTypeStorageEntries{
    opaque_types:usize,duplicate_entries:usize,
  }`);
  const e=read(next(),`impl rustc_type_ir::inherent::OpaqueTypeStorageEntries for OpaqueTypeStorageEntries{
    fn needs_reevaluation(self,@n:usize)->bool{self.opaque_types!=@n}
  }`);
  out.push(print(e,`export class OpaqueTypeStorageEntries {
    constructor(readonly opaque_types: usize = 0, readonly duplicate_entries: usize = 0) {}
    needs_reevaluation(@n: usize): bool {
        return this.opaque_types !== @n
    }
}`));
  const body=read(next(),`impl<'tcx> OpaqueTypeStorage<'tcx> @@storage`);
  out.push(storage(body.storage));
  read(next(),`pub struct OpaqueTypeTable<'a,'tcx>{
    storage:&'a mut OpaqueTypeStorage<'tcx>,undo_log:&'a mut InferCtxtUndoLogs<'tcx>,
  }`);
  read(next(),`impl<'tcx> Deref for OpaqueTypeTable<'_,'tcx>{
    type Target=OpaqueTypeStorage<'tcx>;
    fn deref(&self)->&Self::Target{self.storage}
  }`);
  const register=read(next(),`impl<'a,'tcx> OpaqueTypeTable<'a,'tcx>{
    #[instrument(skip(self),level="debug")]
    pub fn register(&mut self,@key:OpaqueTypeKey<'tcx>,@hidden:ProvisionalHiddenType<'tcx>,)->Option<Ty<'tcx>>{
      if let Some(@entry)=self.storage.opaque_types.get_mut(&@key){
        let @old=std::mem::replace(@entry,@hidden);
        self.undo_log.push(UndoLog::OpaqueTypes(@key,Some(@old)));
        return Some(@old.ty);
      }
      self.storage.opaque_types.insert(@key,@hidden);
      self.undo_log.push(UndoLog::OpaqueTypes(@key,None));
      None
    }
    pub fn add_duplicate(&mut self,@k:OpaqueTypeKey<'tcx>,@v:ProvisionalHiddenType<'tcx>,){
      self.storage.duplicate_entries.push((@k,@v));
      self.undo_log.push(UndoLog::DuplicateOpaqueType);
    }
  }`);
  out.push(print(register,`export class OpaqueTypeTable<tcx> {
    constructor(readonly storage: OpaqueTypeStorage<tcx>, readonly undo_log: InferCtxtUndoLogs<tcx>) {}
    deref() { return this.storage }
    register(@key: OpaqueTypeKey<tcx>, @hidden: ProvisionalHiddenType<tcx>): Option<Ty<tcx>> {
        let exit = instrument("register", { @key, @hidden });
        try {
            let @entry = this.storage.opaque_types.get_mut(@key);
            if (@entry !== null) {
                let @old = @entry.replace(@hidden);
                this.undo_log.push(Tag.pair("OpaqueTypes", @key, Some(@old)), into());
                return Some(@old.ty);
            }
            this.storage.opaque_types.insert(@key, @hidden);
            this.undo_log.push(Tag.pair("OpaqueTypes", @key, None), into());
            return None
        } finally { exit(); }
    }
    add_duplicate(@k: OpaqueTypeKey<tcx>, @v: ProvisionalHiddenType<tcx>) {
        this.storage.duplicate_entries.push(@k, @v);
        this.undo_log.push(new Tag("DuplicateOpaqueType", null, null), into());
    }
}`));
  need(!items.length,"unexpected storage items");
  return [...out,...footer].join("\n")+"\n";
}

// Both sources yield a copied pair. Only the primary table must turn a
// pair of borrowed references into a pair of values before chaining.
function storage(row:Row){
  const pair="(OpaqueTypeKey<'tcx>,ProvisionalHiddenType<'tcx>)";
  const seq="impl Iterator<Item="+pair+">";
  const iter="Iterator<[OpaqueTypeKey<tcx>, ProvisionalHiddenType<tcx>]>";
  const a=read(row,`{
    #[instrument(level="debug")]
    pub(crate) fn remove(&mut self,@key:OpaqueTypeKey<'tcx>,@prev:Option<ProvisionalHiddenType<'tcx>>,){
      if let Some(@prev)=@prev{
        *self.opaque_types.get_mut(&@key).unwrap()=@prev;
      }else{
        match self.opaque_types.swap_remove(&@key){
          None=>bug!(@@msg,@key),
          Some(_)=>{}
        }
      }
    }
    pub(crate) fn pop_duplicate_entry(&mut self){
      let @entry=self.duplicate_entries.pop();
      assert!(@entry.is_some());
    }
    pub fn is_empty(&self)->bool{
      let OpaqueTypeStorage{opaque_types,duplicate_entries}=self;
      opaque_types.is_empty()&&duplicate_entries.is_empty()
    }
    pub(crate) fn take_opaque_types(&mut self,)->${seq}{
      let OpaqueTypeStorage{opaque_types,duplicate_entries}=self;
      std::mem::take(opaque_types).into_iter().chain(std::mem::take(duplicate_entries))
    }
    pub fn num_entries(&self)->OpaqueTypeStorageEntries{
      OpaqueTypeStorageEntries{opaque_types:self.opaque_types.len(),duplicate_entries:self.duplicate_entries.len(),}
    }
    pub fn opaque_types_added_since(&self,@mark:OpaqueTypeStorageEntries,)->${seq}{
      self.opaque_types.iter().skip(@mark.opaque_types).map(|(@k,@v)|(*@k,*@v))
        .chain(self.duplicate_entries.iter().skip(@mark.duplicate_entries).copied())
    }
    pub fn iter_lookup_table(&self,)->${seq}{
      self.opaque_types.iter().map(|(@k1,@v1)|(*@k1,*@v1))
    }
    pub fn iter_duplicate_entries(&self,)->${seq}{self.duplicate_entries.iter().copied()}
    pub fn iter_opaque_types(&self,)->${seq}{
      let OpaqueTypeStorage{opaque_types,duplicate_entries}=self;
      opaque_types.iter().map(|(@k2,@v2)|(*@k2,*@v2)).chain(duplicate_entries.iter().copied())
    }
    #[inline]pub(crate) fn with_log<'a>(&'a mut self,undo_log:&'a mut InferCtxtUndoLogs<'tcx>,)->OpaqueTypeTable<'a,'tcx>{
      OpaqueTypeTable{storage:self,undo_log}
    }
  }`);
  const msg=stringToken(a.msg[0]);
  need(msg&&/^[^{}]*\{:\?\}[^{}]*$/.test(msg),"reverted key diagnostic");
  return print(a,`export function impl<tcx>(self: OpaqueTypeStorage<tcx>) {
    return {
        remove(@key: OpaqueTypeKey<tcx>, @prev: Option<ProvisionalHiddenType<tcx>>) {
            let exit = instrument("remove", { self, @key, @prev });
            try {
                if (@prev !== null) {
                    unwrap(self.opaque_types.get_mut(@key)).value = @prev;
                } else {
                    if (self.opaque_types.swap_remove(@key) === None) bug(${JSON.stringify(msg)}, @key.debug());
                }
            } finally { exit(); }
        },
        pop_duplicate_entry() {
            let @entry = self.duplicate_entries.pop();
            assert(@entry !== null);
        },
        is_empty(): bool {
            let { opaque_types, duplicate_entries } = self;
            return opaque_types.is_empty() && duplicate_entries.is_empty()
        },
        take_opaque_types(): ${iter} {
            let { opaque_types, duplicate_entries } = self;
            return opaque_types.take().into_iter().chain(duplicate_entries.take())
        },
        num_entries(): OpaqueTypeStorageEntries {
            return new OpaqueTypeStorageEntries(self.opaque_types.len(), self.duplicate_entries.len())
        },
        opaque_types_added_since(@mark: OpaqueTypeStorageEntries): ${iter} {
            return self.opaque_types.iter().skip(@mark.opaque_types).copied()
                .chain(self.duplicate_entries.iter().skip(@mark.duplicate_entries).copied())
        },
        iter_lookup_table(): ${iter} {
            return self.opaque_types.iter().copied()
        },
        iter_duplicate_entries(): ${iter} {
            return self.duplicate_entries.iter().copied()
        },
        iter_opaque_types(): ${iter} {
            let { opaque_types, duplicate_entries } = self;
            return opaque_types.iter().copied().chain(duplicate_entries.iter().copied())
        },
        with_log(undo_log: InferCtxtUndoLogs<tcx>): OpaqueTypeTable<tcx> {
            return new OpaqueTypeTable(self, undo_log)
        },
    }
}`);
}
