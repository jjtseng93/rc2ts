import {def_path_hash_depends_on_crate_id} from "../output/rustc_hir_id/src/tests";
import {StableCrateId,DefPathHash,DefKey,DefPathData,Hash64,vec} from "../output/rustc_hir_id/src/tests.api";

function main(){
    def_path_hash_depends_on_crate_id();
    const id=StableCrateId.new("🚀🦀",false,vec("🦀","abc","abc","\ue000","𐀀"),"v1");
    const path=DefPathHash.new(id,Hash64.new(id.as_u64()));
    for(const data of [DefPathData.CrateRoot,DefPathData.TypeNs("🦀"),DefPathData.ValueNs("對照"),DefPathData.Closure]){
        const p=DefKey.compute_stable_hash({parent:null,disambiguated_data:{data,disambiguator:42}},path);
        console.log(p.stable_crate_id().as_u64(),p.local_hash().inner);
    }
}
if(import.meta.main)main()
