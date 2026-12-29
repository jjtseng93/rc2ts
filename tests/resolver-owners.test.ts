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
import {MainDefinition,PartialRes,PerOwnerResolverData,Reexport} from "../output/rustc_middle/src/middle/resolve";
import {DefKind,Failure,type DefId,type LocalDefId,type Span} from "../output/rustc_middle/src/middle/resolve.api";

const root=resolve(import.meta.dir,".."),compiler=join(root,"compiler"),output=join(root,"output");
const path="rustc_middle/src/middle/resolve",file=join(compiler,path+".rs"),target=join(output,path+".ts");
const read=(p:string)=>readFileSync(p,"utf8");

test("resolver records retain data, owner fields and method bodies on both targets",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"resolver-records-"));
    try{
        const vec=join(dir,"smallvec-1.16.6");
        await Bun.write(join(vec,"Cargo.toml"),'[package]\nname="smallvec"\nversion="1.16.6"\nedition="2021"\n');
        await Bun.write(join(vec,"src/lib.rs"),"pub struct SmallVec<A>(A);");
        const deps=[...await passSources(dir),vec];
        for(const arch of ["arm64","x64"]){
            const db=moduleIndex(compiler,output,hostCfg(arch),await deriveRegistration(dir),"../rust/library",deps);
            const resolver=db.resolver(file,target,dep=>{try{return read(db.target(dep))}catch{return undefined}},true);
            const gen=(text:string)=>translate(text,target,resolver);
            const rs=read(file),ts=gen(rs);
            expect(read(target)).toEndWith(ts);
            expect(similarity(rs,ts)).toBeGreaterThanOrEqual(.6);
            for(const line of rs.match(/\/\/[^\n]+/g)??[])expect(ts).toContain(line.trimEnd());
            const changed=gen(rs.replaceAll("main_def:","入口:").replace("PartialCall(DefId","轉送(DefId")
              .replace("pub proc_macros:","// 🦀\n    pub extra: Vec<LocalDefId>,\n    pub proc_macros:"));
            expect(changed).toContain("入口:Option<MainDefinition>");
            expect(changed).toContain('tag:"轉送"');
            expect(changed).toContain("extra:Vec<LocalDefId>");
            expect(changed).toContain("// 🦀");
            for(const [before,after] of [
                ["rustc_ast::node_id::NodeMap","crate::node_id::NodeMap"],["DefKind::Fn","DefKind::Mod"],
                ["base_res == Res::Err","base_res != Res::Err"],["unresolved_segments = 0","unresolved_segments = 1"],
                ["self.label_res_map.get","self.lifetimes_res_map.get"],["lifetime_elision_allowed: bool = false","lifetime_elision_allowed: bool = true"],
                ["Reexport::MacroUse | ",""],["Ambig(ErrorGuaranteed)","Ambig(Unknown)"],
            ]){
                expect(rs).toContain(before);
                expect(()=>gen(rs.replace(before,after))).toThrow();
            }
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},120000);

test("partial path length is bounded, errors normalize and owner maps are distinct",()=>{
    const r={tag:"Local",id:0} as const;
    const p=PartialRes.with_unresolved_segments(r,0xffffffff);
    expect(p.unresolved_segments()).toBe(0xffffffff);
    expect(p.full_res()).toBeNull();
    expect(p.base_res()).toBe(r);
    expect(()=>p.expect_full_res()).toThrow("unexpected unresolved segments");
    for(const value of [-1,1.5,0x100000000])expect(()=>PartialRes.with_unresolved_segments(r,value)).toThrow("Path had 2^32");
    const e=new Failure();
    expect(PartialRes.with_unresolved_segments(e,0x100000000).expect_full_res()).toBe(e);
    const local={local_def_index:2} as unknown as LocalDefId;
    const a=PerOwnerResolverData.new(1,local),b=PerOwnerResolverData.new(3,local);
    a.label_res_map.set(0,0);
    a.lifetimes_res_map.set(2,{tag:"ElidedAnchor",start:4,end:8});
    expect(a.get_label_res(0)).toBe(0);
    expect(a.get_lifetime_res(2)).toEqual({tag:"ElidedAnchor",start:4,end:8});
    expect(a.extra_lifetime_params(1)).toEqual([]);
    a.extra_lifetime_params_map.set(1,[]);
    expect(a.extra_lifetime_params(1)).toBe(a.extra_lifetime_params_map.get(1)!);
    expect(b.get_label_res(0)).toBeNull();
    expect(b.get_lifetime_res(2)).toBeNull();
    const id={index:5,krate:0} as unknown as DefId;
    for(const tag of ["Single","Glob","ExternCrate"] as const)expect(Reexport.id({tag,value:id})).toBe(id);
    for(const tag of ["MacroUse","MacroExport"] as const)expect(Reexport.id({tag})).toBeNull();
    const span={lo:1,hi:2} as unknown as Span;
    expect(new MainDefinition({tag:"Def",kind:DefKind.Mod,def_id:id},false,span).opt_fn_def_id()).toBeNull();
    expect(new MainDefinition(r,true,span).opt_fn_def_id()).toBeNull();
});

test("resolver and consuming path, lifetime and owner methods compile together",()=>{
    const dir=mkdtempSync(join(tmpdir(),"record-resolver-native-"));
    try{
        for(const f of [path,path+".api"])expect(auditProbe(dir,join(output,f+".ts")).causes).toBe(0);
        const caller="tests/resolver-owners-aot.ts";
        const {causes,probe,log}=buildProbe(dir,caller);
        expect(causes,log).toBe(0);
        for(const command of [[process.execPath,caller],[probe]]){
            const r=Bun.spawnSync(command,{cwd:root});
            expect(r.exitCode,r.stderr.toString()).toBe(0);
            expect(r.stdout.toString().trim()).toBe("owner paths OK");
        }
    }finally{rmSync(dir,{recursive:true,force:true});}
},120000);
