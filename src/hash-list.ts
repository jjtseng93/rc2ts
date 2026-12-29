import {read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {listHashInputs} from "./hash-list-inputs";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {visitorSource} from "./visitor-source";

// A thread_local cache belongs to the implementation, independent of its
// generic instantiation. A miss borrows the map only for get/insert so
// recursive hashing of nested lists can safely reuse the same cache.
function grammar(t:Row){
  return {a:read(t,`impl<'tcx, H, T> StableHash for &'tcx ty::list::RawList<H, T>
where
    T: StableHash,
{
    fn stable_hash<@Hcx: StableHashCtxt>(&self, @hcx: &mut @Hcx, @hasher: &mut StableHasher) {



        thread_local! {
            static @CACHE: RefCell<FxHashMap<(*const (), StableHashControls), Fingerprint>> =
                RefCell::new(Default::default());
        }

        let @hash = @CACHE.with(|@cache| {
            let @key = (ptr::from_ref(*self).cast::<()>(), @hcx.stable_hash_controls());
            if let Some(&@hash) = @cache.borrow().get(&@key) {
                return @hash;
            }

            let mut @hasher = StableHasher::new();
            self[..].stable_hash(@hcx, &mut @hasher);

            let @hash: Fingerprint = @hasher.finish();
            @cache.borrow_mut().insert(@key, @hash);
            @hash
        });

        @hash.stable_hash(@hcx, @hasher);
    }
}

impl<'tcx> StableHash for ty::GenericArg<'tcx> {
    fn stable_hash<@Hcx: StableHashCtxt>(&self, @hcx: &mut @Hcx, @hasher: &mut StableHasher) {
        self.kind().stable_hash(@hcx, @hasher);
    }
}

impl StableHash for mir::interpret::AllocId {
    fn stable_hash<@Hcx: StableHashCtxt>(&self, @hcx: &mut @Hcx, @hasher: &mut StableHasher) {
        ty::tls::with_opt(|tcx| {
            trace!(@@pattern, *self);
            let tcx = tcx.expect(@@failure);
            tcx.try_get_global_alloc(*self).stable_hash(@hcx, @hasher);
        });
    }
}

impl StableHash for mir::interpret::CtfeProvenance {
    fn stable_hash<@Hcx: StableHashCtxt>(&self, @hcx: &mut @Hcx, @hasher: &mut StableHasher) {
        self.into_parts().stable_hash(@hcx, @hasher);
    }
}`)};
}

export function listHash(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["StableHash","RawList","stable_hash_controls","thread_local","with_opt","into_parts"].every(k=>tokens.includes(k)))return;
  const {a,d,notes,emit}=visitorSource(tokens,grammar);
  const paths=["std::cell::RefCell","std::ptr","rustc_data_structures::fingerprint::Fingerprint",
    "rustc_data_structures::fx::FxHashMap",...["StableHash","StableHashControls","StableHashCtxt","StableHasher"]
      .map(t=>"rustc_data_structures::stable_hash::"+t),"tracing::trace","crate::mir","crate::ty"];
  need(!d.modules.length&&d.uses.length===paths.length&&d.uses.every((u,i)=>
    !u.vis&&!u.glob&&!u.extern&&u.path.join("::")===paths[i]&&u.local===u.path.at(-1)),"hash impl imports");
  distinct([...["CACHE","cache","key","Hcx","hcx","hasher","hash"].map(k=>a[k][0]),"self","tcx","cx","impl"]);
  for(const k of ["pattern","failure"]){
    const text=stringToken(a[k][0]);
    need(text!==undefined&&a[k][0]===JSON.stringify(text),"plain diagnostic literal");
  }
  const api=listHashInputs(resolve.recordIndex());
  return emit`import {impl,RefCell,ptr,Fingerprint,FxHashMap,StableHash,StableHashControls,StableHashCtxt,StableHasher,trace,mir,ty,Default,thread_local} from "${api}"

${notes(0,"impl")}impl.StableHash_for_ty_list_RawList = function stable_hash<@Hcx extends StableHashCtxt>(self:ty.RawList,@hcx:@Hcx,@hasher:StableHasher){
${notes(8,"thread_local")}        const @CACHE:RefCell<FxHashMap<readonly [object,StableHashControls],Fingerprint>>=thread_local(()=>RefCell.new(Default.default()))
        const @hash=@CACHE.with(@cache=>{
            let @key=[ptr.from_ref(self).cast(),@hcx.stable_hash_controls()] as const
            let @hash=@cache.borrow().get(@key)
            if(@hash!==null){
                return @hash
            }
            let @hasher=StableHasher.new()
            self.slice().stable_hash(@hcx,@hasher)
            @hash=@hasher.finish(Fingerprint)
            @cache.borrow_mut().insert(@key,@hash)
            return @hash
        })
        @hash.stable_hash(@hcx,@hasher)
    }
${notes(0,"impl")}impl.StableHash_for_ty_GenericArg = function stable_hash<@Hcx extends StableHashCtxt>(self:ty.GenericArg,@hcx:@Hcx,@hasher:StableHasher){
        self.kind().stable_hash(@hcx,@hasher)
    }
${notes(0,"impl")}impl.StableHash_for_mir_interpret_AllocId = function stable_hash<@Hcx extends StableHashCtxt>(self:mir.AllocId,@hcx:@Hcx,@hasher:StableHasher){
        ty.tls.with_opt(cx=>{
            trace(${a.pattern[0]})?.(self)
            const tcx=ty.context(cx).expect(${a.failure[0]})
            tcx.try_get_global_alloc(self).stable_hash(@hcx,@hasher)
        })
    }
${notes(0,"impl")}impl.StableHash_for_mir_interpret_CtfeProvenance = function stable_hash<@Hcx extends StableHashCtxt>(self:mir.CtfeProvenance,@hcx:@Hcx,@hasher:StableHasher){
        self.into_parts().stable_hash(@hcx,@hasher)
    }

export {impl}
${notes(0)}`;
}
