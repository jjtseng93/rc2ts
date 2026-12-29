// Lower an option parser followed by the public compiletest_rs runner API.
// The external runner is required at the boundary, including both effects
// (link_deps, clean_rmeta); it is not a Rust module counted as translated.
import {bind,braces,inside,read} from "./choice-head";
import {sections} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {requireCode,source} from "./jit-lanes";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {statements} from "./visitor-syntax";

const types=new Map([
    ["mode","Mode"],["src_base","PathBuf"],["build_base","PathBuf"],["filters","Vec<String>"],
    ["llvm_filecheck","Option<PathBuf>"],["strict_headers","bool"],["target_rustcflags","Option<String>"]
]);
function verifyApi(s:RecordScope){
    for(const [p,expected] of [["PathBuf","std::path::PathBuf"],["std::env::args","std::env::args"],["std::process::exit","std::process::exit"]]){
        need(s.find(p.split("::"))?.external===expected,"unresolved "+p);
    }
    const cfg=s.find(["compiletest_rs","Config"]),mode=s.find(["compiletest_rs","common","Mode"]),run=s.find(["compiletest_rs","run_tests"]);
    need(cfg?.kind==="struct"&&cfg.name==="Config"&&mode?.kind==="enum"&&mode.name==="Mode"&&cfg.owner===mode.owner&&
        run?.kind==="fn"&&run.name==="run_tests"&&run.owner.registry==="compiletest_rs-0.11.2"&&
        run.owner.child("common")===cfg.owner,"unresolved compiletest_rs API");
    const root=source(run.owner),common=source(cfg.owner);
    requireCode(root,"pub fn run_tests(config:&Config){");
    const start=requireCode(common,"pub struct Config {")-1,end=groupEnd(common,start);
    for(const [field,type] of types)requireCode(common.slice(start,end),"pub "+field+":"+type+",");
    const m=requireCode(common,"pub enum Mode {")-1;
    need(parts(inside(common.slice(m,groupEnd(common,m)))).some(p=>p.length===1&&p[0]==="Assembly"),"missing assembly mode");
    requireCode(common,"impl Default for Config {fn default()->Config{");
    const i=requireCode(common,"impl Config{")-1,methods=common.slice(i,groupEnd(common,i));
    requireCode(methods,"pub fn link_deps(&mut self){");
    requireCode(methods,"pub fn clean_rmeta(&self){");
}
function literal(t:Row){
    const str=stringToken(t[0]);need(t.length===1&&str!==undefined,"expected string");
    return str;
}
const q=(t:Row)=>JSON.stringify(literal(t));
const reserved=new Set(["PathBuf","std","quoted","Err","Ok","Result","Compiletest","main","compiletest_rs","console","undefined","result"]);
function local(s:string){
    need(!reserved.has(s)&&typeName(s)===s,"reserved runner name");
    return s;
}
function options(row:Row,record:string,fields:Map<string,string>){
    const a=read(row,`impl ${record} {
        fn new()->Result<Self,String>{
            let mut @args=std::env::args().skip(@@skip);
            let mut @config=Self::default();
            while let Some(@arg)=@args.next(){match @arg.as_str() @@arms}
            if @config.@path.is_none(){Err(@@missing.to_owned())}
            else if @config.@flags.is_empty(){Err(@@empty.to_owned())}
            else {Ok(@config)}
        }
    }`);
    const args=local(a.args[0]),config=local(a.config[0]),arg=local(a.arg[0]);
    need(fields.get(a.path[0])==="Option<PathBuf>"&&fields.get(a.flags[0])==="Vec<String>"&&
        new Set([args,config,arg,record,"path"]).size===5&&/^(0|[1-9]\d*)$/.test(a.skip[0])&&Number.isSafeInteger(Number(a.skip[0])),"invalid parser locals");
    const arms=inside(a.arms),cases:string[]=[],seen=new Set<string>();
    for(let i=0;i<arms.length;){
        if(arms[i]===arg){
            const failure=read(arms.slice(i),"@arg=>return Err(format!(@@msg)),",a);
            const msg=literal(failure.msg),suffix="{"+arg+":?}";
            need(msg.endsWith(suffix)&&!/[{}]/.test(msg.slice(0,-suffix.length)),"unsupported argument formatting");
            cases.push("default:return Err("+JSON.stringify(msg.slice(0,-suffix.length))+"+quoted("+arg+"));");
            break;
        }
        const end=groupEnd(arms,i+2),arm=read(arms.slice(i,end),"@@key=>@@body");
        const key=q(arm.key),body=inside(arm.body);
        need(!seen.has(key),"duplicate flag");seen.add(key);
        let code:string;
        const map=bind(body,"@config.@key=@args.next().map(PathBuf::from);",a);
        const push=bind(body,"if let Some(@temp)=@args.next(){@config.@key.push(@temp);}",a);
        if(map){
            need(fields.get(map.key[0])==="Option<PathBuf>","expected path field");
            code="let path="+args+".next();\n"+config+"."+map.key[0]+"=path===undefined?null:PathBuf.from(path);\nbreak;";
        }else if(push){
            const tmp=local(push.temp[0]);
            need(fields.get(push.key[0])==="Vec<String>"&&tmp!==args&&tmp!==config,"invalid push");
            code="let "+tmp+"="+args+".next();\nif("+tmp+"!==undefined)"+config+"."+push.key[0]+".push("+tmp+");\nbreak;";
        }else{
            const rest=read(body,"@config.@key.extend(&mut @args);break;",a);
            need(fields.get(rest.key[0])==="Vec<String>","invalid extension");
            // extend exhausts the argument iterator.
            code=args+".extend("+config+"."+rest.key[0]+");\nbreak;";
        }
        cases.push("case "+key+":"+braces(code));
        i=end+(arms[end]===","?1:0);
    }
    need(cases.at(-1)?.startsWith("default:"),"missing argument fallback");
    const body=[
        "let "+args+"=std.env.args().skip("+a.skip[0]+");","let "+config+"=new "+record+"();",
        "let "+arg+";","while(("+arg+"="+args+".next())!==undefined)"+braces("switch("+arg+")"+braces(cases.join("\n"))),
        "if("+config+"."+a.path[0]+"===null){return Err("+q(a.missing)+");}",
        "else if(!"+config+"."+a.flags[0]+".length){return Err("+q(a.empty)+");}",
        "else{return Ok("+config+");}"
    ];
    return "static new():Result<"+record+",string>"+braces(body.join("\n"));
}
function runner(row:Row,record:string,fields:Map<string,string>){
    const p=read(row,`fn main(){
        let ${record} @@names=match ${record}::new(){
            Ok(@c)=>@c,Err(@err)=>{eprintln!(@@msg);std::process::exit(@@code);}
        };
        let mut @suite=compiletest_rs::Config::default();
        @@@rest
    }`);
    const suite=local(p.suite[0]),names=parts(inside(p.names)).map(x=>local(read(x,"@name").name[0]));
    need(!names.includes(suite)&&new Set(names).size===fields.size&&names.length===fields.size&&names.every(n=>fields.has(n)),"invalid config destructuring");
    need(literal(p.msg)==="{"+p.err[0]+"}"&&/^\d{1,3}$/.test(p.code[0])&&Number(p.code[0])<=255,"invalid error exit");
    const code=["let result="+record+".new();","if(!result.ok)"+braces("console.error(result.error);\nreturn std.process.exit("+p.code[0]+");"),
        "let {"+names.join(",")+"}=result.value;","let "+suite+"=compiletest_rs.Config.default();"];
    const moved=new Set<string>();
    for(const s of statements(p.rest)){
        if(s.tail){
            read(s.head,"compiletest_rs::run_tests(&@suite)",p);
            code.push("compiletest_rs.run_tests("+suite+");");continue;
        }
        const method=bind(s.head,"@suite.@id()",p);
        if(method){
            const id=method.id[0];
            need(id==="link_deps"||id==="clean_rmeta","unknown runner method");
            code.push(suite+"."+id+"();");continue;
        }
        const assignment=read(s.head,"@suite.@id=@@@rhs",p),id=assignment.id[0],r=assignment.rhs;
        const ty=types.get(id);
        let expr:string;
        if(ty==="Mode"){read(r,"compiletest_rs::common::Mode::Assembly");expr=r.join("").replaceAll("::",".");}
        else if(ty==="PathBuf")expr="PathBuf.from("+q(read(r,"PathBuf::from(@@value)").value)+")";
        else if(ty==="bool"){need(r.length===1&&["true","false"].includes(r[0]),"expected bool");expr=r[0];}
        else if(ty==="Option<String>"){
            const a=read(r,"Some(@src.join(@@sep))"),key=a.src[0];
            need(fields.get(key)==="Vec<String>"&&!moved.has(key),"invalid string join");
            expr=key+".join("+q(a.sep)+")";
        }else{
            need(ty&&r.length===1&&fields.get(r[0])===ty&&!moved.has(r[0]),"unexpected config value");
            moved.add(r[0]);expr=r[0];
        }
        code.push(suite+"."+id+"="+expr+";");
    }
    need(code.at(-1)?.startsWith("compiletest_rs.run_tests("),"missing suite");
    return "export function main<M>(compiletest_rs:Compiletest<M>)"+braces(code.join("\n"));
}
export function compiletestProgram(tokens:Row,scope:RecordScope){
    const m=sections(tokens);
    read(m.imports,"use std::path::PathBuf;");
    need(m.items.length===3,"expected parser and entry");
    verifyApi(scope);
    const head=read(m.items[0].body,"#[derive(Default)] struct @name @@fields"),record=local(head.name[0]);
    const fields=new Map<string,string>(),decl:string[]=[];
    for(const f of parts(inside(head.fields))){
        const field=read(f,"@key:@@@type"),key=local(field.key[0]),type=field.type.join("");
        need(!fields.has(key)&&["Option<PathBuf>","Vec<String>"].includes(type),"unsupported option field");
        fields.set(key,type);decl.push(key+(type==="Vec<String>"?":string[]=[];":":PathBuf|null=null;"));
    }
    const config=options(m.items[1].body,record,fields);
    return [...m.header,'import {PathBuf,std,quoted,Err,Result,Ok,Compiletest} from "@rc2ts/compiletest";',
        ...m.items[0].docs,...m.items[0].comments,...m.items[1].docs,...m.items[1].comments,
        "class "+record+"{",indent([...decl,config].join("\n")),"}",...m.items[2].docs,...m.items[2].comments,
        runner(m.items[2].body,record,fields),...m.footer].join("\n")+"\n";
}
