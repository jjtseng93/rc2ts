// A joined Rust program has one name-resolution scope. Its ordered sources
// remain separate modules. Keep static storage in the declaring fragment,
// and make the generated fn body() a mandatory argument of its consumer.
import {bind,braces,inside,print,read,type Captures} from "./choice-head";
import {sections} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

type Group=ReturnType<NonNullable<ResolveUse["joinedParts"]>>;
type Section=ReturnType<typeof sections>;
const standard=new Map([
    ["Cell","core::cell::Cell"],["black_box","core::hint::black_box"],["panic","std::panic"],
    ["AssertUnwindSafe","core::panic::unwind_safe::AssertUnwindSafe"],
    ...["AtomicU64","AtomicUsize","Ordering"].map(n=>[n,"core::sync::atomic::"+n] as const)
]);
function decimal(value:Row,bits=64){
    const n=value[0];
    need(value.length===1&&/^(0|[1-9]\d*)$/.test(n)&&BigInt(n)<1n<<BigInt(bits),"invalid event integer");
    return n;
}
function message(value:Row,id?:string){
    const text=stringToken(value[0]);
    need(text!==undefined&&value.length===1,"expected literal message");
    if(!id){need(!/[{}]/.test(text),"unexpected capture");return JSON.stringify(text);}
    const [before,after,...rest]=text.split("{"+id+"}");
    need(after!==undefined&&!rest.length&&!/[{}]/.test(before+after),"expected one event capture");
    const escape=(part:string)=>JSON.stringify(part).slice(1,-1).replaceAll("`","\\`");
    return "`"+escape(before)+"${"+id+"}"+escape(after)+"`";
}
function joinedMain(m:Section,scope:RecordScope,head:Group[number]){
    need(!m.imports.length&&m.items.length===1&&scope.find(["std","env","args"])?.external==="std::env::args","invalid event entry");
    const item=m.items[0],a=read(item.body,`fn main(){
        let @at=std::env::args().nth(@@pos).map(|@arg|@arg.parse().unwrap()).unwrap_or(-@@fallback);
        @limit.with(|@cell|@cell.set(@at));
        panic::set_hook(Box::new(|_|@flush()));
        let @result=panic::catch_unwind(||@body());
        @flush();
        if @length.load(Ordering::Relaxed)>@log.len(){println!(@@overflow);}
        println!(@@status,@result.is_err());
        println!(@@count,@steps.with(Cell::get));
    }`);
    const code=head.load();
    need(code&&!scope.find(a.body),"expected a translated prelude and an external body");
    const inputs=["steps","limit","log","length","flush"].map(k=>typeName(a[k][0]));
    const types=[":Cell<i64>",":Cell<i64>","=AtomicU64.array(",":AtomicUsize","()"];
    for(const [i,n] of inputs.entries()){
        const binding=scope.find([n]);
        need(binding&&binding.owner===scope&&code.includes("export "+(i===4?"function ":"const ")+n+types[i]),"unlinked event input "+n);
    }
    const words=[...inputs,...["at","arg","cell","result","body"].map(k=>typeName(a[k][0])),"std","Cell","Box","Ordering","panic","println","main"];
    need(new Set(words).size===words.length,"ambiguous entry");
    function format(t:Row,value:string){
        const pattern=stringToken(t[0]);
        need(pattern&&pattern.endsWith("{}")&&!/[{}]/.test(pattern.slice(0,-2)),"invalid status format");
        return "println("+JSON.stringify(pattern.slice(0,-2))+"+"+print(a,value)+");";
    }
    const body=[
        "let @at=std.env.args().nth("+decimal(a.pos,32)+").map(@arg=>@arg.parse().unwrap()).unwrap_or(-"+decimal(a.fallback,63)+"n);",
        "@limit.with(@cell=>@cell.set(@at));","panic.set_hook(Box.new(_=>@flush()));",
        "let @result=panic.catch_unwind(()=>@body());","@flush();",
        print(a,"if(@length.load(Ordering.Relaxed)>@log.len()){println(")+message(a.overflow)+");}",
        format(a.status,"@result.is_err()"),format(a.count,"@steps.with(Cell.get)")
    ];
    return [...m.header,...item.docs,'import {'+inputs.join(",")+'} from '+JSON.stringify(head.spec)+';',
        'import {Cell,panic_api as panic,Ordering,Box,println,std} from "@rc2ts/events";',
        ...item.comments,"export function main("+a.body[0]+":()=>void)"+braces([...body.slice(0,5).map(x=>print(a,x)),...body.slice(5)].join("\n")),
        ...m.footer].join("\n")+"\n";
}
function prelude(m:Section){
    read(m.imports,`use std::cell::Cell;use std::hint::black_box;use std::panic::{self,AssertUnwindSafe};
        use std::sync::atomic::{AtomicU64,AtomicUsize,Ordering};`);
    const out=[...m.header,'import {Cell,black_box,panic,AtomicU64,AtomicUsize,Ordering,thread_local,println,u64,u32,Drop,bool,unreachable,i64,min} from "@rc2ts/events";'];
    const it=m.items.values(),ids=new Set([...standard.keys(),"Drop","thread_local","println","unreachable","min","u64","u32","bool","i64","Symbol"]);
    function unique(id:string){
        need(typeName(id)===id&&!ids.has(id),"event item collision");ids.add(id);return id;
    }
    let pending=it.next().value;
    function take(pattern:string,c:Captures={}){
        need(pending,"missing event item");
        out.push(...pending.docs,...pending.comments);
        const a=read(pending.body,pattern,c);pending=it.next().value;
        return a;
    }
    const tls=take("thread_local!{static @steps:Cell<i64>=const{Cell::new(@@initial)};static @limit:Cell<i64>=const{Cell::new(-@@sentinel)};}");
    out.push("export const "+unique(tls.steps[0])+":Cell<i64>=thread_local(Cell.new("+decimal(tls.initial,63)+"n));",
        "export const "+unique(tls.limit[0])+":Cell<i64>=thread_local(Cell.new(-"+decimal(tls.sentinel,63)+"n));");
    const buf=take("static @log:[AtomicU64;@@n]=[const{AtomicU64::new(@@zero)};@@n];");
    const size=decimal(buf.n,32);
    out.push("export const "+unique(buf.log[0])+"=AtomicU64.array("+size+",()=>AtomicU64.new("+decimal(buf.zero,53)+"));");
    function counter(expose:boolean){
        const c=take("static @id:AtomicUsize=AtomicUsize::new(@@init);");
        const n=unique(c.id[0]);
        out.push((expose?"export ":"")+"const "+n+":AtomicUsize=AtomicUsize.new("+decimal(c.init,53)+");");
        return [n];
    }
    const length=counter(true),printed=counter(false);
    const tags=new Map<string,number>(),discriminants=new Set<string>(),internal=new Set<string>();
    while(pending?.body[0]==="const"){
        const c=take("const @tag:u64=@@value;"),n=unique(c.tag[0]),v=decimal(c.value,32);
        need(!discriminants.has(v),"duplicate event tag");discriminants.add(v);
        tags.set(n,out.length);out.push("const "+n+":u64="+v+"n;");
    }
    function tag(n:string){need(tags.has(n),"unknown event tag");internal.add(n);}
    const record=take(`fn @record(@kind:u64,@id:u32){
        let @index=@length.fetch_add(1,Ordering::Relaxed);
        if let Some(@entry)=@log.get(@index){@entry.store(@kind<<32|@id as u64,Ordering::Relaxed);}
    }`,{length,log:buf.log});
    unique(record.record[0]);
    out.push(print(record,`export function @record(@kind:u64,@id:u32){
    let @index=@length.fetch_add(1,Ordering.Relaxed);
    let @entry;
    if(@entry=@log.get(@index)){
        @entry.store(@kind<<32n|u64(@id),Ordering.Relaxed);
    }
}`));
    const f=take(`fn @flush(){
        let @end=@length.load(Ordering::Relaxed).min(@log.len());
        let @start=@printed.load(Ordering::Relaxed);
        @printed.store(@end,Ordering::Relaxed);
        for @item in &@log[@start..@end]{
            let @word=@item.load(Ordering::Relaxed);
            let @kind=@word>>32;
            let @id=@word as u32;
            match @kind @@arms
        }
    }`,{length,log:buf.log,printed});
    unique(f.flush[0]);
    const cases=parts(inside(f.arms)),seen=new Set<string>();
    read(cases.pop()??[],"_=>unreachable!()");
    const lines=cases.map(arm=>{
        const p=read(arm,"@name=>println!(@@fmt)"),n=p.name[0];
        need(tags.has(n)&&!seen.has(n),"invalid event case");seen.add(n);
        return "case "+n+":println("+message(p.fmt,f.id[0])+");break;";
    });
    need(seen.size===tags.size,"incomplete event cases");
    const item=f.item[0]===f.word[0]?"item":f.item[0];
    need(item!==f.word[0],"loop binding collision");
    out.push(print({...f,item:[item]},`export function @flush(){
    let @end=min(@length.load(Ordering.Relaxed),@log.len());
    let @start=@printed.load(Ordering.Relaxed);
    @printed.store(@end,Ordering.Relaxed);
    for(let @item of @log.slice(@start,@end)){
        let @word=@item.load(Ordering.Relaxed);
        let @kind=@word>>32n;
        let @id=u32(@word);
        switch(@kind){`),indent(indent(indent([...lines,"default:unreachable();"].join("\n")))),"        }","    }","}");
    const step=take(`fn @step(@id:u32){
        @record(@tag,@id);
        let @now=@steps.with(|@slot|{@slot.set(@slot.get()+1);@slot.get()});
        if @now==@limit.with(Cell::get){panic!(@@panic);}
    }`,{record:record.record,steps:tls.steps,limit:tls.limit});
    unique(step.step[0]);tag(step.tag[0]);
    out.push(print(step,`export function @step(@id:u32){
    @record(@tag,@id);
    let @now=@steps.with(@slot=>{
        @slot.set(@slot.get()+1n);
        return @slot.get();
    });
    if(@now===@limit.with(Cell.get)){`),"        panic("+message(step.panic,step.id[0])+");","    }","}");
    const drops=new Map<string,number>();
    while(pending?.body[0]==="struct"&&pending.body[2]==="("){
        const d=take("struct @id(u32);"),n=unique(d.id[0]);
        const imp=take("impl Drop for @id{fn drop(&mut self)@@block}",d);
        const stmts=inside(imp.block),calls:string[]=[];
        for(let i=0;i<stmts.length;){
            const end=stmts.indexOf(";",i);need(end>=0,"expected destructor call");
            const row=stmts.slice(i,end),log=bind(row,"@record(@tag,self.0)",{record:record.record});
            if(log){tag(log.tag[0]);calls.push(print(log,"@record(@tag,this._0);"));}
            else {read(row,"@step(self.0)",{step:step.step});calls.push(step.step[0]+"(this._0);");}
            i=end+1;
        }
        drops.set(n,out.length);
        out.push("export class "+n+" extends Drop {","    [Symbol.dispose](){"+calls.join("")+"}","}");
    }
    // The event codes consumed only by the match belong to the external
    // body. Codes emitted by prelude functions are private implementation.
    for(const [n,at] of tags)if(!internal.has(n))out[at]="export "+out[at];
    const en=take("enum @name @@variants"),vs=new Set<string>();
    const variants=parts(inside(en.variants)).map(row=>{
        const id=typeName(row[0]);need(!vs.has(id),"duplicate enum variant");vs.add(id);
        const payload=row.length===1?[]:parts(inside(row.slice(1),"(")).map(r=>{
            need(r.length===1&&drops.has(r[0]),"expected owned tuple field");return r[0];
        });
        return "["+[JSON.stringify(id),...payload].join(",")+"]";
    });
    need(variants.length,"empty event enum");
    out.push("export type "+unique(en.name[0])+"="+variants.join("|")+";");
    const rec=take("struct @name @@fields"),keys=new Set<string>();
    const fields=parts(inside(rec.fields)).map(row=>{
        const a=read(row,"@key:@type"),key=typeName(a.key[0]);
        need(!keys.has(key)&&drops.has(a.type[0]),"invalid owned field");keys.add(key);
        return print(a,"@key:@type;");
    });
    out.push("export interface "+unique(rec.name[0])+braces(fields.join("\n")));
    const trait=take("trait @trait{fn @method(&self)->u32;}");
    const impl=take("impl @trait for @obj{fn @method(&self)->u32{self.0}}",trait);
    const pos=drops.get(impl.obj[0]);
    need(pos!==undefined,"invalid tuple receiver");
    out[pos]=out[pos].replace("extends Drop {","extends Drop implements "+unique(trait.trait[0])+"{");
    out[pos+1]+="\n    "+typeName(trait.method[0])+"(){return this._0;}";
    out.push(print(trait,"export interface @trait{@method():u32;}"));
    const test=take("fn @name(@arg:bool)->bool{black_box(@arg)}");
    unique(test.name[0]);
    out.push(print(test,"export function @name(@arg:bool){return black_box(@arg);}"));
    need(!pending,"unexpected trailing event item");
    return [...out,...m.footer].join("\n")+"\n";
}
export function eventProgram(row:Row,scope:RecordScope,g:Group):string{
    need(g.length===2,"expected a single support module and entry");
    for(const [name,path] of standard)need(scope.find([name])?.external===path,"unresolved "+name);
    for(const name of ["u32","u64","i64","bool"])need(scope.primitive(name),"shadowed event primitive");
    const m=sections(row);
    return g[0].current?prelude(m):joinedMain(m,scope,g[0]);
}
