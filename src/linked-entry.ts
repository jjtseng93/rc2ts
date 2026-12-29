// Local weak definitions form the default implementation. A provider
// overrides those fields/methods with its strong symbols. The C entry point
// keeps the ordinary argc/argv ABI; consumers link before calling it.
import {entryCrate} from "./c-entry";
import {staticValue} from "./static-program";
import {inside,read} from "./choice-head";
import {sections} from "./expansion-bridge";
import {attributes,declaration} from "./record-index";
import {typeName} from "./record-fields";
import {indent,stringToken} from "./record-code";
import {need} from "./traversal-model";
import {statements} from "./visitor-syntax";
import {groupEnd} from "./rust";
import {readDirective,type Directives,type ResolveUse} from "./use";
import type {Row} from "./item-syntax";

type Kind="fn"|"static"|"extern"|"pointer"|"weak";
const linkage=new Set(["weak","weak_odr","linkonce","linkonce_odr","available_externally"]);
function mode(attrs:Row[],foreign:boolean){
    let kind:string|undefined,unique=false;
    for(const a of attrs){
        if(!foreign&&a.join("")==="no_mangle"){need(!unique,"duplicate export");unique=true;continue;}
        if(!foreign&&(a.join("")==="inline"||a.join("")==="allow(unused_attributes)"))continue;
        need(!kind,"duplicate linkage");
        kind=stringToken(read(a,"linkage=@@value").value[0]);
        need(kind&&(linkage.has(kind)||foreign&&kind==="extern_weak"),"unrecognized linkage");
    }
    need(kind&&(foreign||unique),"missing C linkage");
    return kind;
}
function body(block:Row,symbols:Map<string,Kind>,reserved:Set<string>,locals=new Set<string>(),unsafe=false):string{
    const out:string[]=[];
    for(const stmt of statements(block)){
        const r=stmt.head;
        if(stmt.kind==="if"){
            need(stmt.block&&!stmt.otherwise&&!stmt.tail,"linked conditional");
            const a=read(r,"@@@value != @@rhs"),test=a.value;
            let lhs:string;
            if(test.length===1&&locals.has(test[0]))lhs=test[0];
            else if(test.length===1&&symbols.get(test[0])==="static")lhs="c."+test[0];
            else if(test.length===3&&test[1]==="("&&test[2]===")"&&symbols.get(test[0])==="fn")lhs="c."+test[0]+"()";
            else if(unsafe&&test.length===2&&test[0]==="*"&&["pointer","weak"].includes(symbols.get(test[1])??"")){
                lhs="read(c."+test[1]+")";
            }else{
                const name=read(test,"@id as usize").id[0];
                need(unsafe&&symbols.get(name)==="weak"&&a.rhs[0]==="0","only a weak address compared to zero is supported");
                lhs="c."+name;
                a.rhs=["null"];
            }
            const rhs=a.rhs[0]==="null"&&test[1]==="as"?"null":staticValue(a.rhs[0]);
            const ret=read(stmt.block,"return @@v;").v[0];
            need(locals.has(ret)||Number.isInteger(Number(ret)),"conditional result");
            out.push("if("+lhs+"!="+rhs+"){return "+(locals.has(ret)?ret:staticValue(ret))+";}");
        }else if(stmt.kind==="let"){
            const a=read(r,"let @name=unsafe{@fn()}"),name=typeName(a.name[0]),fn=a.fn[0];
            need(!unsafe&&!reserved.has(name)&&!symbols.has(name)&&!locals.has(name)&&symbols.get(fn)==="extern","invalid extern invocation");
            locals.add(name);
            out.push("let "+name+"=c."+fn+"();");
        }else if(stmt.kind==="expression"&&r[0]==="unsafe"){
            need(!unsafe,"nested unsafe entry");
            const a=read(r,"unsafe @@block @@@rest");
            out.push("unsafe:{\n"+indent(body(inside(a.block),symbols,reserved,new Set(locals),true))+"\n}");
            out.push(body(a.rest,symbols,reserved,locals));
        }else{
            need(!unsafe&&stmt.tail&&stmt.kind==="expression"&&r.length===1,"C entry tail");
            out.push("return "+staticValue(r[0])+";");
        }
    }
    need(unsafe||out.at(-1)?.startsWith("return "),"missing C result");
    return out.join("\n");
}

export function externProgram(t:Row,resolve:ResolveUse){
    const cfg=resolve.cfg;
    if(!resolve.recordIndex||!resolve.cRuntimePath||!cfg?.has("target_os=linux")||
        !["target_arch=aarch64","target_arch=x86_64"].some(k=>cfg.has(k)))return;
    const ctx=resolve.recordIndex(),scope=ctx.scope;
    const comments=t.filter(s=>s.startsWith("//")),row=t.filter(s=>!s.startsWith("//"));
    const dirs:Directives={uses:[],modules:[]};
    let i=0;
    while(row[i]==="#"&&row[i+1]==="!"){
        const end=groupEnd(row,i+2),attr=row.slice(i+3,end-1);
        need(["no_main","no_core","no_std"].includes(attr.join("")),"entry configuration");
        i=end;
    }
    for(;;){
        const end=readDirective(row,i,dirs);
        if(end<=i)break;
        i=end;
    }
    const provider=entryCrate(ctx,dirs.uses,resolve.cRuntimePath);
    need(provider&&!dirs.modules.length&&!dirs.uses.some(u=>u.vis),"unresolved extern crate");
    for(const n of ["i32","u8","usize"])need(scope.primitive(n),"shadowed primitive "+n);
    const reserved=new Set(["main","c","C","link","i32","$const","u8","read","constructor","__proto__","prototype","then"]);
    const m=sections(row.slice(i));
    need(!m.imports.length,"late use");
    return {items:m.items,provider,scope,reserved,comments};
}

export function linkedEntry(t:Row,resolve:ResolveUse){
    const m=externProgram(t,resolve);
    if(!m)return;
    const {reserved,comments,provider}=m;
    const symbols=new Map<string,Kind>(),defs:string[]=[],imports:string[]=[],guards:string[]=[];
    function add(name:string,kind:Kind){
        need(name===typeName(name)&&!reserved.has(name)&&!symbols.has(name),"duplicate or invalid symbol");
        symbols.set(name,kind);
    }
    let entry:Row|undefined;
    for(const item of m.items){
        const d=declaration(item.body),r=d.row.slice(d.start);
        if(r[0]==="extern"&&r[1]==='"C"'&&r[2]==="{"){
            need(!d.vis&&!d.attrs.length,"foreign block attributes");
            const block=sections(inside(read(r,'extern "C" @@block').block));
            need(!block.imports.length,"foreign import");
            for(const field of block.items){
                const a=attributes(field.body),decl=field.body.slice(a.end);
                if(decl[0]==="fn"){
                    const name=read(decl,"fn @name()->i32;").name[0];
                    need(!a.attrs.length,"foreign function metadata");
                    add(name,"extern");
                    defs.push("abstract "+name+"():i32;");
                    guards.push('if(!c.'+name+')throw Error("missing C symbol");');
                }else{
                    const name=read(decl,"static @name:*const i32;").name[0];
                    const weak=mode(a.attrs,true)==="extern_weak";
                    add(name,weak?"weak":"pointer");
                    imports.push("readonly "+name+(weak?"?":"")+":$const<i32>;");
                }
            }
        }else if(r[0]==="static"){
            const a=read(r,"static @name:i32=@@v;"),name=a.name[0];
            need(d.vis==="pub","unsupported static visibility");mode(d.attrs,false);
            add(name,"static");
            defs.push("public readonly "+name+":i32="+staticValue(a.v[0])+";");
        }else if(r[3]==="main"){
            need(!entry&&!d.vis&&d.attrs.length===1&&d.attrs[0].join("")==="no_mangle","entry symbol");
            entry=r;
        }else{
            const a=read(r,'extern "C" fn @name()->i32{@@v}'),name=a.name[0];
            need(!d.vis,"unexpected function visibility");mode(d.attrs,false);
            add(name,"fn");
            defs.push(name+"():i32{return "+staticValue(a.v[0])+"}");
        }
    }
    need(entry&&!!imports.length!==!!defs.length&&(!defs.length||guards.length),"missing or mixed C ABI");
    const main=read(entry,'extern "C" fn main(@argc:i32,@argv:*const *const u8)->i32 @@block');
    const argc=typeName(main.argc[0]),argv=typeName(main.argv[0]);
    for(const id of [argc,argv]){
        need(!reserved.has(id)&&!symbols.has(id),"shadowed C parameter");
        reserved.add(id);
    }
    const code=body(inside(main.block),symbols,reserved);
    const api=imports.length?"export interface C{\n"+indent(imports.join("\n")):"export abstract class C{\n"+indent(defs.join("\n"));
    const fn="return function main("+argc+":i32,"+argv+":$const<$const<u8>>):i32{\n"+indent(code)+"\n}";
    provider.register();
    return [...comments,...imports.length?['import {read} from "@rc2ts/static";']:[],
        'import {i32,u8,$const} from '+JSON.stringify(provider.name)+';',api+"}",
        "export function link(c:C){",indent([...guards,fn].join("\n")),"}"].join("\n")+"\n";
}
