import {sameBinding} from "./input-shapes";
import {functionHeader,parameter,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {recordItems} from "./record-functions";
import type {RecordBinding,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd,hostCfg} from "./rust";
import {sequenceBody} from "./sequence-body";
import {candidate,ensure,option,slice,variable,words,type Env,type Signature} from "./sequence-expr";
import type {ResolveUse} from "./use";

// The already interned host representation is valid for text operations
// only. Verify the compiler's diagnostic item and the inverse in its owner.
export function textSymbol(b:RecordBinding){
  ensure(b.owner.local&&b.kind==="struct");
  const {items,implementations}=b.owner.source(),record=items.get(b.name);
  ensure(record&&shape(record.row.slice(record.start),"struct @name(@index);",{name:b.name}));
  let intern=false,asStr=false;
  const names={with:"",interner:""};
  for(const d of implementations){
    if(!shape(d.row.slice(d.start,d.start+3),"impl @name{",{name:b.name}))continue;
    for(let i=d.start+3;i<d.row.length-1;i++){
      if(d.row[i]==="{"){i=groupEnd(d.row,i)-1;continue;}
      if(d.row[i]!=="fn"||d.row[i+1]!=="intern"&&d.row[i+1]!=="as_str")continue;
      const h=functionHeader(d.row,i);ensure(h);
      const fn=d.row.slice(i,groupEnd(d.row,h.body));
      if(h.name==="intern"){
        const h=shape(fn,"fn intern(@s:&str)->Self{@with(|@g|@g.@interner.intern_str(@s))}");
        ensure(!intern&&h&&(!asStr||h.with===names.with&&h.interner===names.interner)&&
          d.row.slice(Math.max(0,i-16),i).join("").includes('#[rustc_diagnostic_item="SymbolIntern"]'));
        names.with=h.with;names.interner=h.interner;
        intern=true;
      }else{
        const h=shape(fn,"fn as_str(&self)->&str{@with(|@g|unsafe{std::mem::transmute::<&str,&str>(@g.@interner.get_str(*self))})}");
        ensure(!asStr&&h&&(!intern||h.with===names.with&&h.interner===names.interner));
        names.with=h.with;names.interner=h.interner;
        asStr=true;
      }
    }
  }
  const accessor=b.owner.find([names.with]);
  ensure(intern&&asStr&&names.interner==="symbol_interner"&&accessor?.kind==="fn"&&accessor.owner.local);
  const getter=accessor.owner.source().items.get(accessor.name);
  ensure(getter&&shape(getter.row.slice(getter.start),
    "fn @name<@r,@f>(@cb:@f)->@r where @f:FnOnce(&@Globals)->@r,{@tls.with(@cb)}",{name:accessor.name}));
}

function kind(t:Row){
  const code=t.join("");
  if(code==="&str")return "str";
  if(code==="&[Symbol]")return slice;
  if(code==="Vec<&str>")return words;
  ensure(["Symbol","bool","usize",candidate,option].includes(code));
  return code;
}

export function sequenceProgram(tokens:Row,scope:RecordScope,debug:boolean,compat:string){
  const parsed=recordItems(tokens);
  ensure(parsed&&["Some","None","Vec","Option","vec","debug_assert"].every(id=>scope.prelude(id))&&
    ["str","bool","usize"].every(id=>scope.primitive(id)));
  const env:Env={helpers:new Set(),functions:new Map(),debug};
  for(const u of parsed.uses){
    const b=scope.find([u.local]);
    ensure(b&&sameBinding(scope.find(u.path),b)&&u.local===b.name);
    if(["cmp","mem"].includes(u.local))ensure(b.external==="core::"+u.local||b.external==="std::"+u.local);
    else{ensure(u.local==="Symbol");textSymbol(b);}
  }
  const helpers=env.helpers,blocks:Row=[];
  const bodies=new Map<string,{body:Row;comments:Row}>();
  for(const item of parsed.items){
    const {row,start}=item,f=functionHeader(row,start);
    ensure(f&&(!item.vis||item.vis==="pub"));
    const id=variable(f.name);ensure(!env.functions.has(id));
    const args=new Map<string,string>();
    const add=(r:Row)=>{
      const k=kind(r);
      for(const name of k.match(/\w+/g)??[])if(name!=="readonly")helpers.add(name);
      return k;
    };
    for(const p of f.params){
      const arg=parameter(p);ensure(arg&&!arg.mutable&&!args.has(arg.name));
      args.set(variable(arg.name),add(arg.type));
    }
    // UTF-16 sorting is only used to compare multisets of words. With no
    // public word vector or indexing, the order itself is unobservable.
    ensure(!item.vis||kind(f.result)!==words);
    const entry:Signature={args,result:add(f.result),public:!!item.vis};
    env.functions.set(id,entry);bodies.set(id,{body:row.slice(f.body+1,-1),comments:item.comments});
  }
  for(const [id,fn] of env.functions){
    const {body,comments}=bodies.get(id)!;
    const params=Array.from(fn.args,([name,t])=>name+": "+t);
    blocks.push(...comments,(fn.public?"export ":"")+"function "+id+"("+params.join(", ")+"): "+fn.result+" {",
      indent(sequenceBody(body,fn,env)),"}","");
  }
  const expected=new Set(parsed.uses.map(u=>u.local));
  ensure(!helpers.has("Symbol")||expected.has("Symbol"));
  for(const name of ["cmp","mem"])if(tokens.includes(name))ensure(expected.has(name));
  return {env,ts:[...parsed.header,"import { "+[...helpers].join(", ")+" } from "+JSON.stringify(compat)+";","",...blocks,...parsed.footer].join("\n")};
}

export function sequenceFunctions(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!tokens.includes("chars")||!tokens.includes("collect")||
      !tokens.includes("zip")||!tokens.includes("split_first")&&!tokens.includes("split_last"))return;
  return sequenceProgram(tokens,resolver.recordIndex().scope,(resolver.cfg??hostCfg()).has("debug_assertions"),resolver.compatPath??"@rc2ts/compat").ts;
}
