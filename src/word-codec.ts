// Lower a family of fixed-width codecs from concrete macro invocations.
// Keep the Rust name/type pairs in the calls. At module initialization each
// call installs its implementation, then export the named functions.
import {posix} from "node:path";
import {ident} from "./byte-scans";
import {cursor} from "./byte-cursor";
import {bits,integer} from "./host-word-expr";
import {integerProgram} from "./integer-traits";
import type {Row} from "./item-syntax";
import {expandImports,importRules} from "./macro-imports";
import {MethodSyntax} from "./method-syntax";
import {imports} from "./numeric-component";
import {indent} from "./record-code";
import type {RecordBinding,RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {hostCfg} from "./rust";
import {ensure,variable} from "./sequence-expr";
import type {ResolveUse} from "./use";
import {wordLoop} from "./word-loop";

export function emitted(ctx:RecordIndex,b:RecordBinding,ts:string){
  const strip=(s:string)=>s.split("\n").filter(l=>l.trim()&&!l.trimStart().startsWith("//")).join("\n");
  const loaded=ctx.load(b.owner);ensure(loaded&&strip(loaded)===strip(ts));
}
function traitMethod(ctx:RecordIndex,b:RecordBinding,flags:ReadonlySet<string>){
  const tokens=b.owner.source().tokens;
  const program=integerProgram(tokens,b.owner,flags);ensure(program);
  emitted(ctx,b,program.ts);
  const implementation=program.traits.get(b.name);
  ensure(implementation?.operator==="+"&&implementation.types.includes("i32")&&implementation.types.includes("usize"));
  return implementation.method;
}

// Keep each comment on the function or macro that owns it. The replay
// machinery handles only non-comment tokens, so attach notes once per rule.
export function logicalNotes(tokens:Row){
  const starts=new Map<number,Row>(),row:Row=[];
  for(const t of tokens){
    if(!t.startsWith("//"))row.push(t);
    else {
      const notes=starts.get(row.length)??[];notes.push(t);starts.set(row.length,notes);
    }
  }
  let pos=0;
  return {row,through(c?:MethodSyntax){
    const end=c?row.length-c.rest().length:row.length+1,notes:Row=[];
    while(pos<end)notes.push(...starts.get(pos++)??[]);
    return notes;
  }};
}
export function codecProgram(tokens:Row,ctx:RecordIndex,flags:ReadonlySet<string>,scope=ctx.scope){
  function relative(path:string){
    if(scope===ctx.scope)return path;
    const local=posix.relative(posix.dirname(ctx.relative(scope)),path);
    return local.startsWith(".")?local:"./"+local;
  }
  ensure(flags.has("target_pointer_width=64")&&scope.prelude("size_of"));
  const {row,through}=logicalNotes(tokens),{uses,c}=imports(row);
  const header=through(c);
  const bindings=[...uses.values()].map(u=>{
    const b=scope.find([u.local]);ensure(b&&b.name===u.local&&b.owner.local);
    return b;
  });
  ensure(bindings.length===3);
  const record=bindings.find(b=>b.kind==="struct");
  const add=bindings.find(b=>b.kind==="trait"&&b.owner.source().tokens.includes("debug_assertions"));
  const trait=bindings.find(b=>b.kind==="trait"&&b!==add);
  ensure(record&&add&&trait);
  const op=traitMethod(ctx,add,flags);
  const {spec,names}=cursor(ctx,record,trait);
  const debug=flags.has("debug_assertions");
  const used=new Set(["u","s","ty","Bytes","Word","ident","read","write","Readers","Writers","div_ceil","size_of","u8","usize"]);
  function register(id:string){
    ensure(!used.has(id)&&!integer.test(id));used.add(id);return variable(id);
  }
  register(add.name);register(record.name);
  c.need("pub","const","fn");
  const max=register(ident(c));c.need("<");const generic=variable(ident(c));ensure(!used.has(generic));
  c.need(">","(",")","->","usize","{","(","size_of","::","<",generic,">","(",")","*","8",")",".","div_ceil","(");
  const width=c.take();ensure(/^[1-8]$/.test(width));
  c.need(")","}");const maxDoc=through(c);c.need("pub","const","fn");
  const largest=register(ident(c));c.need("(",")","->","usize","{",max,"::","<");
  const top=ident(c);ensure(integer.test(top)&&scope.primitive(top));c.need(">","(",")","}");
  const kinds=new Set<string>(),write=new Map<string,string>(),read=new Map<string,string>(),aliases=new Set<string>();
  const functions=[...maxDoc,
    `export function ${max}<${generic} extends ty>(${generic}: ${generic}): usize {`,
    `    return div_ceil(size_of(${generic}) * 8n, ${width}n);`,"}","",
    ...through(c),`export function ${largest}(): usize {`,`    return ${max}(${top});`,"}",""
  ];
  while(c.accept("macro_rules","!")){
    const macro=register(ident(c)),rules=importRules(c.group("{"),true);ensure(rules.length===1);
    const labels=shape(rules[0].pattern,"$@name:ident,$@type:ty");ensure(labels&&labels.name!==labels.type);
    const fn="$"+labels.name,ty="$"+labels.type;aliases.add(ty);
    const calls:Row=[];
    let body="";
    while(c.accept(macro,"!")){
      const args=c.group("("),a=new MethodSyntax(args);c.need(";");
      const id=register(ident(a));a.need(",");const kind=ident(a);a.done();
      ensure(integer.test(kind)&&bits(kind)>8&&scope.primitive(kind));kinds.add(kind);
      const expanded=expandImports(rules,args);ensure(expanded);
      const f=new MethodSyntax(expanded);f.accept("#","[","inline","]");
      f.need("pub","fn",id,"(");const argument=variable(ident(f));
      f.need(":","&","mut");let value:string|undefined;
      if(f.accept("[")){
        f.need("u8",";",max,"::","<",kind,">","(",")","]",",","mut");
        value=variable(ident(f));f.need(":",kind,")","->","usize");
        write.set(id,kind);
      }else{
        f.need(record.name,"<","'","_",">",")","->",kind);
        read.set(id,kind);
      }
      const statements=wordLoop(new MethodSyntax(f.group("{")),{kind,ty,argument,value,byte:names.u8,op,debug});f.done();
      const next=[
        `function ${macro}(${fn}: ident, ${ty}: ty) {`,
        value?`    write[${fn}] = function(${argument}: Bytes, ${value}: ${ty}): usize {`:
          `    read[${fn}] = function(${argument}: ${record.name}): ${ty} {`,
        ...(value?[`        ${argument}.exact(${max}(${ty}));`,`        ${ty}.check(${value});`]:[]),
        indent(indent(statements)),"    };","}"
      ].join("\n");
      ensure(!body||body===next);body=next;calls.push(`${macro}("${id}", ${kind});`);
    }
    ensure(body);functions.push(...through(c),body,...calls,"");
  }
  c.done();ensure(write.size&&read.size&&kinds.has(top));
  const ts=[...header,
    `import {${add.name}} from "${relative(ctx.relative(add.owner))}";`,
    `import {${record.name}} from "${relative(spec)}";`,
    `import {Word as ty, Bytes, Writers, Readers, size_of, div_ceil, u8, ${[...new Set([...kinds,"usize"])].join(", ")}} from "@rc2ts/host";`,
    `const write: Writers = {}, read: Readers<${record.name}> = {};`,
    `const u = ${add.name}("usize"), s = ${add.name}("i32");`,
    ...[...aliases].map(t=>"type "+t+" = bigint;"),"type ident = string;","",
    ...functions,...through(),`export const {${[...write.keys()].join(", ")}} = write;`,`export const {${[...read.keys()].join(", ")}} = read;`,""
  ].join("\n");
  return {ts,write,read,record,trait,names,max,spec};
}

export function wordCodec(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!tokens.includes("macro_rules")||!tokens.includes("div_ceil")||
      !tokens.includes("size_of")||!tokens.includes("get_unchecked_mut"))return;
  return codecProgram(tokens,resolver.recordIndex(),resolver.cfg??hostCfg()).ts;
}
