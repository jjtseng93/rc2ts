import {expect,test} from "bun:test";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {moduleIndex} from "../src/modules";
import {hostCfg} from "../src/rust";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {deriveRegistration} from "./derivation";
import {passSources} from "./pass-sources";
import {hashDependency} from "./stable-hash-dependency";
import {impl} from "../output/rustc_middle/src/ty/impls_ty";
import {
    Fingerprint,RawList,StableHasher,type StableHashCtxt,
} from "../output/rustc_middle/src/ty/impls_ty.api";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const path="rustc_middle/src/ty/impls_ty",file=join(compiler,path+".rs"),target=join(output,path+".ts");
const read=(p:string)=>readFileSync(p,"utf8");

test("resolve list and allocation hash inputs and local trait methods on both targets",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"list-hash-"));
    try{
        const deps=[...await passSources(dir),await hashDependency(dir)];
        for(const arch of ["arm64","x64"]){
            const db=moduleIndex(compiler,output,hostCfg(arch),await deriveRegistration(dir),"../rust/library",deps);
            const resolver=db.resolver(file,target,dep=>read(db.target(dep)),true);
            const gen=(text:string)=>translate(text,target,resolver);
            const rs=read(file),ts=gen(rs);
            expect(read(target)).toEndWith(ts);
            expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
            for(const line of rs.match(/\/\/[^\n]+/g)??[])expect(ts).toContain(line);
            const renamed=gen(rs.replaceAll("CACHE","儲存").replaceAll("hcx","ctx").replace("hashing {:?}","雜湊🦀 {:?}"));
            expect(renamed).toContain("儲存.with(");
            expect(renamed).toContain("ctx.stable_hash_controls()");
            expect(renamed).toContain("雜湊🦀 {:?}");
            for(const [before,after] of [
                ["cache.borrow_mut().insert","cache.borrow().insert"],["stable_hash_controls()","flags()"],
                ["with_opt(","with("],["try_get_global_alloc","global_alloc"],["into_parts()","alloc_id()"],
                ["std::ptr","crate::ptr"],["self.kind()","self.unpack()"],["&mut hasher","hasher"]
            ]){
                expect(rs).toContain(before);
                expect(()=>gen(rs.replace(before,after))).toThrow();
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

class Context{
    hash=false;
    stable_hash_controls(){return {hash_spans:this.hash};}
}
test("the list cache uses pointer identity plus stable controls and tolerates recursive hashing",()=>{
    const cx=new Context();
    let calls=0;
    const value={stable_hash(c:StableHashCtxt,h:StableHasher){
        calls++;
        h.write_usize(c.stable_hash_controls().hash_spans?2:1);
    }};
    const list=RawList.new([value]),copy=RawList.new([value]);
    const run=(items:typeof list)=>{
        const h=StableHasher.new();
        impl.StableHash_for_ty_list_RawList(items,cx,h);
        return h.finish(Fingerprint).words;
    };
    const first=run(list);
    expect(run(list)).toEqual(first);
    expect(calls).toBe(1);
    expect(run(copy)).toEqual(first);
    expect(calls).toBe(2);
    cx.hash=true;
    expect(run(list)).not.toEqual(first);
    cx.hash=false;
    expect(run(list)).toEqual(first);
    expect(calls).toBe(3);
    const nested=RawList.new([list]);
    run(nested);
    expect(calls).toBe(4);
    run(nested);
    expect(calls).toBe(4);
    const bytes=new TextEncoder().encode("🦀");
    const raw=RawList.bytes(bytes);
    const inner=StableHasher.new();
    inner.write_usize(bytes.length);
    inner.write(bytes);
    const expected=StableHasher.new();
    inner.finish(Fingerprint).stable_hash(cx,expected);
    bytes.fill(0);
    expect(run(raw)).toEqual(expected.finish(Fingerprint).words);
    expect(()=>impl.StableHash_for_mir_interpret_AllocId(1n,cx,StableHasher.new())).toThrow("can't hash AllocIds");
});

test("tuple, option, cache and typed TLS access in one native program",()=>{
    const dir=mkdtempSync(join(tmpdir(),"list-hash-native-"));
    try{
        for(const f of [path,path+".api","rustc_data_structures/src/stable_hash.elements",
            "rustc_data_structures/src/stable_hash.ops"]){
            expect(auditProbe(dir,join(output,f+".ts")).causes).toBe(0);
        }
        const caller="tests/hash-list-aot.ts";
        const {causes,probe,log}=buildProbe(dir,caller);
        expect(causes,log).toBe(0);
        for(const command of [[process.execPath,caller],[probe]]){
            const r=Bun.spawnSync(command,{cwd:root});
            expect(r.exitCode,r.stderr.toString()).toBe(0);
            expect(r.stdout.toString().trim()).toBe("3\n5890523801246372555n 13947213079708191620n");
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180000);
