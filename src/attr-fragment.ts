import {resolve} from "node:path";
import {item,parts,top} from "./fragment";
import {macroUses} from "./mbe-fragment";
import {moduleIndex,modulePath} from "./modules";
import {groupEnd} from "./rust";
import {fragmentSource,fragmentResult} from "./session-fragment";
import {expression} from "./stmt-fragment";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok) throw SyntaxError("不支援的屬性語法 "+t.slice(0,40).join(" "));
}
function paths(path:string) {
  const root=resolve(import.meta.dir,"../compiler"),output=resolve(import.meta.dir,"../output");
  const file=resolve(root,path+".rs"),target=resolve(output,path+".partial.ts");
  const index=moduleIndex(root,output);
  return {
    from(name:string) {
      const def=index.resolvePath(file,name.split("::"));
      check(def?.file,[name]);
      return modulePath(target,index.target(def.file).replace(/\.ts$/,".partial.ts"));
    },
    host(name:string) { return modulePath(target,resolve(import.meta.dir,name)); },
  };
}

// Keep the per-session u32 counter in a typed array. Atomics.add is the
// fetch_add operation and returns the previous value, including zero.
export async function attrFragment(input?:string) {
  const path="rustc_ast/src/attr/mod",t=await fragmentSource(path,input);
  const {from,host}=paths(path);
  const source=macroUses(t,["AtomicU32","Ordering","Span","Symbol","AttrId","AttrKind","AttrStyle","Attribute","CommentKind"]);
  const impl=item(t,"impl","AttrIdGenerator"),init=item(impl.body,"fn","new"),next=item(impl.body,"fn","mk_attr_id");
  const start=top(t,"AttrIdGenerator");
  check(t.slice(start-2,start+5).join("")==="pubstructAttrIdGenerator(AtomicU32);",t.slice(start-2));
  const value=init.body.join("").match(/^AttrIdGenerator\(AtomicU32::new\((\d+)\)\)$/);
  const [increment,guard,id]=parts(next.body,";");
  const add=increment.join("").match(/^letid=self\.0\.fetch_add\((\d+),Ordering::Relaxed\)$/);
  check(value && add && guard.join("")==="assert!(id!=u32::MAX)" &&
    id.join("")==="AttrId::from_u32(id)" && next.head.join("")==="pubfnmk_attr_id(&self)->AttrId",next.tokens);
  const mk=item(t,"fn","mk_doc_comment"),open=top(mk.head,"("),end=groupEnd(mk.head,open);
  const params=parts(mk.head.slice(open+1,end-1)).map(p=>{
    check(p[1]===":" && (p.length===3 || p.length===4 && p[2]==="&"),p);
    return "    "+p[0]+": "+p.at(-1)+",";
  });
  check(mk.head.slice(end).join("")==="->Attribute" && mk.body[0]==="Attribute" &&
    mk.body.includes("DocComment") && mk.body.includes("mk_attr_id"),mk.tokens);
  source.push(t.slice(start-2,start+5).join(" "),impl.tokens.join(" "),mk.tokens.join(" "));
  const out=[
    'import { AtomicU32, Ordering, assert } from "'+host("compat")+'";',
    'import { Span, Symbol, AttrId } from "'+host("ast")+'";',
    'import { AttrKind, AttrStyle, Attribute } from "'+from("AttrKind")+'";',
    'import { CommentKind } from "'+from("CommentKind")+'";',"",
    "export class AttrIdGenerator {",
    "    constructor(private _0: AtomicU32) {}",
    "    static new(): AttrIdGenerator {",
    "        return new AttrIdGenerator(AtomicU32.new("+value[1]+"));",
    "    }",
    "    mk_attr_id(): AttrId {",
    "        let id = this._0.fetch_add("+add[1]+", Ordering.Relaxed);",
    "        assert(id !== 0xffff_ffff);",
    "        return "+expression(id)+";",
    "    }","}","",
    "export function mk_doc_comment(",...params,"): Attribute {",
    "    return "+expression(mk.body)+";","}","",
  ];
  return fragmentResult(path,source.join("\n"),out.join("\n"));
}

if(import.meta.main) {
  const {target,ts,report}=await attrFragment();
  console.log(report);
  await Bun.write(target,ts);
}
