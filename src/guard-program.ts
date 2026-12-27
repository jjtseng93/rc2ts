// Expand a forwarding function macro as a factory: Rust's captured
// identifier becomes the actual JS function name. The forwarded callee
// is still invoked at the original call site inside the guard scope.
import {GuardBody} from "./guard-body";
import {parts,type Row} from "./item-syntax";
import {importRules} from "./macro-imports";
import {method} from "./receiver-types";
import {indent} from "./record-code";
import {attributes,declaration,type RecordScope} from "./record-index";
import {shape,requireShape} from "./record-repetitions";
import {groupEnd,itemEnd} from "./rust";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

type Param="u32"|"str"|"result";
function signature(scope:RecordScope,row:Row):Param{
  if(row.join("")==="u32"&&scope.primitive("u32"))return "u32";
  if(row.join("")==="&str"&&scope.primitive("str"))return "str";
  need(shape(row,"std::thread::Result<()>")&&scope.find(["std","thread","Result"])?.external==="std::thread::Result","unsupported thread result");
  return "result";
}

function hint(row:Row){
  need(row.join("")==="inline(always)"||row.join("")==="inline(never)"||row.join("")==="inline","expected inline hint");
  return "// #["+row.join("")+"]";
}
function factory(ctx:GuardBody,name:string,row:Row){
  const [rule,...others]=importRules(row,true);
  need(rule&&!others.length,"unsupported guard macro");
  const a=shape(rule.pattern,"$@attr:meta,$@name:ident,$@next:ident");
  need(a&&new Set([a.attr,a.name,a.next]).size===3,"invalid guard capture");
  const body=rule.expansion;
  requireShape(body.slice(0,8),"#[$@attr]fn $@name",a);
  need(!body.slice(8).includes("#"),"unexpected attribute");
  const f=["fn",ctx.local(a.name)];
  for(let i=8;i<body.length;i++){
    if(body[i]==="$")need(body[++i]===a.next&&body[i+1]==="(","expected forwarded call");
    else need(body[i]!==a.next,"ambiguous forwarded name");
    f.push(body[i]);
  }
  need(itemEnd(f,0)===f.length,"extra macro item");
  const fn=method(declaration(f));
  need(fn?.body&&!fn.generics.length&&!fn.predicates.length&&!fn.result.length&&!fn.receiver&&fn.params.length===1,"expected unary function");
  const [arg]=fn.params,id=ctx.local(arg.name),next=ctx.local(a.next);
  need(id!==next&&signature(ctx.scope,arg.type)==="u32"&&!ctx.functions.has(next)&&!ctx.statics.has(next),"invalid forwarded parameters");
  ctx.functions.set(next,["u32"]);ctx.aliases.set(next,"$"+next);
  const code=ctx.emit(fn.body,new Map([[id,"u32"]]));
  ctx.functions.delete(next);ctx.aliases.delete(next);
  need(code.includes("$"+next+"("),"missing macro call");
  return "function "+name+"($"+a.name+": string, "+next+": (value: u32) => void) {\n"+
    indent("const $"+next+" = forward("+next+");\nreturn named($"+a.name+", function("+id+": u32) {\n"+indent(code)+"\n});")+"\n}";
}

const imports=new Map([
  ["black_box",/^(?:std|core)::hint::black_box$/],["panic",/^std::panic$/],
  ["AtomicU32",/^(?:std|core)::sync::atomic::AtomicU32$/],["Ordering",/^(?:std|core)::sync::atomic::Ordering$/],
]);
function program(tokens:Row,scope:RecordScope){
  const ctx=new GuardBody(scope),missing=new Set(imports.keys()),macros=new Set<string>(),dropped=new Set<string>();
  const used=new Set<string>(),out:Row=[],comments:Row=[],row:Row=[];
  const notes=new Map<number,Row>();
  for(const t of tokens){
    if(t.startsWith("//"))notes.set(row.length,[...notes.get(row.length)??[],t]);
    else row.push(t);
  }
  function declare(key:string){
    const id=ctx.local(key);
    need(!used.has(id),"duplicate guard symbol");used.add(id);return id;
  }
  need(scope.prelude("Box")&&scope.prelude("Drop")&&scope.primitive("u32")&&scope.primitive("str"),"invalid guard prelude");
  for(const fn of ["catch_unwind","resume_unwind"])need(scope.find(["panic",fn])?.external==="std::panic::"+fn,"shadowed panic operation");
  for(let i=0;i<row.length;){
    const start=attributes(row,i).end,end=itemEnd(row,start);
    need(end>i,"expected item");
    const input=row.slice(i,end),d=declaration(input),r=input.slice(d.start),k=r[0];
    for(let j=i;j<end;j++)comments.push(...notes.get(j)??[]);
    i=end;
    need(!d.vis&&(!d.attrs.length||k==="fn"),"unsupported guard metadata");
    if(k==="use"){
      const dir:Directives={uses:[],modules:[]};
      need(!out.length&&readDirective(r,0,dir)===r.length,"invalid guard import");
      for(const u of dir.uses){
        const expected=imports.get(u.local);
        need(!u.glob&&expected&&missing.delete(u.local)&&expected.test(scope.find(u.path)?.external??"")&&expected.test(scope.find([u.local])?.external??""),"unresolved guard import");
      }
      continue;
    }
    if(!out.length){
      need(!missing.size,"missing guard imports");
      out.push(...comments.splice(0),'import { black_box, unwind as panic, named, forward, AtomicU32, Ordering, Drop, Box, thread, u32, str } from "@rc2ts/compat";');
    }
    if(k!=="struct")out.push("",...comments.splice(0));
    if(k==="static"){
      need(r.length===12&&/^\d+$/.test(r[9])&&Number(r[9])<=0xffff_ffff,"invalid atomic initializer");
      const a=shape([...r.slice(0,9),"x",...r.slice(10)],"static @name:AtomicU32=AtomicU32::new(x);");
      need(a,"expected atomic counter");
      const id=declare(a.name);ctx.statics.add(id);
      out.push("const "+id+": AtomicU32 = AtomicU32.new("+Number(r[9])+");");
    }else if(k==="struct"){
      const a=shape(r,"struct @name;");
      need(a,"expected a unit guard");ctx.guards.add(declare(a.name));
    }else if(k==="impl"){
      const a=shape(r.slice(0,13),"impl Drop for @name { fn drop(&mut self) {");
      need(a&&ctx.guards.has(a.name)&&!dropped.has(a.name)&&groupEnd(r,12)===r.length-1,"invalid destructor");
      dropped.add(a.name);
      out.push("class "+a.name+" extends Drop<"+a.name+"> {\n    drop() {\n"+indent(indent(ctx.emit(r.slice(13,-2),new Map(),true)))+"\n    }\n}");
    }else if(k==="macro_rules"){
      need(r[1]==="!"&&r[3]==="{"&&groupEnd(r,3)===r.length,"invalid macro");
      const name=declare(r[2]);macros.add(name);
      out.push(factory(ctx,name,r.slice(4,-1)));
    }else if(macros.has(k)){
      need(r[1]==="!"&&r[2]==="("&&groupEnd(r,2)===r.length-1&&r.at(-1)===";","invalid macro use");
      const [attr,name,next,...more]=parts(r.slice(3,-2));
      need(attr&&name?.length===1&&next?.length===1&&!more.length&&ctx.functions.get(next[0])?.join("")==="u32","invalid forwarded callee");
      const id=declare(name[0]);ctx.functions.set(id,["u32"]);
      out.push(hint(attr),"const "+id+" = "+k+"("+JSON.stringify(id)+", "+next[0]+");");
    }else{
      const fn=k==="fn"&&method(d);
      need(fn&&fn.body&&!fn.generics.length&&!fn.receiver&&!fn.predicates.length&&!fn.result.length,"invalid guard function");
      const id=declare(fn.name),locals=new Map<string,Param>();
      const params=fn.params.map(p=>{
        const name=ctx.local(p.name),type=signature(scope,p.type);
        need(!used.has(name)&&!locals.has(name),"shadowed guard local");
        locals.set(name,type);
        return name+": "+(type==="result"?"thread.Result<void>":type);
      });
      ctx.functions.set(id,[...locals.values()]);
      out.push(...d.attrs.map(hint),"function "+id+"("+params.join(", ")+") {\n"+indent(ctx.emit(fn.body,locals))+"\n}");
    }
  }
  need(ctx.functions.get("main")?.length===0&&dropped.size===ctx.guards.size&&dropped.size&&macros.size,"missing guard entry");
  return [...out,"main();",...notes.get(row.length)??[],""].join("\n");
}

export function guardProgram(tokens:Row,scope:RecordScope){
  try{return program(tokens,scope);}
  catch(e){if(!(e instanceof SyntaxError))throw e;}
}
