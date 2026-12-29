// Link local definitions in two passes. A foreign declaration identifies
// storage or a function by its linker spelling, not its local Rust binding.
import {inside,read} from "./choice-head";
import {sections} from "./expansion-bridge";
import {parts,outside,type Row} from "./item-syntax";
import {stringToken,indent} from "./record-code";
import {typeName} from "./record-fields";
import {declaration,type RecordScope} from "./record-index";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

type K="mut"|"static"|"ptr"|"fn"|"proc"|"unary"|"i32"|"bool"|"void";
type Expr={k:K,code:string};
const value=(k:K,code:string):Expr=>({k,code});
function check(x:Expr,k:K){need(x.k===k,"expected "+k);return x.code;}
function symbol(name:string){
    // LLVM's verbatim marker disables the platform symbol prefix. The
    // supported ELF targets do not have a prefix in either case.
    const s=name.replace(/^\x01/,"");
    need(s===typeName(s),"unsupported symbol spelling");
    return s;
}
export function staticValue(t:string){
    const n=Number(t);
    need(/^(0|[1-9]\d*)$/.test(t)&&Number.isInteger(n)&&n<=0x7fffffff,"invalid i32");
    return t;
}
function globAliases(row:Row){
    const a=parts(inside(row,"(")),first=a.findIndex(r=>r[0]==="sym");
    need(first>0&&first%2===0&&first/2===a.length-first,"expected paired aliases");
    const aliases:{name:string,src:string}[]=[];
    for(let i=0;i<first/2;i++){
        const g=a[i*2],s=a[i*2+1],operand=a[first+i];
        const name=g.length===1&&/^\.globl ([A-Za-z_]\w*)$/.exec(stringToken(g[0])??"")?.[1];
        need(name&&s.length===1&&stringToken(s[0])===".set "+name+", {}","unknown assembler directive");
        aliases.push({name:symbol(name),src:typeName(read(operand,"sym @src").src[0])});
    }
    return aliases;
}

class Bindings{
    readonly local=new Map<string,K>();
    readonly exports=new Map<string,Expr>();
    readonly imports=new Set<string>();
    readonly host=new Set(["black_box","i32","ptr"]);
    readonly foreign=new Map<string,string>();
    readonly reserved=new Set(["i32","ptr","assert","assert_eq","black_box","main","global_asm","naked_asm","wrapping"]);
    constructor(readonly scope:RecordScope,readonly cfg:ReadonlySet<string>){}
    declare(name:string,k:K){
        need(name===typeName(name)&&!this.reserved.has(name)&&!this.local.has(name),"duplicate or reserved binding");
        this.local.set(name,k);
    }
    expose(link:string,k:K,name:string){
        need(!this.exports.has(link),"conflicting global "+link);
        this.exports.set(link,value(k,name));
    }
    use(t:Row){
        const dirs:Directives={uses:[],modules:[]};
        for(let i=0;i<t.length;)i=readDirective(t,i,dirs);
        const names=new Map([["ptr","ptr"],["black_box","hint::black_box"],["global_asm","arch::global_asm"],["naked_asm","arch::naked_asm"]]);
        for(const u of dirs.uses){
            const path=names.get(u.local);
            need(!u.glob&&path&&!this.imports.has(u.local)&&u.path.at(-1)===u.local,"static imports");
            for(const p of [u.path,[u.local]])need(this.scope.find(p)?.external?.replace(/^(std|core)::/,"")===path,"unresolved "+u.local);
            this.imports.add(u.local);
        }
        need(this.imports.has("black_box")&&this.scope.primitive("i32"),"missing scalar inputs");
    }
    expr(r:Row,unsafe:boolean,arg?:string):Expr{
        const recur=(x:Row)=>this.expr(x,unsafe,arg);
        const id=r[0];
        if(r.length===1){
            if(id===arg)return value("i32",id);
            const kind=this.local.get(id);
            if(!kind)return value("i32",staticValue(id));
            need(unsafe||!this.foreign.has(id),"unsafe foreign use");
            if(kind==="mut"){
                need(unsafe,"unsafe static read");return value("i32",id+".v");
            }
            return value(kind,id);
        }
        if(r.length===4&&r.slice(0,3).join(" ")==="& raw const"){
            return value("ptr",check(recur(r.slice(3)),"static"));
        }
        if(r.length===3&&r[1]==="+"){
            const a=check(recur([id]),"i32"),b=check(recur([r[2]]),"i32");
            const fn=this.cfg.has("debug_assertions")?"i32":"wrapping";
            this.host.add(fn);return value("i32",fn+"("+a+"+"+b+")");
        }
        if(id==="ptr"&&r[1]==="::"&&r[2]==="eq"){
            need(this.imports.has(id)&&this.scope.find(["ptr","eq"])?.external==="core::ptr::eq","pointer comparison");
            const args=parts(inside(r.slice(3),"("));
            need(args.length===2,"pointer pair");
            return value("bool","ptr.eq("+args.map(a=>check(recur(a),"ptr")).join(",")+")");
        }
        need(r[1]==="(","unsupported scalar expression");
        const end=groupEnd(r,1),args=parts(r.slice(2,end-1)),tail=r.slice(end);
        if(id==="black_box"){
            need(args.length===1,"black_box arity");
            const x=recur(args[0]),code="black_box("+x.code+")";
            if(!tail.length)return value(x.k,code);
            if(tail.join("")===".read()"){
                need(unsafe&&x.k==="ptr","unsafe raw pointer read");
                return value("i32",code+".read()");
            }
            need(unsafe&&tail.join("")==="()"&&(x.k==="fn"||x.k==="proc"),"unsafe indirect call");
            return value(x.k==="fn"?"i32":"void",code+"()");
        }
        const k=this.local.get(id);
        need(!tail.length&&(k==="unary"||k==="fn")&&args.length===Number(k==="unary"),"local call arity");
        need(unsafe||k==="unary","C call outside unsafe scope");
        return value("i32",id+"("+args.map(a=>check(recur(a),"i32")).join(",")+")");
    }
    body(t:Row,unsafe=false,arg?:string){
        const out:string[]=[];
        for(let i=0;i<t.length;){
            if(t[i]==="unsafe"){
                need(!unsafe&&t[i+1]==="{","unsafe block");
                const end=groupEnd(t,i+1);
                need(!arg||end===t.length,"missing function result");
                out.push("unsafe:{\n"+indent(this.body(t.slice(i+2,end-1),true,arg))+"\n}");
                i=end;continue;
            }
            const j=outside(t,";",i),r=t.slice(i,j),name=r[0];
            if(j===t.length){
                need(arg&&unsafe,"missing semicolon");
                out.push("return "+check(this.expr(r,unsafe,arg),"i32"));
            }else if(name==="assert_eq"||name==="assert"){
                need(!arg&&r[1]==="!"&&this.scope.prelude(name),"invalid assertion");
                this.host.add(name);
                const args=parts(inside(r.slice(2),"("));
                need(args.length===(name==="assert"?1:2),"assertion arity");
                out.push(name+"("+args.map(a=>check(this.expr(a,unsafe),name==="assert"?"bool":"i32")).join(",")+");");
            }else if(r[1]==="="){
                need(unsafe&&arg&&this.local.get(name)==="mut","invalid static store");
                out.push(name+".v="+check(this.expr(r.slice(2),true,arg),"i32")+";");
            }else out.push(check(this.expr(r,unsafe,arg),"void")+";");
            i=j+1;
        }
        need(!arg||out.at(-1)?.startsWith(unsafe?"return ":"unsafe:{"),"missing i32 return");
        return out.join("\n");
    }
}

export function staticProgram(t:Row,scope:RecordScope,cfg:ReadonlySet<string>){
    if(!cfg.has("target_os=linux")||!["target_arch=x86_64","target_arch=aarch64"].some(k=>cfg.has(k)))return;
    if(!t.includes("extern")||!t.includes("link_name")||!t.includes("main"))return;
    const m=sections(t),b=new Bindings(scope,cfg);
    b.use(m.imports);
    const out:string[]=[],pre:string[]=[],post:string[]=[];
    const defs=new Map<string,number>();
    const refs:{body:Row}[]=[];
    const reexports=new Map<string,{name:string,index:number}>();
    const typed=(kind:K)=>kind==="fn"?":()=>i32":kind==="proc"?":()=>void":kind==="mut"?"":":ptr<i32>";
    const globals:{name:string,src:string}[]=[];
    const funcs:{name:string,arg:string,block:Row}[]=[];
    let main:Row|undefined;
    for(const x of m.items){
        const d=declaration(x.body),r=x.body.slice(d.start);
        need(!d.vis,"unsupported visibility");
        out.push(...x.docs,...x.comments);
        if(r[0]==="unsafe"){
            need(!d.attrs.length,"extern attributes");
            const f=read(r,'unsafe extern "C" @@block');
            refs.push(...sections(inside(f.block)).items);continue;
        }
        if(r[0]==="global_asm"){
            need(!d.attrs.length&&b.imports.has("global_asm"),"unresolved global_asm");
            globals.push(...globAliases(read(r,"global_asm!@@operands;").operands));continue;
        }
        if(r[0]==="fn"){
            if(r[1]==="main"){
                need(!main&&!d.attrs.length,"invalid entry point");
                main=inside(read(r,"fn main()@@block").block);continue;
            }
            need(d.attrs.every(a=>a.join("")==="inline(never)"),"function attributes");
            const f=read(r,"fn @name(@arg:i32)->i32 @@block");
            const name=f.name[0],arg=typeName(f.arg[0]);
            b.declare(name,"unary");funcs.push({name,arg,block:inside(f.block)});continue;
        }
        let link:string|undefined,naked=false;
        for(const a of d.attrs){
            const k=inside(read(a,"unsafe @@attr").attr,"(");
            if(k.join("")==="naked"){need(!naked,"repeated naked");naked=true;continue;}
            need(link===undefined,"duplicate export");
            link=k.join("")==="no_mangle"?"":symbol(stringToken(read(k,"export_name=@@name").name[0])??"");
        }
        need(link!==undefined,"unlinked global");
        let name:string,code:string,kind:K;
        if(r[0]==="static"){
            need(!naked,"naked static");
            const mutable=r[1]==="mut",a=read(r,mutable?"static mut @name:i32=@@v;":"static @name:i32=@@v;");
            name=a.name[0];kind=mutable?"mut":"static";
            const v=staticValue(a.v[0]);
            code="const "+name+(mutable?"=ptr.mut("+v+");":":ptr<i32>=new ptr("+v+");");
        }else{
            const f=read(r,naked?'extern "C" fn @name()@@block':'extern "C" fn @name()->i32 @@block');
            name=f.name[0];kind=naked?"proc":"fn";
            if(naked){
                // A no-argument, void leaf with a single ret instruction has
                // no observable effects apart from returning to the caller.
                need(b.imports.has("naked_asm"),"unresolved naked_asm");
                const body=inside(f.block);
                while(body[0]===";")body.shift();
                read(body,'naked_asm!("ret");');
                code='function '+name+'(){return naked_asm("ret");}';
            }else code="function "+name+"():i32{return "+staticValue(read(inside(f.block),"@@v").v[0])+"}";
        }
        b.declare(name,kind);b.expose(link||name,kind,name);
        defs.set(name,out.length);
        out.push((!link||link===name?"export ":"")+code);
    }
    need(main,"missing entry point");
    for(const {name,src} of globals){
        const k=b.local.get(src);
        need(k==="static"||k==="fn"||k==="proc","unknown asm symbol");
        b.expose(name,k,src);
    }
    for(const {body} of refs){
        const d=declaration(body),r=body.slice(d.start);
        need(!d.vis,"foreign visibility");
        let weak=false,link:string|undefined;
        for(const a of d.attrs){
            if(a.join("")==='linkage="extern_weak"'){need(!weak,"duplicate weak");weak=true;}
            else{
                need(!link,"repeated link name");
                link=symbol(stringToken(read(a,"link_name=@@v").v[0])??"");
            }
        }
        const k:K=r[0]==="fn"?r.includes("->")?"fn":"proc":r[1]==="mut"?"mut":weak?"ptr":"static";
        const pat={fn:"fn @name()->i32;",proc:"fn @name();",mut:"static mut @name:i32;",ptr:"static @name:*const i32;",static:"static @name:i32;"};
        const name=read(r,pat[k]).name[0],target=b.exports.get(link??name);
        need(target&&target.k===(weak?"static":k)&&weak===(k==="ptr"),"foreign symbol ABI mismatch "+name);
        b.declare(name,k);b.foreign.set(name,link??name);
        if((link??name)!==name){
            post.push("const "+name+typed(k)+"="+target.code+";");
            if(link&&!reexports.has(link))reexports.set(link,{name,index:post.length-1});
        }
        else if(!globals.some(g=>g.name===name))post.push("export const "+name+typed(target.k)+"="+target.code+";");
    }
    for(const [name,target] of b.exports){
        need(!b.reserved.has(name),"reserved symbol");
        if(name===target.code)continue;
        need(!b.foreign.has(name)||b.foreign.get(name)===name,"ambiguous export");
        if(globals.some(g=>g.name===name)){
            need(!b.local.has(name)||b.foreign.has(name),"duplicate assembly alias");
            pre.push("export const "+name+typed(target.k)+"="+target.code+";");
        }else if(!b.foreign.has(name)){
            need(!b.local.has(name)&&!b.reserved.has(name),"ambiguous name");
            const local=reexports.get(name);
            if(local){
                post[local.index]+="\nexport {"+local.name+" as "+name+"};";
                continue;
            }
            const at=defs.get(target.code);
            need(at!==undefined,"missing symbol definition");
            out[at]="export {"+target.code+" as "+name+"};\n"+out[at];
        }
    }
    const body:string[]=[];
    for(const f of funcs){
        need(!b.local.has(f.arg)&&!b.reserved.has(f.arg),"shadowed parameter");
        body.push("function "+f.name+"("+f.arg+":i32):i32{\n"+indent(b.body(f.block,false,f.arg))+"\n}");
    }
    body.push("function main(){\n"+indent(b.body(main))+"\n}","if(import.meta.main)main();");
    const runtime=[...b.host];
    if([...b.local.values()].includes("proc"))runtime.unshift("naked_asm");
    return [...m.header,'import {'+runtime.join(",")+'} from "@rc2ts/static";',...out,...pre,...post,...body,...m.footer].join("\n")+"\n";
}
