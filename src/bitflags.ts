import { expandImports, type Rule } from "./macro-imports";
import { groupEnd, tsName } from "./rust";

export type FlagInvocation={path:string[];args:string[];source:string};

export function flagName(args:string[]) {
  let i=0;
  while (args[i]==="#" && args[i+1]==="[") {
    if (!["repr","derive","doc"].includes(args[i+2])) return;
    i=groupEnd(args,i+1);
  }
  if (args[i]==="pub" && args[i+1]==="struct" && args[i+3]===":" && args[i+5]==="{" &&
      groupEnd(args,i+5)===args.length) return args[i+2];
}

// Follow the public and internal macro arms. A same-named invocation alone
// cannot establish either the flag values or the meaning of empty().
export function flagInfo(input:FlagInvocation,lookup:(name:string)=>Rule[]|undefined,bits:ReadonlySet<string>) {
  const {args}=input,name=flagName(args);
  if (!name || tsName(name)!==name) return;
  const start=args.indexOf("struct")+3,type=args[start];
  const width=({u8:8,u16:16,u32:32} as Record<string,number>)[type];
  if (!width || !Number.isInteger(width) || !bits.has(type)) return;
  function expand(id:string,params:string[]) {
    const rules=lookup(id);
    return (rules && expandImports(rules,params,"bitflags")) ?? [];
  }
  function child(tokens:string[],id:string) {
    const i=tokens.indexOf(id);
    if (i<2 || tokens[i-2]!=="bitflags" || tokens[i-1]!=="::" || tokens[i+1]!=="!" ||
        tokens.lastIndexOf(id)!==i || !["{","(","["].includes(tokens[i+2])) return [];
    return expand(id,tokens.slice(i+3,groupEnd(tokens,i+2)-1));
  }
  const outer=expand("bitflags",args);
  const declaration=child(outer,"__declare_public_bitflags").join(" ");
  if (!declaration.endsWith("pub struct "+name+" ( < "+name+" as bitflags :: __private :: PublicFlags > :: Internal ) ;")) return;
  const constants=child(outer,"__impl_public_bitflags_consts").join(" ");
  const forward=child(child(outer,"__impl_public_bitflags_forward"),"__impl_bitflags").join(" ");
  const internal=child(outer,"__impl_internal_bitflags");
  const methods=child(child(internal,"__impl_public_bitflags"),"__impl_bitflags").join(" ");
  if (!forward.includes("impl "+name+" {") ||
      !forward.includes("pub const fn empty ( ) -> Self { Self ( InternalBitFlags :: empty ( ) ) }") ||
      !methods.includes("pub const fn empty ( ) -> Self { Self ( < "+type+" as bitflags :: Bits > :: EMPTY ) }"))
    return;
  const lines=["type "+name+" = number;","export const empty = (): "+name+" => 0;"];
  const seen=new Set<string>();
  for (let i=start+2;i<args.length-1;i+=8) {
    const id=args[i+1],shift=args[i+6];
    if (!id || !/^[a-zA-Z_]\w*$/.test(id) || tsName(id)!==id || [name,"empty","_"].includes(id) || seen.has(id) ||
        args[i]!=="const" || args.slice(i+2,i+6).join(" ")!=="= 1 < <" || args[i+7]!==";" ||
        !/^(0|[1-9]\d*)$/.test(shift) || Number(shift)>=Math.min(31,width) ||
        !constants.includes("pub const "+id+" : Self = Self :: from_bits_retain ( 1 < < "+shift+" ) ;"))
      return;
    seen.add(id);
    lines.push("export const "+id+" = 1 << "+shift+";");
  }
  // The public method forwards to the internal representation. Only
  // enable subset tests when both expanded bodies have this meaning.
  const signature="pub const fn contains ( & self , other : Self ) -> bool { ";
  const contains=forward.includes(signature+"self . 0 . contains ( other . 0 ) }") &&
    methods.includes(signature+"self . 0 & other . 0 == other . 0 }");
  return {members:seen,contains,ts:lines.join("\n")+"\n"};
}
