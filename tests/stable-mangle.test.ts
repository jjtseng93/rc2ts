import {symbolDeps} from "./allocator-fixture";
import {test,expect} from "bun:test";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {deriveRegistration} from "./derivation";
import {sourceOptions} from "../src/source-options";
import {hostCfg} from "../src/rust";
import {moduleIndex} from "../src/modules";
import {translate} from "../src/translate";
import {similarity} from "../src/similarity";
import {auditProbe,buildProbe} from "./native-audit";
import {Provider,run} from "./stable-mangle-aot";
import {StableHasher,StableHash} from "../output/rustc_symbol_mangling/src/hashed.api";
import {encode_integer_62} from "../output/rustc_symbol_mangling/src/v0.internal";
const root=resolve(import.meta.dir,".."),id="rustc_symbol_mangling/src/hashed",compiler=join(root,"compiler");
const output=join(root,"output"),file=join(compiler,id+".rs"),target=join(output,id+".ts");
const read=(f:string)=>readFileSync(f,"utf8");

test("typed mangling from the original queries and stable hasher inputs on both targets",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-mangle-"));
    try{
        const h=join(dir,"rustc-stable-hash");
        await Bun.write(join(h,"Cargo.toml"),'[package]\nname="rustc-stable-hash"\nversion="0.1.2"\nedition="2021"');
        await Bun.write(join(h,"src/lib.rs"),`mod sip128;mod stable_hasher;
            pub mod hashers {pub type StableSipHasher128=super::StableHasher<SipHasher128>;}
            pub use hashers::{SipHasher128Hash, StableSipHasher128};`);
        await Bun.write(join(h,"src/stable_hasher.rs"),`impl<H> StableHasher<H>{
             pub fn new()->Self {Default::default()}
             pub fn finish<W:FromStableHash<Hash=H::Hash>>(self)->W{W::from(self.state.finish())}
             fn write_usize(&mut self,i:usize){self.state.short_write((i as u64).to_le_bytes());}
             fn write(&mut self,bytes:&[u8]){self.state.write(bytes);}
        }`);
        await Bun.write(join(h,"src/sip128.rs"),`impl Sip13Rounds{
             fn c_rounds(state:&mut State){compress!(state);}
             fn d_rounds(state:&mut State){compress!(state);compress!(state);compress!(state);}
        }`);
        const deps=[h,...await symbolDeps(dir)];
        const {targets}=sourceOptions(["--compiler-targets"]);
        for(const arch of ["arm64","x64"]){
            const db=moduleIndex(compiler,output,hostCfg(arch),await deriveRegistration(dir),"../rust/library",deps,undefined,undefined,new Map([["CFG_RELEASE","release"]]),targets);
            const resolver=db.resolver(file,target,dep=>read(db.target(dep)),true);
            const gen=(src:string)=>translate(src,target,resolver),src=read(file),code=gen(src);
            expect(read(target)).toEndWith(code);
            expect(similarity(src,code)).toBeGreaterThanOrEqual(.6);
            for(const line of src.match(/\/\/[^\n]+/g)??[])expect(code).toContain(line);
            const changed=gen(src.replaceAll("push_hash64","編碼").replaceAll("full_mangling_name","name_of").replace('"_RNxC"','"前綴🐈"'));
            expect(changed).toContain("編碼(hash,symbol)");
            expect(changed).toContain("name_of().stable_hash");
            expect(changed).toContain('"前綴🐈"');
            for(const [a,b] of [[".krate };",".index };"],["hash_len - 1","hash_len + 1"],
                ["finish::<Hash64>","finish::<Hash128>"],["stable_hash::{","other::{"]]){
                expect(src).toContain(a);
                expect(()=>gen(src.replace(a,b))).toThrow();
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180_000);

test("SipHasher128 byte streams and Rust String::stable_hash",()=>{
    const words={from:(pair:[bigint,bigint])=>pair};
    // rustc-stable-hash 0.1.2 src/sip128/tests.rs, test_siphash_1_3_test_vector.
    for(const [len,expected] of [
        [0,"e77ebcb22788a5befd62db6add303001"],[1,"fc6f370460d3eda85e0573cc2b2ff063"],
        [7,"1084b923f2aae0c3a62f2ec80848ab77"],[8,"aa12fee1d5e3dab4724f16ab35f9c799"],
        [31,"42ea961c5b3c858b17c3e550dfa79010"],[63,"4c5800e34efe426f079f6b0aa75260ad"],
    ] as const){
        const input=Uint8Array.from({length:len},(_,i)=>i);
        for(let n=0;n<=len;n++){
            const h=StableHasher.new_with_keys(0x0706050403020100n,0x0f0e0d0c0b0a0908n);
            h.write(input.subarray(0,n));
            h.write(input.subarray(n));
            const [a,b]=h.finish(words),out=Buffer.alloc(16);
            out.writeBigUInt64LE(a);out.writeBigUInt64LE(b,8);
            expect(out.toString("hex")).toBe(expected);
            expect(()=>h.finish(words)).toThrow("consumed");
            expect(()=>h.write(input)).toThrow("consumed");
        }
    }
    // StableSipHasher128::new(), write_usize(UTF-8 length), write(bytes).
    for(const [s,expected] of [
        ["","ec4827ee54e8eed69ddcabcca2183c5f"],["rustc","e6dc01840085c123ef4458a0f36e08c6"],
        ["猫🦀","090e69f9e13cecd171b015dd63cee49d"],["test","a0a78bd13f5e8bc5b5ff452c9500e419"],
        ["a\u0301","c70168ac8d0f07359b8ae24080199303"],["á","e41657e973b4e46ff29e766075a4f3e6"]
    ]){
        const h=StableHasher.new();
        new StableHash(s).stable_hash({},h);
        expect(h.finish(words).map(n=>n.toString(16).padStart(16,"0")).join("")).toBe(expected);
    }
    expect(()=>StableHasher.new().write_usize(-1)).toThrow();
    expect(()=>StableHasher.new_with_keys(0n,1n<<64n)).toThrow();
});

test("base-62 termination and lazy instantiating crate fallback",()=>{
    expect([0n,1n,62n,63n,0xffffffffffffffffn].map(encode_integer_62)).toEqual(["_","0_","Z_","10_","lYGhA16ahye_"]);
    const p=new Provider();
    p.text="rustc";
    expect(p.emit(2)).toBe("_RNxC5crate12HjORgBFHBAZA");
    expect([p.lookups,p.names,p.last]).toEqual([0,1,2]);
    p.emit(0);
    expect([p.lookups,p.names,p.last]).toEqual([0,2,0]);
    p.emit(null);
    expect([p.lookups,p.names,p.last]).toEqual([1,3,0]);
    p.crate="bad:";
    expect(()=>p.emit(null)).toThrow("bad byte");
    expect(p.names).toBe(3);
    expect(run()).toBe("_RNxC5crate12HjORgBFHBAZA _RNxCu8z7x0044f12H3SdZD9LbjFB");
});

test("shared v0 printer and stable hash in a Native and JIT consumer",()=>{
    const dir=mkdtempSync(join(tmpdir(),"rc2ts-mangle-"));
    try{
        for(const f of [target,join(output,id+".api.ts"),join(output,"rustc_data_structures/src/stable_hash.text.ts")]){
            const {causes,log}=auditProbe(dir,f);
            expect(causes,log).toBe(0);
        }
        const entry=join(import.meta.dir,"stable-mangle-aot.ts");
        const {probe,causes,log}=buildProbe(dir,entry);
        expect(causes,log).toBe(0);
        for(const cmd of [[process.execPath,entry],[probe]]){
            const result=Bun.spawnSync(cmd,{cwd:dir});
            expect(result.exitCode,result.stderr.toString()).toBe(0);
            expect(result.stdout.toString().trim()).toBe(run());
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},160_000);
