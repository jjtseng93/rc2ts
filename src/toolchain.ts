import {stringToken} from "./record-code";
import {read,inside,print,bind} from "./choice-head";
import {sections,definition,distinct} from "./expansion-bridge";
import {find} from "./query-contract";
import {linkerHints,literal} from "./toolchain-hints";
import {backendTarget} from "./backend-target";
import {matchArms,parts as split} from "./fragment";
import {type Row,parts} from "./item-syntax";
import {signature} from "./lint-handler";
import {need} from "./traversal-model";
import {checkSimilarity} from "./similarity";
import type {RecordIndex,RecordScope} from "./record-index";

// Match patterns remain ordered. A wildcard in a tuple variant binds
// neither field. Unlike a constructor it accepts patterns for both slots.
function patterns(t:Row,cfg:ReadonlySet<string>){
    const covered=new Set<string>();
    const table=matchArms(inside(t)).map(({pattern,value})=>{
        const tests=split(pattern,"|").map(p=>{
            const name=p[2],header="LinkerFlavor."+name;
            const x=read(p,p.length===3?"LinkerFlavor::@name":"LinkerFlavor::@name @@fields");
            const n=["Gnu","Darwin"].includes(name)?2:["WasmLld","Unix","Msvc"].includes(name)?1:0;
            need(!covered.has(name)&&!!n===!!x.fields,"unreachable linker variant");
            if(!n){
                need(["EmCc","Bpf","Llbc"].includes(name),"unit linker");
                covered.add(name);
                return header;
            }
            const fields=inside(x.fields,"("),args=fields.join("")===".."?Array<string>(n).fill("_"):
                parts(fields).map((field,i)=>{
                    if(field.join("")==="_")return "_";
                    const kind=i===1||name==="Msvc"?"Lld":"Cc";
                    const v=read(field,kind+"::@flag").flag[0];
                    need(v==="Yes"||v==="No","linker switch");
                    return kind+"."+v;
                });
            need(args.length===n,"linker arity");
            if(args.every(x=>x==="_"))covered.add(name);
            return header+"("+args.join(",")+")";
        });
        const v=value[0]==="{"?inside(value):value;
        const gcc=bind(v,'if cfg!(any(target_os="solaris",target_os="illumos")){@@a}else{@@b}');
        const em=bind(v,`if cfg!(windows)&&!env::var_os("PATH").is_some_and(|path|{
            env::split_paths(&path).any(|dir|dir.join("emcc.exe").is_file())
        }){@@a}else{@@b}`);
        const result=gcc?(cfg.has("target_os=solaris")||cfg.has("target_os=illumos")?gcc.a:gcc.b):em?em.b:v;
        return "                    [["+tests.join(",")+"],"+literal(result)+"],";
    }).join("\n");
    need(covered.size===8,"incomplete linker flavor match");
    return table;
}

function toolInputs(ctx:RecordIndex,s:RecordScope){
    const session=definition(s,"Session","struct","rustc_session::session");
    const config=definition(s,"LinkerFeaturesCli","struct","rustc_session::config");
    const target=find(s,"LinkerFlavor");
    need(target.owner.id==="rustc_target::spec"&&target.kind==="enum","target flavor");
    const spec=target.owner;
    for(const name of ["Cc","Lld","LinkerFlavorCli"])definition(s,name,"enum",spec.id);
    signature(spec,"pub struct LinkerFeatures:u8{const CC=1<<0;const LLD=1<<1;}");
    signature(config,"pub struct LinkerFeaturesCli{pub enabled:LinkerFeatures,pub disabled:LinkerFeatures,}");
    signature(session,"pub fn dcx(&self)->DiagCtxtHandle<'_>");
    signature(spec,"pub linker:Option<StaticCow<str>>");
    signature(spec,"pub linker_flavor:LinkerFlavor");
    const options=config.parent?.()?.child("options");
    signature(options,"linker:Option<PathBuf> =");
    signature(options,"linker_flavor:Option<LinkerFlavorCli> =");
    signature(options,"linker_features:LinkerFeaturesCli =");
    const diagnostic=definition(s,"diagnostics::LinkerFileStem","struct","rustc_codegen_ssa::diagnostics");
    signature(diagnostic,'#[diag("couldn\'t extract file stem from specified linker")]pub(crate) struct LinkerFileStem;');
    const {target:via}=backendTarget(ctx,target);
    const {tags,hints}=linkerHints(ctx,spec);
    const api=ctx.provide(s,"api",`import {LinkerFlavor as Flavor,LinkerFlavorCli as Cli,Cc,Lld} from "${via}";
import {PathBuf,Option} from "@rc2ts/toolchain";
import {LinkerFlavorTag as Tag,LinkerFlavorCliTag as LinkerFlavorCli} from "${tags}";
export * from "@rc2ts/toolchain";
export type LinkerFlavor=Flavor;
export {LinkerFlavorCli};
export const _=null;
type Pattern={tag:number,v0:number|null|undefined,v1:number|null|undefined};
export const LinkerFlavor={
    Gnu(v0:Cc|null,v1:Lld|null):Pattern{return {tag:Tag.Gnu,v0,v1};},
    Darwin(v0:Cc|null,v1:Lld|null):Pattern{return {tag:Tag.Darwin,v0,v1};},
    WasmLld(v0:Cc|null):Pattern{return {tag:Tag.WasmLld,v0,v1:null};},
    Unix(v0:Cc|null):Pattern{return {tag:Tag.Unix,v0,v1:null};},
    Msvc(v0:Lld|null):Pattern{return {tag:Tag.Msvc,v0,v1:null};},
    get EmCc(){return {tag:Tag.EmCc,v0:null,v1:null};},
    get Bpf(){return {tag:Number(Tag.Bpf),v0:null,v1:null};},
    get Llbc(){return {tag:Tag.Llbc,v0:undefined,v1:undefined} as const;},
};
export function match(f:Flavor,arms:[Pattern[],string][]){
    for(let i=0;i<arms.length;i++){
        const patterns=arms[i][0];
        for(let j=0;j<patterns.length;j++){
            const p=patterns[j];
            if(p.tag===f.tag&&(p.v0==null||p.v0===f.v0)&&(p.v1==null||p.v1===f.v1))return arms[i][1];
        }
    }
    throw Error("unmatched variant");
}
export enum LinkerFeatures{CC=1,LLD=2}
export class Features{
    constructor(readonly bits:number){}
    contains(f:LinkerFeatures){return (this.bits&f)===f;}
}
export interface LinkerFeaturesCli{
    enabled:Features;
    disabled:Features;
}
export const diagnostics={LinkerFileStem:"couldn't extract file stem from specified linker"} as const;
export interface Session{
    dcx():{emit_fatal(diagnostic:typeof diagnostics.LinkerFileStem):never};
    opts:{cg:{
        linker:Option<PathBuf>;
        linker_flavor:Option<Cli>;
        linker_features:LinkerFeaturesCli;
    }};
    target:{linker:Option<string>;linker_flavor:LinkerFlavor};
}
`);
    return {api,via,hints};
}

function link(ctx:RecordIndex,s:RecordScope,cfg:ReadonlySet<string>){
    const {uses,items}=s.source(),d=items.get("linker_and_flavor");
    need(d&&!d.attrs.length,"toolchain selection");
    const imports=`use std::path::PathBuf;
use std::env;
use rustc_session::config::LinkerFeaturesCli;
use rustc_session::Session;
use rustc_span::bug;
use rustc_target::spec::{Cc,LinkerFeatures,LinkerFlavor,LinkerFlavorCli,Lld};
use crate::diagnostics;
`;
    for(const syntax of imports.trim().split("\n")){
        const p=syntax.replace(/^use /,"").slice(0,-1);
        const prefix=p.slice(0,p.includes("{")?p.indexOf("{"):p.lastIndexOf("::")+2);
        const names=p.slice(prefix.length).replace(/[{}]/g,"").split(",");
        need(uses.some(row=>row.join("").startsWith("use"+prefix)&&names.every(n=>row.includes(n))),p);
    }
    const a=read(d.row,`pub fn linker_and_flavor(sess: &Session) -> (PathBuf, LinkerFlavor) {
    fn infer_from(
        sess: &Session,
        linker: Option<PathBuf>,
        flavor: Option<LinkerFlavor>,
        features: LinkerFeaturesCli,
    ) -> Option<(PathBuf, LinkerFlavor)> {
        let flavor = flavor.map(|flavor| adjust_flavor_to_features(flavor, features));
        match (linker, flavor) {
            (Some(linker), Some(flavor)) => Some((linker, flavor)),
            (None, Some(flavor)) => Some((
                PathBuf::from(match flavor @@arms),
                flavor,
            )),
            (Some(linker), None) => {
                let stem = linker.file_stem().and_then(|stem| stem.to_str()).unwrap_or_else(|| {
                    sess.dcx().emit_fatal(diagnostics::LinkerFileStem);
                });
                let flavor = sess.target.linker_flavor.with_linker_hints(stem);
                let flavor = adjust_flavor_to_features(flavor, features);
                Some((linker, flavor))
            }
            (None, None) => None,
        }
    }
    fn adjust_flavor_to_features(
        flavor: LinkerFlavor,
        features: LinkerFeaturesCli,
    ) -> LinkerFlavor {
        if features.enabled.contains(LinkerFeatures::LLD) {
            flavor.with_lld_enabled()
        } else if features.disabled.contains(LinkerFeatures::LLD) {
            flavor.with_lld_disabled()
        } else {
            flavor
        }
    }
    let features = sess.opts.cg.linker_features;
    let linker_flavor = match sess.opts.cg.linker_flavor {
        Some(LinkerFlavorCli::Llbc) => Some(LinkerFlavor::Llbc),
        linker_flavor => {
            linker_flavor.map(|flavor| sess.target.linker_flavor.with_cli_hints(flavor))
        }
    };
    if let Some(ret) = infer_from(sess, sess.opts.cg.linker.clone(), linker_flavor, features) {
        return ret;
    }
    if let Some(ret) = infer_from(
        sess,
        sess.target.linker.as_deref().map(PathBuf::from),
        Some(sess.target.linker_flavor),
        features,
    ) {
        return ret;
    }
    bug!(@@fatal);
}
`);
    const {api,via,hints}=toolInputs(ctx,s);
    const ts=`import {Cc,Lld} from "${via}";
import {with_cli_hints,with_linker_hints,with_lld_enabled,with_lld_disabled} from "${hints}";
import {LinkerFeatures,LinkerFeaturesCli,Session,PathBuf,Option,Some,None,bug,diagnostics,LinkerFlavor,LinkerFlavorCli,_,match} from "./link.api";
export function linker_and_flavor(sess:Session):[PathBuf,LinkerFlavor]{
    function infer_from(
        sess:Session,
        linker:Option<PathBuf>,
        flavor:Option<LinkerFlavor>,
        features:LinkerFeaturesCli,
    ):Option<[PathBuf,LinkerFlavor]>{
        flavor=flavor?Some(adjust_flavor_to_features(flavor,features)):None;
        if(linker&&flavor)return Some([linker,flavor]);
        if(flavor){
            return Some([
                PathBuf.from(match(flavor,[
${patterns(a.arms,cfg)}
                ])),flavor,
            ]);
        }
        if(linker){
            let stem=linker.file_stem().and_then(stem=>stem.to_str()).unwrap_or_else(()=>{
                return sess.dcx().emit_fatal(diagnostics.LinkerFileStem);
            });
            let flavor=with_linker_hints(sess.target.linker_flavor,stem);
            flavor=adjust_flavor_to_features(flavor,features);
            return Some([linker,flavor]);
        }
        return None;
    }
    function adjust_flavor_to_features(flavor:LinkerFlavor,features:LinkerFeaturesCli):LinkerFlavor{
        if(features.enabled.contains(LinkerFeatures.LLD)){
            return with_lld_enabled(flavor);
        }else if(features.disabled.contains(LinkerFeatures.LLD)){
            return with_lld_disabled(flavor);
        }else return flavor;
    }
    let features=sess.opts.cg.linker_features;
    let linker_flavor=sess.opts.cg.linker_flavor;
    let flavor=linker_flavor!==None&&linker_flavor.tag===LinkerFlavorCli.Llbc?Some(LinkerFlavor.Llbc):
        linker_flavor?Some(with_cli_hints(sess.target.linker_flavor,linker_flavor)):None;
    let ret=infer_from(sess,sess.opts.cg.linker?.clone()??None,flavor,features);
    if(ret)return ret;
    ret=infer_from(sess,sess.target.linker==null?None:Some(PathBuf.from(sess.target.linker)),Some(sess.target.linker_flavor),features);
    if(ret)return ret;
    return bug(${literal(a.fatal)});
}
`;
    checkSimilarity(s.id,imports+d.row.join(" "),ts);
    return {api,method:ctx.provide(s,"toolchain",ts)};
}

export function toolchain(t:Row,get:()=>RecordIndex,cfg:ReadonlySet<string>){
    if(!["linker_and_flavor","file_name","set_file_name","replace"].every(n=>t.includes(n)))return;
    need(cfg.has("unix")&&!cfg.has("windows"),"only UTF-8 Unix toolchain paths are supported");
    const m=sections(t);
    read(m.imports,"use std::path::PathBuf;use rustc_codegen_ssa::back::link::linker_and_flavor;use rustc_session::Session;");
    need(m.items.length===1,"toolchain item");
    const [item]=m.items;
    const a=read(item.body,`pub(crate) fn @name(sess:&Session,@tool:&str)->PathBuf{
        let(mut linker,_linker_flavor)=linker_and_flavor(sess);
        let linker_file_name=linker.file_name().unwrap().to_str().expect(@@message);
        if linker_file_name==@@direct {
            if @tool!=@@toolname {linker.set_file_name(@tool)}
        }else{
            let tool_file_name=linker_file_name @@@replace;
            linker.set_file_name(tool_file_name)
        }
        linker
    }`);
    distinct([a.name[0],a.tool[0],"linker","linker_file_name","_linker_flavor","tool_file_name","sess","linker_and_flavor","PathBuf"]);
    literal(a.message);
    const edits:string[]=[];
    for(let i=0;i<a.replace.length;i+=7){
        const p=read(a.replace.slice(i,i+7),".replace(@@search,@tool)",{tool:a.tool});
        need(stringToken(p.search[0]),"empty or invalid replacement pattern");
        edits.push(".replaceAll("+literal(p.search)+",()=>"+a.tool[0]+")");
    }
    const ctx=get();
    definition(ctx.scope,"Session","struct","rustc_session::session");
    const {api,method}=link(ctx,definition(ctx.scope,"linker_and_flavor","fn","rustc_codegen_ssa::back::link"),cfg);
    return [...m.header,`import {PathBuf,Session,str} from "${api}";
import {linker_and_flavor} from "${method}";`,...item.docs,...item.comments,print(a,`export function @name(sess:Session,@tool:str):PathBuf{
    let [linker,_linker_flavor]=linker_and_flavor(sess);
    let linker_file_name=linker.file_name().unwrap();`),`    if(linker_file_name===${literal(a.direct)}){
        if(${a.tool[0]}!==${literal(a.toolname)}){linker.set_file_name(${a.tool[0]})}
    }else{
        let tool_file_name=linker_file_name${edits.join("")};
        linker.set_file_name(tool_file_name)
    }
    return linker
}
`,...m.footer].join("\n");
}
