// Pattern dispatch uses the same cfg-selected variant ordinals as the
// generated target records. The payload fields are v0 and v1 in that API.
import type {RecordIndex,RecordScope} from "./record-index";
import {read,bind,inside} from "./choice-head";
import {parts,type Row} from "./item-syntax";
import {matchArms,parts as split} from "./fragment";
import {members} from "./receiver-types";
import {need} from "./traversal-model";
import {checkSimilarity} from "./similarity";
import {stringToken} from "./record-code";
import {groupEnd} from "./rust";

export function literal(t:Row){
    const x=stringToken(t[0]);
    need(x!==undefined&&t.length===1,"expected string literal");
    return JSON.stringify(x);
}

function discriminants(s:RecordScope,name:string){
    const d=s.source().items.get(name);
    need(d&&d.row[d.start]==="enum",name);
    const tags=new Map(parts(d.row.slice(d.row.indexOf("{")+1,-1)).map(v=>[v[0],v.join("")]));
    for(const shape of ["Gnu(Cc,Lld)","Darwin(Cc,Lld)","WasmLld(Cc)","Unix(Cc)","Msvc(Lld)","EmCc","Bpf","Llbc",
        ...name.endsWith("Cli")?["Gcc","Ld","Lld(LldFlavor)","Em"]:[]]){
        need(tags.get(shape.split("(")[0])===shape,"expected "+shape);
    }
    need(tags.size===(name.endsWith("Cli")?12:8),"exhaustive linker variants");
    return "export const enum "+name+"Tag{"+[...tags.keys()].join(",")+"}";
}

function hint(t:Row,field:string,names:Row=[]){
    if(t.join("")==="None")return "None";
    const {arg}=read(t,"Some(@@@arg)");
    const index=names.indexOf(arg[0]);
    if(index!==-1&&arg.length===1&&arg[0]===field.toLowerCase())return "Some(cli.v"+index+")";
    const flag=read(arg,field+"::@flag").flag[0];
    need(flag==="No"||flag==="Yes","hint value");
    return "Some("+field+"."+flag+")";
}
function pair(t:Row,names?:Row){
    const [cc,lld,...rest]=parts(inside(t,"("));
    need(!rest.length&&cc&&lld,"CLI hint pair");
    return "["+hint(cc,"Cc",names)+", "+hint(lld,"Lld",names)+"]";
}

function cli(t:Row){
    const seen=new Set<string>();
    const branches=matchArms(inside(t)).map(({pattern,value})=>{
        let slots:Row|undefined;
        const cases=split(pattern,"|").map(p=>{
            const k=p[2];
            const x=read(p,p.length===3?"LinkerFlavorCli::@variant":"LinkerFlavorCli::@variant @@args");
            const names=x.args?parts(inside(x.args,"(")).map(a=>a.join("")):[];
            need(!seen.has(k)&&(!slots||slots.join()===names.join()),"CLI slot layout");
            slots=names;seen.add(k);
            return "case LinkerFlavorCliTag."+k+":";
        });
        return "        "+cases.join(" ")+"return "+pair(value[0]==="{"?inside(value):value,slots)+";";
    });
    need(seen.size===12,"CLI hint exhaustiveness");
    return branches.join("\n");
}

function stemBranches(t:Row):string{
    const final=t[0]==="{";
    const i=final?0:t.indexOf("{"),end=groupEnd(t,i);
    need(i===0||t[0]==="if","stem test");
    const condition=final?"":split(t.slice(1,i),"||").map(p=>{
        const eq=bind(p,"stem==@@text");
        return eq?"stem=="+literal(eq.text):"stem.endsWith("+literal(read(p,"stem.ends_with(@@text)").text)+")";
    }).join("||");
    const body=t.slice(i+1,end-1);
    const value=bind(body,"Ok(Self::Llbc)")?"Ok(LinkerFlavor.Llbc)":"Err("+pair(read(body,"Err(@@value)").value)+")";
    if(final){need(end===t.length,"final linker fallback");return "return "+value+";";}
    need(t[end]==="else","linker fallback");
    return "if("+condition+"){\n        return "+value+";\n    }else "+stemBranches(t.slice(end+1));
}

export function linkerHints(ctx:RecordIndex,s:RecordScope){
    const block=s.source().implementations.map(d=>bind(d.row,"impl LinkerFlavor @@body")).find(x=>x)?.body;
    need(block,"linker impl");
    const methods=[...members(block,0)],rs=["impl LinkerFlavor{"];
    function method(name:string,pattern:string){
        const d=methods.find(d=>d.row[d.start+1]===name);
        need(d,name);
        rs.push(d.row.join(" "));
        return read(d.row,pattern);
    }
    const a=method("infer_cli_hints","fn infer_cli_hints(cli:LinkerFlavorCli)->(Option<Cc>,Option<Lld>){match cli @@cases}");
    const b=method("infer_linker_hints",`fn infer_linker_hints(linker_stem:&str)->Result<Self,(Option<Cc>,Option<Lld>)>{
        let stem=linker_stem.rsplit_once('-').and_then(|(lhs,rhs)|rhs.chars().all(char::is_numeric).then_some(lhs)).unwrap_or(linker_stem);
        @@@branches
    }`);
    method("with_hints",`fn with_hints(self, (cc_hint, lld_hint): (Option<Cc>, Option<Lld>)) -> LinkerFlavor {
        match self {
            LinkerFlavor::Gnu(cc, lld) => {
                LinkerFlavor::Gnu(cc_hint.unwrap_or(cc), lld_hint.unwrap_or(lld))
            }
            LinkerFlavor::Darwin(cc, lld) => {
                LinkerFlavor::Darwin(cc_hint.unwrap_or(cc), lld_hint.unwrap_or(lld))
            }
            LinkerFlavor::WasmLld(cc) => LinkerFlavor::WasmLld(cc_hint.unwrap_or(cc)),
            LinkerFlavor::Unix(cc) => LinkerFlavor::Unix(cc_hint.unwrap_or(cc)),
            LinkerFlavor::Msvc(lld) => LinkerFlavor::Msvc(lld_hint.unwrap_or(lld)),
            LinkerFlavor::EmCc | LinkerFlavor::Bpf | LinkerFlavor::Llbc => self,
        }
    }`);
    method("with_cli_hints",`pub fn with_cli_hints(self, cli: LinkerFlavorCli) -> LinkerFlavor {
        self.with_hints(LinkerFlavor::infer_cli_hints(cli))
    }`);
    method("with_linker_hints",`pub fn with_linker_hints(self, linker_stem: &str) -> LinkerFlavor {
        match LinkerFlavor::infer_linker_hints(linker_stem) {
            Ok(linker_flavor) => linker_flavor,
            Err(hints) => self.with_hints(hints),
        }
    }`);
    method("with_lld_enabled",`pub fn with_lld_enabled(self) -> LinkerFlavor {
        match self {
            LinkerFlavor::Gnu(cc, Lld::No) => LinkerFlavor::Gnu(cc, Lld::Yes),
            LinkerFlavor::Darwin(cc, Lld::No) => LinkerFlavor::Darwin(cc, Lld::Yes),
            LinkerFlavor::Msvc(Lld::No) => LinkerFlavor::Msvc(Lld::Yes),
            _ => self,
        }
    }`);
    method("with_lld_disabled",`pub fn with_lld_disabled(self) -> LinkerFlavor {
        match self {
            LinkerFlavor::Gnu(cc, Lld::Yes) => LinkerFlavor::Gnu(cc, Lld::No),
            LinkerFlavor::Darwin(cc, Lld::Yes) => LinkerFlavor::Darwin(cc, Lld::No),
            LinkerFlavor::Msvc(Lld::Yes) => LinkerFlavor::Msvc(Lld::No),
            _ => self,
        }
    }`);
    rs.push("}");
    const tags=ctx.provide(s,"tags",`export * from "@rc2ts/toolchain";
${discriminants(s,"LinkerFlavor")}
${discriminants(s,"LinkerFlavorCli")}
`);
    const ts=`import {LinkerFlavor,LinkerFlavorCli,Cc,Lld} from "./index";
import {LinkerFlavorTag,LinkerFlavorCliTag,Option,Some,None,Ok,Err,str,char,Result} from "./mod.tags";
function infer_cli_hints(cli:LinkerFlavorCli):[Option<Cc>,Option<Lld>] {
    switch(cli.tag) {
${cli(a.cases)}
        default:throw Error();
    }
}
function infer_linker_hints(linker_stem:str):Result<LinkerFlavor,[Option<Cc>,Option<Lld>]>{
    let stem=str(linker_stem).rsplit_once("-").and_then((lhs,rhs)=>rhs.chars().all(char.is_numeric).then_some(lhs)).unwrap_or(linker_stem);
    ${stemBranches(b.branches)}
}
function with_hints(self:LinkerFlavor,[cc_hint,lld_hint]:[Option<Cc>,Option<Lld>]):LinkerFlavor{
    switch(self.tag){
        case LinkerFlavorTag.Gnu:return LinkerFlavor.Gnu(Option(cc_hint).unwrap_or(self.v0),Option(lld_hint).unwrap_or(self.v1));
        case LinkerFlavorTag.Darwin:return LinkerFlavor.Darwin(Option(cc_hint).unwrap_or(self.v0),Option(lld_hint).unwrap_or(self.v1));
        case LinkerFlavorTag.WasmLld:return LinkerFlavor.WasmLld(Option(cc_hint).unwrap_or(self.v0));
        case LinkerFlavorTag.Unix:return LinkerFlavor.Unix(Option(cc_hint).unwrap_or(self.v0));
        case LinkerFlavorTag.Msvc:return LinkerFlavor.Msvc(Option(lld_hint).unwrap_or(self.v0));
        case LinkerFlavorTag.EmCc:case LinkerFlavorTag.Bpf:case LinkerFlavorTag.Llbc:return self;
        default:throw Error();
    }
}
export function with_cli_hints(self:LinkerFlavor,cli:LinkerFlavorCli):LinkerFlavor{
    return with_hints(self,infer_cli_hints(cli));
}
export function with_linker_hints(self:LinkerFlavor,linker_stem:str):LinkerFlavor{
    let hints=infer_linker_hints(linker_stem);
    return hints.ok?hints.value:with_hints(self,hints.error);
}
export function with_lld_enabled(self:LinkerFlavor):LinkerFlavor{
    switch(self.tag){
        case LinkerFlavorTag.Gnu:return self.v1===Lld.No?LinkerFlavor.Gnu(self.v0,Lld.Yes):self;
        case LinkerFlavorTag.Darwin:return self.v1===Lld.No?LinkerFlavor.Darwin(self.v0,Lld.Yes):self;
        case LinkerFlavorTag.Msvc:return self.v0===Lld.No?LinkerFlavor.Msvc(Lld.Yes):self;
        default:return self;
    }
}
export function with_lld_disabled(self:LinkerFlavor):LinkerFlavor{
    switch(self.tag){
        case LinkerFlavorTag.Gnu:return self.v1===Lld.Yes?LinkerFlavor.Gnu(self.v0,Lld.No):self;
        case LinkerFlavorTag.Darwin:return self.v1===Lld.Yes?LinkerFlavor.Darwin(self.v0,Lld.No):self;
        case LinkerFlavorTag.Msvc:return self.v0===Lld.Yes?LinkerFlavor.Msvc(Lld.No):self;
        default:return self;
    }
}
`;
    checkSimilarity(s.id,rs.join("\n"),ts);
    return {tags,hints:ctx.provide(s,"hints",ts)};
}
