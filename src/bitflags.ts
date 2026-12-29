import { expandImports, type Rule } from "./macro-imports";
import { groupEnd, identifierToken, tsName } from "./rust";

export type FlagInvocation={path:string[];args:string[];source:string};

export function flagName(args:string[]) {
  if(args[0]==="impl"&&args[2]===":"&&args[4]==="{"&&groupEnd(args,4)===args.length)return args[1];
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
export function flagInfo(input:FlagInvocation,lookup:(name:string)=>Rule[]|undefined,bits:ReadonlySet<string>,storage?:string,wide=false) {
  const {args}=input,name=flagName(args);
  if (!name || tsName(name)!==name) return;
  const existing=args[0]==="impl",start=existing?3:args.indexOf("struct")+3,type=args[start];
  if(existing&&storage!==type)return;
  // Keep BigInt bitsets separate from number-valued consumers.
  const width=wide?(type==="u64"&&!existing?64:0):({u8:8,u16:16,u32:32} as Record<string,number>)[type];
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
  const constants=child(outer,"__impl_public_bitflags_consts").join(" ");
  const internal=existing?outer:child(outer,"__impl_internal_bitflags");
  const methods=child(child(internal,"__impl_public_bitflags"),"__impl_bitflags").join(" ");
  if (!methods.includes("pub const fn empty ( ) -> Self { Self ( < "+type+" as bitflags :: Bits > :: EMPTY ) }"))return;
  const forward=existing?methods:child(child(outer,"__impl_public_bitflags_forward"),"__impl_bitflags").join(" ");
  if(!forward.includes("impl "+name+" {"))return;
  let bitOr=false,orAssign=false,setOps=false;
  if(existing){
    // The impl arm operates on the existing integer field directly.
    const ops=child(outer,"__impl_public_bitflags_ops").join(" ");
    if(!methods.includes("pub const fn from_bits_retain ( bits : "+type+" ) -> Self { Self ( bits ) }")||
        !methods.includes("pub const fn union ( self , other : Self ) -> Self { Self ( self . 0 | other . 0 ) }")||
        !ops.includes("fn bitor ( self , other : "+name+" ) -> Self { self . union ( other ) }"))return;
    // A valid BitOr does not prove BitOrAssign. Check both the forwarding
    // method and the exact write performed by insert on the existing field.
    const assign=ops.replaceAll("# [ inline ] ","");
    bitOr=assign.includes("impl bitflags :: __private :: core :: ops :: BitOr for "+name+
      " { type Output = Self ; fn bitor ( self , other : "+name+" ) -> Self { self . union ( other ) } }");
    setOps=assign.includes("impl bitflags :: __private :: core :: ops :: SubAssign for "+name+
      " { fn sub_assign ( & mut self , other : Self ) { self . remove ( other ) ; } }")&&
      methods.includes("pub fn remove ( & mut self , other : Self ) { * self = Self ( self . 0 ) . difference ( other ) ; }")&&
      methods.includes("pub const fn difference ( self , other : Self ) -> Self { Self ( self . 0 & ! other . 0 ) }")&&
      methods.includes("pub const fn bits ( & self ) -> "+type+" { self . 0 }");
    orAssign=assign.includes("impl bitflags :: __private :: core :: ops :: BitOrAssign for "+name+
      " { fn bitor_assign ( & mut self , other : Self ) { self . insert ( other ) ; } }")&&
      methods.includes("pub fn insert ( & mut self , other : Self ) { * self = Self ( self . 0 ) . union ( other ) ; }");
  }else{
    const declaration=child(outer,"__declare_public_bitflags").join(" ");
    if(!declaration.endsWith("pub struct "+name+" ( < "+name+" as bitflags :: __private :: PublicFlags > :: Internal ) ;")||
       !forward.includes("pub const fn empty ( ) -> Self { Self ( InternalBitFlags :: empty ( ) ) }"))return;
  }
  // A public wrapper must forward the operation to the verified internal
  // bitset. A tuple impl has a different receiver layout.
  const readable=!existing&&
    methods.includes("pub const fn bits ( & self ) -> "+type+" { self . 0 }")&&
    methods.includes("pub const fn from_bits_retain ( bits : "+type+" ) -> Self { Self ( bits ) }")&&
    forward.includes("pub const fn bits ( & self ) -> "+type+" { self . 0 . bits ( ) }")&&
    forward.includes("pub const fn from_bits_retain ( bits : "+type+" ) -> Self { Self ( InternalBitFlags :: from_bits_retain ( bits ) ) }");
  if(readable){
    const ops=child(outer,"__impl_public_bitflags_ops").join(" ").replaceAll("# [ inline ] ","");
    bitOr=methods.includes("pub const fn union ( self , other : Self ) -> Self { Self ( self . 0 | other . 0 ) }")&&
      forward.includes("pub const fn union ( self , other : Self ) -> Self { Self ( self . 0 . union ( other . 0 ) ) }")&&
      ops.includes("impl bitflags :: __private :: core :: ops :: BitOr for "+name+
        " { type Output = Self ; fn bitor ( self , other : "+name+" ) -> Self { self . union ( other ) } }");
  }
  const deps=new Map<string,string[]>();
  const lines=wide?["type "+name+" = bigint;","export const empty = (): "+name+" => 0n;"]:["type "+name+" = number;","export const empty = (): "+name+" => 0;"];
  const values=new Map<string,string>();
  for (let i=start+2;i<args.length-1;) {
    const id=args[i+1],literal=args[i+3];
    if (!identifierToken(id) || id.startsWith("r#") || tsName(id)!==id || [name,"empty","_"].includes(id) || values.has(id) ||
        args[i]!=="const" || args[i+2]!=="=") return;
    const shift=args[i+6];
    let text:string,original:string;
    if(wide){
      if(args[i+4]!==";"||!/^(?:0x[\da-fA-F](?:_?[\da-fA-F])*|0b[01](?:_?[01])*|0|[1-9](?:_?\d)*)$/.test(literal)||
          BigInt(literal.replaceAll("_",""))>0xffff_ffff_ffff_ffffn)return;
      original=literal;
      text=literal+"n";
      i+=5;
    }else if (literal==="1" && args[i+4]==="<" && args[i+5]==="<" && args[i+7]===";" &&
        /^(0|[1-9]\d*)$/.test(shift) && Number(shift)<Math.min(31,width)) {
      original="1 < < "+shift;
      text="1 << "+shift;
      i+=8;
    } else if (/^0b[01](?:_?[01])*$/.test(literal) && args[i+4]===";" &&
               Number(literal.replaceAll("_",""))<2**Math.min(31,width)) {
      text=original=literal;
      i+=5;
    } else if(readable&&(literal===name||literal==="Self")){
      const start=i+3,keys:string[]=[];
      i=start;
      for(;;){
        const key=args[i+2];
        const owner=args[i];
        if((owner!==name&&owner!=="Self")||!identifierToken(key)||args.slice(i,i+7).join(" ")!==owner+" :: "+key+" . bits ( )")return;
        keys.push(key);
        i+=7;
        if(args[i]===";")break;
        if(args[i++]!=="|")return;
      }
      original=args.slice(start,i++).join(" ");
      text=keys.join(" | ");
      deps.set(id,keys);
    } else return;
    if (!constants.includes("pub const "+id+" : Self = Self :: from_bits_retain ( "+original+" ) ;")) return;
    values.set(id,text);
  }
  // Rust constants may reference later constants. Emit in dependency
  // order so every initializer reads an initialized JS binding.
  const pending=new Set<string>(),done=new Set<string>();
  function emit(id:string):boolean{
    if(done.has(id))return true;
    if(pending.has(id)||!values.has(id))return false;
    pending.add(id);
    for(const key of deps.get(id)??[])if(!emit(key))return false;
    pending.delete(id);
    done.add(id);
    lines.push("export const "+id+" = "+values.get(id)+";");
    return true;
  }
  for(const key of values.keys())if(!emit(key))return;
  // The public method forwards to the internal representation. Only
  // enable subset tests when both expanded bodies have this meaning.
  const signature="pub const fn contains ( & self , other : Self ) -> bool { ";
  const contains=(existing||forward.includes(signature+"self . 0 . contains ( other . 0 ) }")) &&
    methods.includes(signature+"self . 0 & other . 0 == other . 0 }");
  // Iteration is observable. The Flags metadata, the const all() loop
  // and IntoIterator must refer to exactly the same list of named flags.
  let iterable=false;
  if(existing&&setOps&&bitOr&&contains){
    const order=[...constants.matchAll(/Flag :: new \( __bitflags_flag_names :: (\S+) , (\S+) :: (\S+) \)/g)];
    const keys=[...values.keys()],iter=child(outer,"__impl_public_bitflags_iter").join(" ").replaceAll("# [ inline ] ","");
    const step="bitflags :: __bitflags_expr_safe_attrs ! ( { { truncated | = < "+name+
      " as bitflags :: Flags > :: FLAGS [ _i ] . value ( ) . bits ( ) ; _i + = 1 ; } } ) ; ";
    const body="pub const fn all ( ) -> Self { const ALL : "+name+" = { let mut truncated = < "+type+
      " as bitflags :: Bits > :: EMPTY ; let mut _i = 0 ; "+step.repeat(keys.length)+name+" ( truncated ) } ; ALL }";
    const input=name+" :: from_bits_retain ( self . bits ( ) ) , ";
    const iterator=(fn:string,t:string)=>"pub const fn "+fn+" ( & self ) -> bitflags :: iter :: "+t+" < "+name+
      " > { bitflags :: iter :: "+t+" :: __private_const_new ( < "+name+
      " as bitflags :: Flags > :: FLAGS , "+input+input+") }";
    iterable=order.length===keys.length&&order.every((m,i)=>m[1]===keys[i]&&m[2]===name&&m[3]===keys[i])&&
      constants.includes("impl bitflags :: Flags for "+name+" { const FLAGS : & ' static [ bitflags :: Flag < "+name+" > ] =")&&
      methods.includes(body)&&iter==="impl "+name+" { "+iterator("iter","Iter")+" "+iterator("iter_names","IterNames")+
        " } impl bitflags :: __private :: core :: iter :: IntoIterator for "+name+" { type Item = "+name+
        " ; type IntoIter = bitflags :: iter :: Iter < "+name+" > ; fn into_iter ( self ) -> Self :: IntoIter { self . iter ( ) } }";
  }
  return {members:new Set(values.keys()),values,bitOr,orAssign,contains,iterable,ts:lines.join("\n")+"\n"};
}
