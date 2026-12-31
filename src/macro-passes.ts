// Source-backed callback tables and their trait factories. Preserve the
// method list once: it drives both the runtime defaults and the mapped TS
// method signatures. Helper macros remain callable transcribers.
import {dirname} from "node:path";
import {callbackMethods} from "./callback-macros";
import {sameBinding} from "./input-shapes";
import {parametersAt,type Row} from "./item-syntax";
import {importRules} from "./macro-imports";
import {passRule,signatures,type PassRule} from "./macro-pass-rules";
import {pathAt,typeName} from "./record-fields";
import {recordDeclarations,type RecordBinding,type RecordIndex,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {decl,formals} from "./receiver-types";
import {groupEnd,itemEnd,rustTokens} from "./rust";
import {readDirective,type Directives} from "./use";

function need(value:unknown,what="method callback"):asserts value{
  if(!value)throw SyntaxError("unverified "+what);
}
function ident(name:string){
  need(typeName(name)===name&&!name.startsWith("r#")&&name!=="__proto__");
  return name;
}
function binding(s:RecordScope,path:Row){
  const b=s.find(path);
  need(b&&b.owner.local&&b.name===path.at(-1),path.join("::"));
  return b;
}

// Passes only forward these values. Verify every referenced declaration,
// generic arity and lifetime before treating an argument as opaque.
function argument(s:RecordScope,t:Row,lt?:string):void{
  if(t[0]==="&"){
    if(t[1]==="'")need(t[2]===lt);
    const v=t.slice(t[1]==="'"?3:1);
    if(v[0]==="["){
      need(groupEnd(v,0)===v.length);
      return argument(s,v.slice(1,-1),lt);
    }
    return argument(s,v,lt);
  }
  if(t.length===1&&t[0]==="bool"){need(s.primitive(t[0]));return;}
  const {path,end}=pathAt(t),b=binding(s,path);
  need(["struct","enum","type"].includes(b.kind),"nominal parameter "+b.name);
  const expanded=b.owner.expansion?.(b.name);
  const d=expanded?recordDeclarations(expanded).items.get(b.name):undefined;
  const args=parametersAt(t,end),params=b.indexType?[]:formals(d?{...b,expandedDeclaration:d}:b).params;
  need(args.end===t.length&&args.params.length<=params.length&&
    params.slice(args.params.length).every(p=>p.includes("=")),"parameter count for "+b.name);
  args.params.forEach((v,i)=>{
    if(params[i][0]==="'")need(v.length===2&&v[0]==="'"&&(v[1]==="_"||v[1]===lt));
    else argument(s,v,lt);
  });
}

function inputs(ctx:RecordIndex,uses:Directives){
  const {scope:s}=ctx;
  const c=new Map<string,RecordBinding>();
  for(const u of uses.uses){
    need(!u.vis&&!u.glob&&!u.extern&&!c.has(u.local));
    const b=binding(s,u.path);
    need(u.local===b.name&&sameBinding(s.find([u.local]),b));
    c.set(ident(u.local),b);
  }
  const [base,...contexts]=c.values();
  need(base?.kind==="trait"&&contexts.length&&s.prelude("Box"));
  const def=decl(base),trait=shape(def.row.slice(def.start),
    "trait @base {fn @name(&self)->&'static str; fn @lints(&self)->@vec;}");
  need(trait&&trait.base===base.name&&trait.name!==trait.lints&&base.owner.primitive("str"));
  const vec=binding(base.owner,[trait.vec]);
  const alias=decl(vec),list=shape(alias.row.slice(alias.start),"type @name=Vec<&'static @lint>;");
  need(vec.kind==="type"&&list&&list.name===vec.name&&vec.owner.prelude("Vec"));
  const lint=binding(vec.owner,[list.lint]);
  need(lint.kind==="struct");
  const parent=contexts[0].owner;
  need(dirname(parent.file)===dirname(s.file));
  for(const b of contexts){
    const p=formals(b).params;
    need(b.kind==="struct"&&b.owner===parent&&p.length===1&&p[0][0]==="'"&&p[0].length===2);
  }
  const quote=JSON.stringify;
  return {base,required:[trait.name,trait.lints],contexts:new Set(contexts.map(b=>b.name)),publish:()=>{
    ctx.contractType(base,`declare const lint: unique symbol;
export interface ${base.name} {
    ${ident(trait.name)}(): string;
    ${ident(trait.lints)}(): (Readonly<{[lint]: ${quote(lint.owner.id+"::"+lint.name)}}>)[];
}
`);
    const spec=ctx.contractExport(uses.uses[0].path,base);
    const views=ctx.inputs(parent,"declare const cx: unique symbol;\n"+contexts.map(b=>
      "export interface "+b.name+"<T = unknown> { readonly [cx]: ["+quote(b.owner.id+"::"+b.name)+", T] }\n").join(""));
    return ["import type { "+base.name+" } from "+quote(spec)+";",
      "import type { "+contexts.map(b=>b.name).join(", ")+" } from "+quote(views)+";"];
  }};
}

// Opaque nominal identities suffice for forwarding. The spelling below
// reserves ", " for parameter separators. Commas within generic types have
// no following space, including when the next token is a lifetime.
const types=`type Rows = readonly (readonly [string, string])[];
declare const rust: unique symbol;
type Value<K, T> =
    K extends "bool" ? boolean :
    K extends \`&\${string}[\${infer U}]\` ? readonly Value<U, T>[] :
    K extends \`&'\${string} \${infer U}\` ? Readonly<Value<U, T>> :
    K extends \`&\${infer U}\` ? Readonly<Value<U, T>> :
    { readonly [rust]: [K, T] };
type Args<K, T> =
    K extends \`\${string}: \${infer A}, \${infer B}\` ? [Value<A, T>, ...Args<B, T>] :
    K extends \`\${string}: \${infer A}\` ? [Value<A, T>] : [];
type Checks<A extends Table, C, T = unknown> = {
    [K in keyof A]: (cx: C, ...args: Args<A[K]["p"], T>) => void;
};
type Table = Record<string, { readonly p: string }>;

function fn<P extends string>(p: P) {
    function check<C, T>(_: C, ...rest: Args<P, T>) {}
    Object.defineProperty(check, "p", { value: p });
    return check as typeof check & { readonly p: P };
}

function source(methods: Table) {
    let s = "";
    for (const [name, f] of Object.entries(methods)) s += \`fn \${name}(\${Reflect.get(f, "p")});\`;
    return s;
}`;

function render(source:string,tokens:Row,ctx:RecordIndex){
  const offsets:number[]=[],t=rustTokens(source,false,offsets);
  const active=tokens.filter(x=>!x.startsWith("//"));
  need(t.length===active.length&&t.every((x,i)=>x===active[i]),"unmodified macro definitions");
  const uses:Directives={uses:[],modules:[]};
  let i=0;
  while(t[i]==="use")i=readDirective(t,i,uses);
  const contracts=inputs(ctx,uses);
  const lines:Row=[],seen=new Set(["Rows","Checks","Value","Table","Args","Record","Readonly","Object","Reflect","source","rust"]);
  const aliases=new Map<string,string>();
  const add=(n:string)=>{need(!seen.has(ident(n)));seen.add(n);return n;};
  add(contracts.base.name);
  for(const c of contracts.contexts)add(c);
  function rule():PassRule{
    const exported=t[i]==="#";
    if(exported){
      need(t.slice(i,i+4).join("")==="#[macro_export]");
      i+=4;
    }
    need(t[i]==="macro_rules"&&t[i+1]==="!"&&t[i+3]==="{");
    const name=add(t[i+2]),end=groupEnd(t,i+3);
    i+=4;
    need(t[i]==="(");
    const arrow=groupEnd(t,i),pattern=t.slice(i+1,arrow-1);
    need(t[arrow]==="=>"&&t[arrow+1]==="(");
    const stop=groupEnd(t,arrow+1)-1;
    need(stop+2===end);
    i=end;
    return {name,exported,pattern,first:arrow+2,stop};
  }
  let prev=0;
  function commentsAt(from:number,to:number,internal=false){
    return rustTokens(source.slice(from,to),"docs").filter(x=>x.startsWith("//")).map(x=>{
      if(internal)need(!/^\/\/(?:!|\/(?!\/))/.test(x),"unhandled callback documentation");
      return x.replace(/[\r\u2028\u2029]/g,"$&//");
    });
  }
  const notes=()=>{
    const end=offsets[i]??source.length;
    lines.push(...commentsAt(prev,end));
    prev=end;
  };
  const done=()=>{prev=offsets[i-1]+t[i-1].length;};
  while(t[i]==="#"){
    notes();
    const start=i,cb=rule(),head=cb.first-cb.pattern.length-4;
    const forward=shape(cb.pattern,"$@macro:path,$@args:tt");
    need(forward&&t[cb.first]==="$"&&t[cb.first+1]===forward.macro&&t[cb.first+2]==="!"&&
      t[cb.first+3]==="("&&groupEnd(t,cb.first+3)===cb.stop-1&&t[cb.stop-1]===";");
    const body=t.slice(head,cb.stop+1),arms=importRules(body,true);
    need(arms.length===1);
    const list=callbackMethods(body,arms[0]);
    need(list&&list.methods.length);
    lines.push(...commentsAt(offsets[start],offsets[i-1]+1,true));
    done();
    const at=lines.length;notes();
    const comments=lines.splice(at);
    const from=i,decl=rule();
    comments.push(...commentsAt(offsets[from],offsets[i-1]+1,true));
    need(!decl.exported);
    const pattern=shape(decl.pattern,"[],"+signatures);
    need(pattern&&new Set(Object.values(pattern)).size===3);
    const exp=t.slice(decl.first,decl.stop);
    const lifetime=exp[3]==="<";
    const m=shape(exp,"pub trait @pass"+(lifetime?"<'@lt>":"")+": @base {"+
      "$(#[inline(always)] fn $@name(&mut self, _: &@context<"+(lifetime?"'@lt":"'_")+">, $(_: $@arg),*) {})* }",pattern);
    need(m&&m.base===contracts.base.name&&contracts.contexts.delete(m.context));
    const pass=add(m.pass),lt=lifetime?"$"+ident(m.lt):undefined;
    const key="$"+cb.name.split("_")[0],args=lt?"<"+lt+">":"";
    need(!seen.has(key)&&key!==list.callback&&key!==list.args);
    seen.add(key);
    if(lt)need(!seen.has(lt));
    const hooks=new Set(contracts.required);
    lines.push("export function "+cb.name+"<T, R>("+list.callback+
      ": (args: T, methods: typeof "+key+") => R, "+list.args+": T) {",
      "    return "+list.callback+"("+list.args+", "+key+");","}","const "+key+" = {");
    for(const {name,fields} of list.methods){
      need(!hooks.has(ident(name))&&name!=="constructor");
      hooks.add(name);
      const vars=new Set<string>();
      for(const [n,spelling] of fields){
        need(!vars.has(ident(n))&&!spelling.includes(", "));
        vars.add(n);
        argument(ctx.scope,rustTokens(spelling),lifetime?m.lt:undefined);
      }
      const values=fields.map(([k,v])=>k+": "+v);
      lines.push("    "+name+": fn("+JSON.stringify(values.join(", "))+"),");
    }
    lines.push("} as const;","",...comments);
    done();notes();
    need(shape(t.slice(i,i+9),"@cb!(@decl,[]);",{cb:cb.name,decl:decl.name}));
    i+=9;
    const checks="Checks<typeof "+key+", "+m.context;
    lines.push("function "+decl.name+"(_: [], methods: typeof "+key+"): "+checks+"> {",
      "    return methods;",
      "}","export type "+pass+args+" = "+m.base+" & "+checks+(lt?args+", "+lt:"")+">;",
      "export const "+pass+" = "+cb.name+"("+decl.name+", []);","");
    aliases.set(pass,args);done();
    // A path fragment in first position begins the next callback table.
    while(t[i]==="#"&&t[i+8]==="("&&t[i+12]!=="path"){
      notes();
      lines.push(passRule(source,t,offsets,rule()),"");
      done();
    }
  }
  need(aliases.size>0&&contracts.contexts.size===0);
  while(i<t.length){
    notes();
    const end=itemEnd(t,i),a=t.slice(i,end);
    const lt=a[6]==="<";
    const use=shape(a,"pub(crate) type @alias"+(lt?"<'@lt>":"")+"=Box<dyn @pass"+(lt?"<'@lt>+'@lt":"")+">;");
    need(use);
    const args=lt?"<$"+ident(use.lt)+">":"";
    need(aliases.get(use.pass)===args);
    aliases.delete(use.pass);
    lines.push("export type "+add(use.alias)+args+" = "+use.pass+args+";");
    i=end;
    done();
  }
  need(!aliases.size);
  notes();
  return [...contracts.publish(),"",types,"",...lines].join("\n")+"\n";
}

export function passMacros(source:string,tokens:Row,index?:()=>RecordIndex){
  if(!index||!["macro_export","macro_rules","trait","dyn","Box","inline"].every(k=>tokens.includes(k)))return;
  try{return render(source,tokens,index());}
  catch(e){if(e instanceof SyntaxError)return;throw e;}
}
