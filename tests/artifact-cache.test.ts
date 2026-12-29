import {test,expect} from "bun:test";
import {mkdtempSync,readFileSync,rmSync,writeFileSync,mkdirSync,existsSync,linkSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {hashDependency} from "./stable-hash-dependency";
import {verifyPass} from "./patch-pass-fixture";
import {auditProbe,buildProbe} from "./native-audit";
import {copy_cgu_workproduct_to_incr_comp_cache_dir as save} from "../output/rustc_incremental/src/persist/work_product";
import {Path,Pair,LockedDir,WorkProductMap,WorkProductId} from "../output/rustc_incremental/src/persist/work_product.api";
import {StableHasher} from "../src/host-stable-hash";
import {Warnings} from "./artifact-cache-aot";

const id="rustc_incremental/src/persist/work_product";
test("resolve cache inputs and preserve actual archive paths on both targets",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"artifact-inputs-"));
    try{
        await verifyPass({file:id+".rs"},(rs,gen)=>{
            const changed=gen(rs.replaceAll("copy_cgu_workproduct_to_incr_comp_cache_dir","收集")
                .replaceAll("path_in_incr_dir","目標").replaceAll("SerializedWorkProduct","存檔"));
            expect(changed).toContain("function 收集(");
            expect(changed).toContain("link_or_copy(path, 目標, false)");
            expect(changed).toContain("interface 存檔");
            for(const [before,after] of [
                ["rustc_fs_util","other"],["from_cgu_name","other"],["in_incr_comp_dir_sess","wrong_directory"],
                ["false /*","true /*"],["{cgu_name}.{ext}","{cgu_name}.{ext}.tmp"],["emit_warn","emit_err"],
                ["new_work_products","old_work_products"],["CopyWorkProductToCache","AnotherWarning"],
                ["pub id: WorkProductId","pub id: String"],
            ]){
                expect(rs).toContain(before);
                expect(()=>gen(rs.replace(before,after))).toThrow();
            }
        },"../rust/library",[await hashDependency(dir)]);
    }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("hash string frames, incremental guard and failure before cache registration",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"artifact-errors-"));
    try{
        for(const name of ["","🦀","a\0b"]){
            const h=StableHasher.new();
            h.write(Buffer.from(name));h.write_u8(255);
            const [a,b]=h.finish({from:pair=>pair});
            expect(WorkProductId.from_cgu_name(name).hash).toEqual({_0:a,_1:b});
        }
        const folder=new LockedDir(dir),cache={new_session_directory:folder,new_work_products:new WorkProductMap()};
        const sess=new Warnings({incremental:null});
        const input=new Path(join(dir,"input")),files=[new Pair("o",input)];
        writeFileSync(input.text,"new");
        await expect(save(sess,cache,"a",files)).rejects.toThrow();
        expect(existsSync(join(dir,"a.o"))).toBeFalse();
        sess.opts.incremental=new Path(dir);
        // The fallback copies when links are unavailable. The EEXIST panic
        // is specific to the link branch of link_or_copy.
        try{linkSync(input.text,join(dir,"test"));}catch{return;}
        writeFileSync(join(dir,"a.o"),"old");
        await expect(save(sess,cache,"a",files)).rejects.toThrow("already exists");
        expect(readFileSync(join(dir,"a.o"),"utf8")).toBe("old");
        expect(cache.new_work_products.get(WorkProductId.from_cgu_name("a"))).toBeNull();
        expect(sess.emitted).toHaveLength(0);
    }finally{rmSync(dir,{recursive:true,force:true});}
});

test("JIT and native caching, real link_or_copy and stable fingerprint",()=>{
    const dir=mkdtempSync(join(tmpdir(),"artifact-jit-"));
    try{
        expect(auditProbe(dir,"output/"+id+".ts").causes).toBe(0);
        const entry=resolve(import.meta.dir,"artifact-cache-aot.ts"),native=buildProbe(dir,entry);
        expect(native.causes).toBe(0);
        for(const cmd of [[process.execPath,entry],[native.probe]]){
            const cwd=join(dir,"run"+cmd.length);
            mkdirSync(cwd);
            writeFileSync(join(cwd,"input"),"快取🦀");
            const result=Bun.spawnSync(cmd,{cwd});
            expect(result.stderr.toString()).toBe("");
            expect(result.exitCode).toBe(0);
            expect(result.stdout.toString()).toBe("hello🦀\n");
            for(const ext of ["o","dwo"])expect(readFileSync(join(cwd,"hello🦀."+ext),"utf8")).toBe("快取🦀");
            expect(existsSync(join(cwd,"hello🦀.rmeta"))).toBeFalse();
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
