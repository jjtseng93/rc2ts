import { tsName } from "./rust";

export type IntegerLiteral={type:string;value:number | bigint};

// Parse the complete Rust literal. Strip separators only after checking
// the radix, and never let JS round a Rust integer beyond the safe range.
export function integerText(literal:string,expected?:string):string|undefined {
  const match=/^(0x[\da-fA-F_]*[\da-fA-F][\da-fA-F_]*|0o[0-7_]*[0-7][0-7_]*|0b[01_]*[01][01_]*|\d[\d_]*)(u8|u16|u32|u64|usize)?$/.exec(literal);
  if (!match || (match[2] && match[2]!==expected)) return;
  const raw=match[1], clean=raw.replaceAll("_","");
  if (expected==="u64") {
    const exact=BigInt(clean);
    if (exact>0xffff_ffff_ffff_ffffn) return;
    return (/^0\d/.test(clean) ? String(exact) : /__|_$|^0[xbo]_/.test(raw) ? clean : raw)+"n";
  }
  const value=Number(clean);
  if (!Number.isSafeInteger(value)) return;
  if (expected) {
    const max=expected==="u8" ? 255 : expected==="u16" ? 65535 : expected==="u32" ? 0xffffffff :
      expected==="usize" ? Number.MAX_SAFE_INTEGER : undefined;
    if (max===undefined || value>max) return;
  }
  if (/^0\d/.test(clean)) return String(value);
  return /__|_$|^0[xbo]_/.test(raw) ? clean : raw;
}

// The unary minus is a separate Rust token. A negative signed literal can
// represent one more magnitude than a positive literal of the same width.
export function typedIntegerText(token:string,scalar:string,negative=false){
  if(!scalar.startsWith("i"))return negative?undefined:integerText(token,scalar);
  if(!/^i(8|16|32|size)$/.test(scalar))return;
  const raw=token?.endsWith(scalar)?token.slice(0,-scalar.length):token;
  const value=integerText(raw);
  if(value===undefined)return;
  const n=Number(value.replaceAll("_",""));
  if(scalar!=="isize"&&n>=2**(Number(scalar.slice(1))-1)+Number(negative))return;
  return (negative&&n!==0?"-":"")+value;
}

// Reject expressions, references, casts and mismatched suffixes.
export function integerLiteral(tokens:string[],start:number):IntegerLiteral|undefined {
  if (tokens[start]!==":" || tokens[start+2]!=="=" || tokens[start+4]!==";") return;
  const type=tokens[start+1],literal=tokens[start+3];
  const text=integerText(literal,type);
  if (text===undefined) return;
  const clean=text.replaceAll("_","");
  return {type,value:type==="u64" ? BigInt(clean.slice(0,-1)) : Number(clean)};
}

export function constantModule(requested:ReadonlyMap<string,IntegerLiteral>,typeSpec?:string) {
  const types=new Set<string>();
  const declarations:string[]=[];
  for (const name of [...requested.keys()].sort()) {
    if (tsName(name)!==name || !/^[A-Za-z_]\w*$/.test(name)) throw new SyntaxError("不支援的常數名稱 "+name);
    const {type,value}=requested.get(name)!;
    types.add(type);
    declarations.push("export const "+name+": "+type+" = "+value+(typeof value==="bigint" ? "n;" : ";"));
  }
  const aliases=[...types].map(type=>"type "+type+(type==="u64" ? " = bigint;" : " = number;"));
  if (typeSpec) aliases.push("export type * from "+JSON.stringify(typeSpec)+";");
  const body=[...aliases,"",...declarations,""].join("\n");
  // Two independently rebuilt clients may need different subsets of the
  // same module. Their generated imports must not overwrite each other.
  const hash=new Bun.CryptoHasher("sha256").update(body).digest("hex").slice(0,16);
  return {body,hash};
}
