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
import {
    Path,StableHasher,Hash128,DummyStableHashCtxt,DenseBitSet,BitMatrix,assert_ne,isize,
} from "../output/rustc_data_structures/src/stable_hash/tests.api";
import {Component,Prefix,PrefixComponent,TagByte} from "../output/rustc_data_structures/src/stable_hash.paths";
const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const path="rustc_data_structures/src/stable_hash/tests",file=join(compiler,path+".rs"),target=join(output,path+".ts");
const read=(p:string)=>readFileSync(p,"utf8");

test("resolve hash tests, macro calls, bit storage and path tags on both targets",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"input-hash-"));
    try{
        const deps=[...await passSources(dir),await hashDependency(dir)];
        for(const arch of ["arm64","x64"]){
            const db=moduleIndex(compiler,output,hostCfg(arch).add("test"),await deriveRegistration(dir),"../rust/library",deps);
            const resolver=db.resolver(file,target,dep=>read(db.target(dep)),true);
            const gen=(text:string)=>translate(text,target,resolver);
            const rs=read(file),ts=gen(rs);
            expect(read(target)).toEndWith(ts);
            expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
            for(const line of rs.match(/\/\/[^\n]+/g)??[])expect(ts).toContain(line);
            const renamed=gen(rs.replaceAll("test_type","試算").replaceAll("Foo","樣本").replace("foo","資料🦀")
                .replaceAll("check_hash","verify_hash").replaceAll("test_hash_bit_set","sets")
                .replace("0xAAAAAA, 0xAAAAAAAA","0xAAAAAA, 0x99887766"));
            expect(renamed).toContain("試算(i128)");
            expect(renamed).toContain("class 樣本");
            expect(renamed).toContain('Path.new("資料🦀")');
            expect(renamed).toContain("verify_hash(0xAAAAAA,0x99887766)");
            expect(renamed).toContain("function sets()");
            for(const [before,after] of [
                ["std::path::Path","crate::Path"],["use super::*","use crate::*"],
                ["test_type!(u16)","test_type!(i8)"],["0xAA, 0xAAAA","0x10000000000000000, 0xAAAA"],
                ["&mut item.b","&mut item.a"],["u64::MAX","u64::MIN"],["assert_ne!","assert_eq!"],
                ["&Path::new","&Path::default"],["self.b.stable_hash","self.a.stable_hash"],
                ["b as isize, a as isize","a as isize, b as isize"],
            ]){
                expect(rs).toContain(before);
                expect(()=>gen(rs.replace(before,after))).toThrow();
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("bit words, domain shape and signed compression are observable",()=>{
    const a=DenseBitSet.new_empty(65),b=DenseBitSet.new_empty(65);
    expect(()=>assert_ne(a,b)).toThrow();
    b.words.set(1,1n);
    assert_ne(a,b);
    const m=BitMatrix.new(2,65);
    expect(m.words.length).toBe(4);
    m.words.set(2,1n<<63n);
    const actual=StableHasher.new(),expected=StableHasher.new();
    DenseBitSet.stable_hash_inner(b,actual);
    BitMatrix.stable_hash_inner(m,actual);
    expected.write_usize(65);expected.write_u64(0n);expected.write_u64(1n);
    expected.write_usize(2);expected.write_usize(65);
    for(const w of [0n,0n,1n<<63n,0n])expected.write_u64(w);
    const cx=new DummyStableHashCtxt();
    for(const v of [254n,255n,0xffffffffffffffffn])isize(v).stable_hash(cx,actual);
    expected.write(Uint8Array.of(254,255));expected.write_u64(255n);
    expected.write_u8(255);expected.write_u64(0xffffffffffffffffn);
    expect(actual.finish(Hash128)).toEqual(expected.finish(Hash128));
    expect(()=>cx.stable_hash_controls()).toThrow();
});

test("UTF-8, empty paths, prefixes, dot and parent components have distinct framing",()=>{
    const h=StableHasher.new(),expected=StableHasher.new(),cx=new DummyStableHashCtxt();
    const path=Path.new("./🦀/./../"),normal=path.components()[1];
    if(normal.tag!==Component.Normal)throw Error();
    path.stable_hash(cx,h);
    expected.write_u8(0);
    expected.write_usize(0);expected.write_u8(8);
    expected.write_usize(1);expected.write_u8(10);expected.write_usize(4);expected.write(new TextEncoder().encode("🦀"));
    expected.write_usize(2);expected.write_u8(9);expected.write_u8(11);
    Path.new("").stable_hash(cx,h);
    expected.write_u8(0);expected.write_u8(11);
    const os_str=normal.os_str,letter=new TagByte(67);
    for(const v of [
        new PrefixComponent({tag:Prefix.Verbatim,os_str}),
        new PrefixComponent({tag:Prefix.VerbatimUNC,host:os_str,share:os_str}),
        new PrefixComponent({tag:Prefix.VerbatimDisk,letter}),
        new PrefixComponent({tag:Prefix.DeviceNS,os_str}),
        new PrefixComponent({tag:Prefix.UNC,host:os_str,share:os_str}),
        new PrefixComponent({tag:Prefix.Disk,letter}),
    ]){
        new Path([{tag:Component.Prefix,prefix:v}]).stable_hash(cx,h);
        expected.write_u8(0);expected.write_usize(0);
        const tag=v.kind().tag;
        expected.write_u8(tag+1);
        if(tag===Prefix.Disk||tag===Prefix.VerbatimDisk)expected.write_u8(67);
        else{
            os_str.stable_hash(cx,expected);
            if(tag===Prefix.UNC||tag===Prefix.VerbatimUNC)os_str.stable_hash(cx,expected);
        }
        expected.write_u8(11);
    }
    expect(h.finish(Hash128)).toEqual(expected.finish(Hash128));
});

test("stable hash tests and nonempty word collections compile together",()=>{
    const dir=mkdtempSync(join(tmpdir(),"input-hash-native-"));
    try{
        const owner="rustc_data_structures/src/stable_hash",bits="rustc_index/src/bit_set";
        for(const f of [path,path+".api",owner+".paths",owner+".parts",bits+".hashed",bits+".hash"]){
            const r=auditProbe(dir,join(output,f+".ts"));
            expect(r.causes,f).toBe(0);
        }
        const caller="tests/hash-tests-aot.ts";
        const {causes,probe,log}=buildProbe(dir,caller);
        expect(causes,log).toBe(0);
        for(const command of [[process.execPath,caller],[probe]]){
            const r=Bun.spawnSync(command,{cwd:root});
            expect(r.exitCode,r.stderr.toString()).toBe(0);
            expect(r.stdout.toString().trim()).toBe("39703623124013767577073681812230276202n");
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},180000);
