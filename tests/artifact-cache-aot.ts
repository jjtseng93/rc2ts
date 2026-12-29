import {copy_cgu_workproduct_to_incr_comp_cache_dir as save} from "../output/rustc_incremental/src/persist/work_product";
import {Path,Pair,LockedDir,WorkProductMap,WorkProductId,diagnostics} from "../output/rustc_incremental/src/persist/work_product.api";

type Warning=ReturnType<typeof diagnostics.CopyWorkProductToCache>;
export class Warnings {
    readonly emitted:Warning[]=[];
    constructor(readonly opts:{incremental:Path|null}){}
    dcx(){return this;}
    emit_warn(warning:Warning){this.emitted.push(warning);}
}

export async function run(dir:string){
    const folder=new LockedDir(dir),cache={new_session_directory:folder,new_work_products:new WorkProductMap()};
    const sess=new Warnings({incremental:new Path(dir)}),map=cache.new_work_products;
    const input=folder.join("input"),missing=folder.join("missing");
    await save(sess,cache,"hello🦀",[new Pair("o",input),new Pair("rmeta",missing),new Pair("dwo",input)]);
    const warning=sess.emitted[0];
    if(sess.emitted.length!==1||warning.kind!=="CopyWorkProductToCache"||warning.payload.from!==missing||
        warning.payload.to.text!==folder.join("hello🦀.rmeta").text||!warning.message.includes("{$err}")||
        !(warning.payload.err instanceof Error))throw Error("warning");
    const key=WorkProductId.from_cgu_name("hello🦀");
    const first=map.get(key);
    if(!first||first.cgu_name!=="hello🦀"||first.saved_files.get("rmeta")!==null||
        first.saved_files.get("o")!=="hello🦀.o"||first.saved_files.get("dwo")!=="hello🦀.dwo")throw Error("files");
    await save(sess,cache,"🦀",[]);
    await save(sess,cache,"hello🦀",[]);
    const sorted=map.to_sorted_stable_ord();
    if(sorted.length!==2||map.get(key)?.saved_files.get("o")!==null||
        sorted[0][0].hash._0>=sorted[1][0].hash._0)throw Error("key order");
    return sorted[0][1].cgu_name;
}

if(import.meta.main)console.log(await run("."));
