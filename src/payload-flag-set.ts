// Methods on a local tuple wrapper with the bitflags implementation in
// the same module. Lower association lists and receiver methods in order.
import {implementationItems} from "./associated-impl-syntax";
import {inputAttributes} from "./input-data";
import {functionHeader,type Row} from "./item-syntax";
import {cfgMatches,itemEnd} from "./rust";
import {decl,members} from "./receiver-types";
import {shape} from "./record-repetitions";
import {typeName,pathAt} from "./record-fields";
import {indent} from "./record-code";
import type {ResolveUse,Use} from "./use";
import {flagDebug,flagIterator} from "./payload-set-source";
import {FlagOperations} from "./payload-set-operations";
import {FlagTraits} from "./payload-set-traits";

type Plan=NonNullable<ReturnType<typeof implementationItems>>;
function lower(plan:Plan,resolve:ResolveUse,compat:string){
  const ctx=resolve.recordIndex!(),{scope}=ctx,[tuple,invocation,debug,...blocks]=plan.items;
  const {row,start}=tuple.d,wrapper=shape(row.slice(start),"struct @name(@storage);");
  if(!wrapper||tuple.d.vis!=="pub")throw SyntaxError("expected a public integer wrapper");
  const name=typeName(wrapper.name),storage=wrapper.storage,b=scope.find([name]),flags=b?.flags;
  if(b?.owner!==scope||b.kind!=="struct"||decl(b).row.join(" ")!==row.join(" ")||
     !flags?.iterable||!scope.primitive(storage)||!["u8","u16","u32"].includes(storage)||
     flags.source!==invocation.d.row.join(" "))throw SyntaxError("unverified set implementation");
  const keys=[...flags.values.keys()];
  if(!keys.length||keys.some((k,i)=>flags.values.get(k)!=="1 << "+i||
     ["name","length","prototype","constructor","default","all","empty","singles","caller","arguments","__proto__"].includes(k)))
    throw SyntaxError("expected successive named single-bit flags");
  if(debug.d.vis||debug.d.attrs.some(a=>a[0]!=="cfg"||a[1]!=="("||a.at(-1)!==")"||
    !resolve.cfg||!cfgMatches(a.slice(2,-1),resolve.cfg)))throw SyntaxError("unsupported formatter attribute");
  const macro=pathAt(invocation.d.row),formatter=pathAt(debug.d.row,debug.d.start);
  const pkg=flagIterator(scope,macro.path);
  if(debug.d.row.slice(formatter.end).join(" ")!=="! { "+name+" }")throw SyntaxError("invalid debug invocation");
  flagDebug(scope,formatter.path,name,pkg);
  const macros:Use[]=[],names=new Set([name]),types:Row=[];
  let fmt:string|undefined,parse:string|undefined;
  for(const u of plan.groups.flat()){
    const local=typeName(u.local);
    if(names.has(local)||u.glob||u.vis||u.selfImport||u.extern)throw SyntaxError("invalid flag import");
    names.add(local);
    if(resolve.isDerive?.(local,[])){macros.push(u);continue;}
    const a=scope.find([local]),b=scope.find(u.path);
    if(!a?.external||a.external!==b?.external||a.owner!==b.owner||a.name!==b.name)
      throw SyntaxError("unexpected standard import "+local);
    if(!fmt&&/^(std|core)::fmt$/.test(a.external))fmt=local;
    else if(!parse&&/^(std|core)::str::(traits::)?FromStr$/.test(a.external))parse=local;
    else throw SyntaxError("unknown standard trait "+local);
    types.push(a.name===local?local:a.name+" as "+local);
  }
  if(!fmt||!parse||["Display","Formatter","Result"].some(id=>scope.find([fmt!,id])?.external!=="core::fmt::"+id)||
     !scope.primitive("str")||["Option","Some","None","Result","Ok","Err","String","Vec","panic","format"]
      .some(k=>!scope.prelude(k)||scope.macro([k])))throw SyntaxError("unavailable set prelude");
  const derived=new Set<string>(),attrs=inputAttributes(scope,macros,derived,true);
  const header=plan.notes(tuple.at+start+1),docs=attrs(tuple.d,true);
  if(!["Default","Clone","Copy","PartialEq"].every(k=>derived.has(k))||macros.some(u=>!derived.has(u.local)))
    throw SyntaxError("unverified derives on set");
  const ops=new FlagOperations(name,flags.members,flags.orAssign),traits=new FlagTraits(scope,ops,fmt,parse);
  const base="FlagSet"+storage.slice(1),lines=["constructor(bits: number) { super(bits, labels, "+name+"); }"];
  let at=invocation.d.row.indexOf("{")+6;
  for(const key of keys){
    if(invocation.d.row[at]!=="const"||invocation.d.row[at+1]!==key)throw SyntaxError("out-of-order flag");
    lines.push(...plan.notes(invocation.at+at+1),"static get "+key+"() { return flag("+flags.values.get(key)+"); }");
    at=itemEnd(invocation.d.row,at);
  }
  if(at!==invocation.d.row.length-2)throw SyntaxError("unchecked flag members");
  const methods=new Set(["constructor","union","difference","contains","bits","debug","debug_fmt","iter","mask","names","make"]);
  for(const {kind,d,at} of blocks){
    if(kind!=="impl"||d.vis)throw SyntaxError("unexpected set declaration");
    const {row,start}=d,open=row.indexOf("{",start),head=row.slice(start,open);
    const own=shape(head,"impl @name",{name}),display=shape(head,"impl @fmt::Display for @name",{fmt,name});
    const from=shape(head,"impl @parse for @name",{parse,name}),schema=shape(head,"impl @root::JsonSchema for @name",{name});
    const serde=shape(head,"impl<'@l> @root::Deserialize<'@l> for @name",{name});
    if(!(own||display||from||schema||serde))throw SyntaxError("unexpected set trait");
    let cursor=at+open+1,count=0;
    lines.push("",...plan.notes(cursor),...attrs(d));
    for(const entry of members(row,open)){
      const local=entry.row.slice(entry.start);
      lines.push(...plan.notes(cursor+entry.row.length),...attrs(entry));
      cursor+=entry.row.length;
      count++;
      if(from&&local[0]==="type"&&!entry.vis){traits.error(local);continue;}
      if(own&&local[0]==="const"){
        if(methods.has(local[1]))throw SyntaxError("duplicate associated name");
        lines.push(ops.pairs(entry));continue;
      }
      const fn=functionHeader(local,0);
      if(!fn||local[fn.body]!=="{"||entry.vis&&!own||methods.has(fn.name)||ops.tables.has(fn.name)||flags.members.has(fn.name))
        throw SyntaxError("unsupported or duplicate set method");
      methods.add(typeName(fn.name));
      const signature=local.slice(0,fn.body),body=local.slice(fn.body+1,-1);
      const code=own?ops.inherent(entry,signature,body):display?traits.display(signature,body):
        from?traits.from(signature,body):schema?traits.json(schema.root,signature,body):
        traits.deserialize(serde!.root,serde!.l,signature,body);
      lines.push(code);
    }
    if(!count)throw SyntaxError("empty flag implementation");
  }
  traits.verify();
  const runtime=[base,"matchFlags","parseFlags","Ok","Some","None"];
  for(const [alias,source] of traits.imports)runtime.push(alias===source?alias:source+" as "+alias);
  const support=["Option","Result","str",...ops.tables.size?["FlagPairs"]:[]];
  if([...support,...runtime,"labels","flag",...ops.tables.values()].some(n=>names.has(n)))
    throw SyntaxError("duplicate flag support name");
  const specs=macros.length?resolve({uses:macros,modules:[],derives:derived},[]):[];
  if(specs.some(line=>!line.startsWith("import type { ")))throw SyntaxError("invalid flag derive import");
  const defs=["export type { "+[...types,...support].join(", ")+" } from "+JSON.stringify(compat)+";",
    ...specs.map(line=>line.replace(/^import /,"export "))];
  const source=ctx.inputs(scope,defs.join("\n")+"\n");
  const extra=[...types.map(t=>t.split(" as ").at(-1)!),...macros.map(m=>m.local),...support];
  const result=[...header,"import type { "+extra.join(", ")+" } from "+JSON.stringify(source)+";",
    "import { "+runtime.join(", ")+" } from "+JSON.stringify(compat)+";","",...docs,
    "export class "+name+" extends "+base+"<"+name+"> {",...lines.map(s=>s?indent(s):""),"}","",
    'const labels = '+JSON.stringify(keys.join(" "))+'.split(" ");',
    "const flag = "+base+".singles("+name+");",
    ...[...ops.tables.values()].map(storage=>"let "+storage+": FlagPairs<"+name+"> | undefined;"),...plan.notes(Infinity)];
  return result.join("\n").trimEnd()+"\n";
}

export function flagSetModule(tokens:Row,resolve:ResolveUse,compat:string){
  if(!tokens.includes("struct")||!tokens.includes("impl")||!tokens.includes("!")||!tokens.includes("fn"))return;
  const plan=implementationItems(tokens,["struct","impl","!"]),items=plan?.items;
  if(!plan||!items||items.length<4||items[0].kind!=="struct"||items[0].d.row[items[0].d.start+2]!=="("||
     !items[1].d.row.includes("!")||!items[2].d.row.includes("!")||!items.slice(3).every(i=>i.kind==="impl"))return;
  return lower(plan,resolve,compat);
}
