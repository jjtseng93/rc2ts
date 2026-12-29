import {mangle} from "../output/rustc_symbol_mangling/src/hashed";
import {StableHash,type TyCtxt,type Instance} from "../output/rustc_symbol_mangling/src/hashed.api";
export class Provider implements TyCtxt<Provider>,Instance<Provider>{
    readonly krate=0;
    last=-1;
    lookups=0;
    names=0;
    text="";
    crate="crate";
    def_id(){this.lookups++;return this;}
    crate_name(k:number){this.last=k;return this;}
    as_str(){return this.crate;}
    with_stable_hashing_context<R>(f:(state:Provider)=>R){return f(this);}
    emit(id:number|null){
        return mangle(this,this,id,()=>{
            this.names++;
            return new StableHash(this.text);
        });
    }
}
export function run(){
    const p=new Provider();
    p.text="rustc";
    const one=p.emit(0);
    p.crate="猫🦀";
    p.text="_RNvCs_7___rustc11___rdl_alloc";
    return one+" "+p.emit(null);
}
if(import.meta.main)console.log(run());
