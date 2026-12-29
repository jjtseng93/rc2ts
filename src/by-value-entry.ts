// The consumer supplies the C calling convention. Keep the declared
// alignment on each by-value record and emit fresh values at every call.
// Only field reads are allowed on incoming records. Neither side can
// observe addresses, intermediate copies or padding from the Rust body.
import {externProgram} from "./linked-entry";
import {staticValue} from "./static-program";
import {braces,inside,read} from "./choice-head";
import {sections} from "./expansion-bridge";
import {declaration} from "./record-index";
import {typeName} from "./record-fields";
import {need} from "./traversal-model";
import {statements} from "./visitor-syntax";
import {outside,parts,type Row} from "./item-syntax";
import type {ResolveUse} from "./use";

type Layout={align:number;fields:Map<string,string>};
type Params=Map<string,string>;

export function byValueEntry(t:Row,resolve:ResolveUse){
    const m=externProgram(t,resolve);
    if(!m)return;
    const {comments,provider,reserved,scope}=m;
    need(scope.primitive("i64"),"shadowed i64");
    reserved.add("toI32");reserved.add("i64");
    const layouts=new Map<string,Layout>(),imports=new Map<string,Params>(),out:string[]=[];
    const functions:{name:string;args:Params;body:Row}[]=[];
    let main:Row|undefined;
    function name(x:string){
        need(!reserved.has(x)&&typeName(x)===x,"invalid C binding");
        return x;
    }
    function define(x:string){
        name(x);reserved.add(x);return x;
    }
    function args(row:Row){
        const p:Params=new Map();
        for(const part of parts(inside(row,"("))){
            const a=read(part,"@name:@type"),id=name(a.name[0]),type=a.type[0];
            need(layouts.has(type)&&!p.has(id),"invalid by-value parameter");
            p.set(id,type);
        }
        return p;
    }
    for(const item of m.items){
        const d=declaration(item.body),row=d.row.slice(d.start);
        need(!d.vis,"unexpected by-value visibility");
        if(row[0]==="struct"){
            const q=read(row,"struct @name @@body"),id=define(q.name[0]);
            need(d.attrs.length===1,"expected repr(C)");
            const a=d.attrs[0].join("")==="repr(C)"?1:Number(staticValue(read(d.attrs[0],"repr(C,align(@@n))").n[0]));
            need(a&&!(a&(a-1))&&a<=1<<29,"invalid repr alignment");
            const fields=new Map<string,string>();
            let align=a;
            for(const f of parts(inside(q.body))){
                const attr=read(f,"@key:@type"),key=typeName(attr.key[0]),type=attr.type[0];
                need(key!=="align"&&!fields.has(key)&&(type==="i64"||type==="i32"),"invalid C field");
                align=Math.max(align,type==="i64"?8:4);fields.set(key,type);
            }
            need(fields.size,"empty C record");
            layouts.set(id,{align,fields});
            out.push("export interface "+id+braces("readonly align:"+align+";\n"+[...fields].map(([k,v])=>k+":"+v+";").join("\n")));
        }else if(row[2]==="{"){
            const block=sections(inside(read(row,'extern "C" @@body').body));
            need(!d.attrs.length&&!block.imports.length,"invalid C imports");
            for(const foreign of block.items){
                const h=read(foreign.body,"fn @id @@args ->i32;");
                imports.set(define(h.id[0]),args(h.args));
            }
        }else{
            need(d.attrs.length===1&&d.attrs[0].join("")==="no_mangle","expected no_mangle");
            const h=read(row,'extern "C" fn @id @@args ->i32 @@body');
            if(h.id[0]==="main"){
                need(!main,"duplicate entry");main=row;
            }else functions.push({name:define(h.id[0]),args:args(h.args),body:inside(h.body)});
        }
    }
    need(main&&functions.length&&imports.size,"incomplete C entry");
    function signature(id:string,p:Params){
        return id+"("+[...p].map(([n,t])=>n+":"+t).join(",")+"):i32";
    }
    out.push("export interface C"+braces([...imports].map(([n,p])=>signature(n,p)+";").join("\n")));
    function condition(t:Row,p:Params){
        const tests:string[]=[];
        for(let i=0;i<t.length;){
            const end=outside(t,"||",i),a=read(t.slice(i,end),"@id.@field @@@rest");
            const type=layouts.get(p.get(a.id[0])??"")?.fields.get(a.field[0]);
            need(type,"unknown C field");
            const rhs=read(a.rest,type==="i64"?"as i32 != @@n":"!= @@n");
            const expr=a.id[0]+"."+a.field[0];
            tests.push((type==="i64"?"toI32("+expr+")":expr)+"!="+staticValue(rhs.n[0]));
            need(end===t.length||end+1<t.length,"trailing disjunction");
            i=end+1;
        }
        need(tests.length,"empty test");
        return tests.join("||");
    }
    for(const f of functions){
        const lines:string[]=[];
        for(const s of statements(f.body)){
            if(s.kind==="if"){
                need(s.block&&!s.otherwise,"expected by-value check");
                const v=staticValue(read(s.block,"return @@n;").n[0]);
                lines.push("if("+condition(s.head,f.args)+"){return "+v+";}");
            }else{
                need(s.tail&&s.head.length===1,"expected scalar return");
                lines.push("return "+staticValue(s.head[0])+";");
            }
        }
        need(lines.at(-1)?.startsWith("return "),"missing return");
        out.push("export function "+signature(f.name,f.args)+braces(lines.join("\n")));
    }
    function init(r:Row,type:string){
        const a=read(r,"@id @@body"),layout=layouts.get(type);
        need(a.id[0]===type&&layout,"by-value argument mismatch");
        const fields=new Map(layout.fields),values=["align:"+layout.align];
        for(const part of parts(inside(a.body))){
            const field=read(part,"@key:@@n"),key=field.key[0],v=field.n[0],ty=fields.get(key);
            need(ty&&fields.delete(key),"unknown or repeated field");
            if(ty==="i64"){
                need(/^(0|[1-9]\d*)$/.test(v)&&BigInt(v)<1n<<63n,"invalid i64");
                values.push(key+":"+v+"n");
            }else values.push(key+":"+staticValue(v));
        }
        need(!fields.size,"missing C field");
        return "{"+values.join(",")+"}";
    }
    function call(r:Row){
        const a=read(r,"@id @@args"),values=parts(inside(a.args,"(")),sig=imports.get(a.id[0]);
        need(sig&&sig.size===values.length,"invalid C call");
        const types=[...sig.values()];
        return "c."+a.id[0]+"("+values.map((v,i)=>init(v,types[i])).join(",")+")";
    }
    const h=read(main,'extern "C" fn main(@argc:i32,@argv:*const *const u8)->i32 @@body');
    const argc=define(h.argc[0]),argv=define(h.argv[0]),lines:string[]=[];
    for(const s of statements(inside(h.body))){
        if(s.kind==="let"){
            const a=read(s.head,"let @id=unsafe @@block"),id=define(a.id[0]);
            lines.push("let "+id+"="+call(inside(a.block))+";");
        }else if(s.kind==="if"){
            const id=read(s.head,"@id!=0").id[0];
            need(lines.some(l=>l.startsWith("let "+id+"="))&&s.block&&!s.otherwise,"unknown C result");
            read(s.block,"return @id;",{id:[id]});
            lines.push("if("+id+"!=0){return "+id+";}");
        }else{
            need(s.tail,"expected final C call");
            lines.push("return "+call(inside(read(s.head,"unsafe @@block").block))+";");
        }
    }
    need(lines.at(-1)?.startsWith("return "),"missing result");
    out.push("export function link(c:C)"+braces("return function main("+argc+":i32,"+argv+":$const<$const<u8>>):i32"+braces(lines.join("\n"))));
    provider.register();
    return [...comments,'import {toI32} from "@rc2ts/static";',
        'import {i32,i64,u8,$const} from '+JSON.stringify(provider.name)+';',...out].join("\n")+"\n";
}
