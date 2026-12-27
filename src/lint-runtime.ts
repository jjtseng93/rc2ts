// Shared storage for unit passes. A call always returns a fresh vector,
// while the referenced static lints keep their original identities.
export class declare_lint_pass<L> {
  constructor(private readonly id:string,private readonly lints:readonly L[]){}
  name(){return this.id;}
  get_lints(){return this.lints.slice();}
}

// Byte offsets are u32 values, independent of UTF-16 code unit counts.
export function BytePos(value:number){return value>>>0;}

// Contextually check each borrowed diagnostic literal at the call site.
export function record<T>(fields:T):T{return fields;}
export function matchesTag(value:string,...names:string[]){return names.includes(value);}
